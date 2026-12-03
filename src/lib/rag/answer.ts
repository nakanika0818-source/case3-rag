import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import {
  EMBEDDING_ARGUMENT,
  EMBEDDING_MODEL,
  EXPECTED_DIMENSIONS,
  MATCH_COUNT,
  MATCH_FUNCTION,
  MAX_QUESTION_LENGTH,
  MAX_TOKENS,
  NOT_FOUND,
  SUPABASE_TIMEOUT_MS,
  SUPABASE_URL_PATTERN,
  SYSTEM_PROMPT,
  TABLE,
  RagError,
  addCitations,
  buildSources,
  buildUserMessage,
  checkRows,
  mockAnswer,
  pyStrip,
  wantedPagesByFile,
  type Hit,
  type PageRow,
} from "./core";

// rag_sample.py と同じ処理（OpenAI でベクトル化 → Supabase で検索 → Claude で回答）を、
// Next.js のサーバー内で行う。APIキーはサーバーの環境変数からだけ読み、ログや応答に出さない。
// Supabase の Secret key は検索にだけ使う（RLS を通らないため、ログイン・履歴には使わない）。

export { RagError } from "./core";
// 全体の制限時間を超えたときのエラー
export class RagTimeoutError extends Error {}

export type RagTimings = { embed?: number; search?: number; generate?: number };

function readSetting(name: string): string {
  const value = (process.env[name] ?? "").trim();
  if (!value) throw new RagError(`環境変数 ${name} が未設定です。`);
  if (!/^[\x20-\x7e]+$/.test(value)) {
    throw new RagError(`${name} に使用できない文字が含まれています。設定し直してください。`);
  }
  return value;
}

function readSupabaseSettings() {
  const url = readSetting("SUPABASE_URL");
  // サーバー用キーを別のサイトへ送らないよう、Supabase のプロジェクトURLだけを許可する
  if (!SUPABASE_URL_PATTERN.test(url)) {
    throw new RagError("SUPABASE_URL は https://プロジェクトID.supabase.co の形式で設定してください。");
  }
  const key = readSetting("SUPABASE_SECRET_KEY");
  if (key.startsWith("sb_publishable_")) {
    throw new RagError("SUPABASE_SECRET_KEY に公開用キーが設定されています。サーバー用キーを設定してください。");
  }
  return { url: url.replace(/\/+$/, ""), key };
}

// 以下のエラー表示では、キーや接続先が含まれる可能性のある本文（error.message など）は出さない

function errorName(error: unknown): string {
  return error instanceof Error ? error.constructor.name : typeof error;
}

async function embedQuestion(apiKey: string, question: string, signal: AbortSignal): Promise<number[]> {
  let vector: unknown;
  try {
    const client = new OpenAI({ apiKey, baseURL: "https://api.openai.com/v1", logLevel: "off" });
    const response = await client.embeddings.create(
      { model: EMBEDDING_MODEL, input: question, encoding_format: "float" },
      { signal },
    );
    vector = response.data[0].embedding;
  } catch (error) {
    if (signal.aborted) throw new RagTimeoutError();
    if (error instanceof OpenAI.APIError && typeof error.status === "number") {
      throw new RagError(`OpenAI APIエラー: ${errorName(error)}（HTTP ${error.status}）`);
    }
    throw new RagError(`OpenAI APIエラー: ${errorName(error)}`);
  }

  if (
    !Array.isArray(vector) ||
    vector.length !== EXPECTED_DIMENSIONS ||
    !vector.every((v) => typeof v === "number" && Number.isFinite(v))
  ) {
    throw new RagError(`質問のベクトルが${EXPECTED_DIMENSIONS}個の有限な数値ではありません。`);
  }
  return vector;
}

type SupabaseConn = { baseUrl: string; headers: Record<string, string>; signal: AbortSignal };

function openSupabase(url: string, key: string, signal: AbortSignal): SupabaseConn {
  const headers: Record<string, string> = { apikey: key };
  // 従来の service_role キー（JWT）では Authorization も必要。sb_secret_ のキーでは付けない
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
  return { baseUrl: `${url}/rest/v1/`, headers, signal };
}

/** Call the Supabase Data API and return a list of rows. */
async function requestRows(
  conn: SupabaseConn,
  method: "GET" | "POST",
  path: string,
  options: { params?: Record<string, string>; json?: unknown } = {},
): Promise<Record<string, unknown>[]> {
  const url = new URL(path, conn.baseUrl);
  for (const [name, value] of Object.entries(options.params ?? {})) url.searchParams.set(name, value);

  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method,
      headers: options.json === undefined ? conn.headers : { ...conn.headers, "Content-Type": "application/json" },
      body: options.json === undefined ? undefined : JSON.stringify(options.json),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([conn.signal, AbortSignal.timeout(SUPABASE_TIMEOUT_MS)]),
    });
    text = await response.text();
  } catch (error) {
    if (conn.signal.aborted) throw new RagTimeoutError();
    throw new RagError(`Supabaseに接続できません（${errorName(error)}）。`);
  }

  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

  if (response.status !== 200) {
    const code = isObject(body) ? body.code : undefined;
    if (code === "PGRST202") {
      throw new RagError(
        `Supabaseエラー: ${MATCH_FUNCTION} が見つかりません（PGRST202）。` +
          "関数名と引数名を、コード冒頭の設定と照合してください。",
      );
    }
    if (code === "42501") {
      throw new RagError("Supabaseエラー: 権限がありません（42501）。キーの種類と、関数・テーブルの権限を確認してください。");
    }
    const detail = typeof code === "string" && /^[A-Z0-9]{5,8}$/.test(code) ? `、コード ${code}` : "";
    throw new RagError(`Supabaseエラー（HTTP ${response.status}${detail}）`);
  }
  if (!Array.isArray(body) || !body.every(isObject)) {
    throw new RagError("Supabaseの応答の形式が正しくありません。");
  }
  return body;
}

async function searchDocuments(conn: SupabaseConn, vector: number[]): Promise<Hit[]> {
  const hits = await requestRows(conn, "POST", `rpc/${MATCH_FUNCTION}`, { json: { [EMBEDDING_ARGUMENT]: vector } });
  checkRows(hits, MATCH_FUNCTION, { source_file: "string", page_number: "int", content: "string" });
  return (hits as Hit[]).slice(0, MATCH_COUNT);
}

/** Fetch every hit page and its neighbours, always within the same PDF. */
async function fetchPages(conn: SupabaseConn, hits: Hit[]): Promise<PageRow[]> {
  const rows: PageRow[] = [];
  for (const [sourceFile, { pages, wanted }] of wantedPagesByFile(hits)) {
    const found = await requestRows(conn, "GET", TABLE, {
      params: {
        select: "source_file,page_number,chunk_number,content",
        source_file: `eq.${sourceFile}`,
        page_number: `in.(${wanted.join(",")})`,
        order: "page_number,chunk_number",
      },
    });
    checkRows(found, TABLE, { source_file: "string", page_number: "int", chunk_number: "int", content: "string" });
    const filtered = (found as PageRow[]).filter(
      (row) => row.source_file === sourceFile && wanted.includes(row.page_number),
    );
    // 検索で見つかったページ自体が取れないときは、権限などの問題があるため続けない
    const foundPages = new Set(filtered.map((row) => row.page_number));
    if (![...pages].every((page) => foundPages.has(page))) {
      throw new RagError(`${TABLE} から検索結果のページを取得できません。テーブルの内容と権限を確認してください。`);
    }
    rows.push(...filtered);
  }
  return rows;
}

async function askClaude(
  apiKey: string,
  model: string,
  question: string,
  sources: ReturnType<typeof buildSources>,
  signal: AbortSignal,
): Promise<string> {
  let response: Anthropic.Message;
  try {
    const client = new Anthropic({ apiKey, baseURL: "https://api.anthropic.com", logLevel: "off" });
    response = await client.messages.create(
      {
        model,
        max_tokens: MAX_TOKENS,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildUserMessage(question, sources) }],
      },
      { signal },
    );
  } catch (error) {
    if (signal.aborted) throw new RagTimeoutError();
    if (error instanceof Anthropic.NotFoundError) {
      throw new RagError("Claude APIエラー: 見つかりません（HTTP 404）。ANTHROPIC_MODEL のモデル名を確認してください。");
    }
    if (error instanceof Anthropic.APIError && typeof error.status === "number") {
      throw new RagError(`Claude APIエラー: ${errorName(error)}（HTTP ${error.status}）`);
    }
    throw new RagError(`Claude APIエラー: ${errorName(error)}`);
  }

  // 拒否や途中で切れた回答は、「登録資料からは確認できません」とは区別してエラーにする
  if (response.stop_reason === "refusal") throw new RagError("Claudeが回答を拒否したため、回答を表示しません。");
  if (response.stop_reason === "max_tokens") throw new RagError("回答が出力上限で途中で切れたため、表示しません。");
  if (response.stop_reason !== "end_turn") throw new RagError("回答が正常に完了しなかったため、表示しません。");

  const answer = pyStrip(
    response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join(""),
  );
  if (!answer) throw new RagError("回答の本文が空でした。");
  return answer;
}

// 質問に回答する（rag_sample.py の main と同じ流れ）。
// 失敗時は RagError（原因の短い説明）か RagTimeoutError を投げる
export async function answerQuestion(
  rawQuestion: string,
  options: { signal: AbortSignal; timings: RagTimings },
): Promise<string> {
  const { signal, timings } = options;

  // RAG_MOCK=1 のときは外部APIを呼ばず、画面との接続確認用の仮の回答を返す
  if (process.env.RAG_MOCK === "1") {
    const question = pyStrip(rawQuestion);
    if (!question) throw new RagError("質問を入力してください。");
    return mockAnswer(question);
  }

  const openaiKey = readSetting("OPENAI_API_KEY");
  const supabase = readSupabaseSettings();
  const anthropicKey = readSetting("ANTHROPIC_API_KEY");
  const model = readSetting("ANTHROPIC_MODEL");
  const question = pyStrip(rawQuestion);
  if (!question) throw new RagError("質問を入力してください。");
  if ([...question].length > MAX_QUESTION_LENGTH) { // Python の len() と同じく文字数で数える
    throw new RagError(`質問は${MAX_QUESTION_LENGTH}文字以内で入力してください。`);
  }

  let started = performance.now();
  const vector = await embedQuestion(openaiKey, question, signal);
  timings.embed = performance.now() - started;

  started = performance.now();
  const conn = openSupabase(supabase.url, supabase.key, signal);
  const hits = await searchDocuments(conn, vector);
  const pageRows = await fetchPages(conn, hits);
  timings.search = performance.now() - started;

  const sources = buildSources(hits, pageRows);
  if (sources.size === 0) {
    console.log("[api/ask] 検索結果が0件か、本文が空でした。");
    return NOT_FOUND;
  }

  started = performance.now();
  const answer = await askClaude(anthropicKey, model, question, sources, signal);
  timings.generate = performance.now() - started;
  return addCitations(answer, sources);
}
