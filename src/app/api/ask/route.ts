import { getAuthStatus } from "@/lib/auth/session";
import { saveConversation } from "@/lib/conversations";
import type { Source } from "@/lib/conversations-shared";
import { MAX_QUESTION_LENGTH } from "@/lib/rag/core";
import { RagError, RagTimeoutError, answerQuestion, type RagTimings } from "@/lib/rag/answer";

// POST のルートは Node.js ランタイムでリクエストごとに実行される。
// 回答は rag_sample.py を起動せず、同じ処理を移した src/lib/rag/ でサーバー内に作る。

const TIMEOUT_MS = 120_000; // 以前の Python 実行と同じ制限時間

// 回答の中の「（出典: ファイル名 p.ページ）」から出典の一覧を作る
const CITATION_PATTERN = /（出典: (.+?) p\.(\d+)）/g;

// 計測結果（ミリ秒）。ログには処理名と時間だけを出す
type Timings = RagTimings & { auth?: number; save?: number; total?: number };

const TIMING_LABELS: [keyof Timings, string][] = [
  ["auth", "ログイン確認"],
  ["embed", "OpenAIでの質問のベクトル化"],
  ["search", "Supabaseでの検索と前後ページの取得"],
  ["generate", "Claudeでの回答生成"],
  ["save", "会話履歴の保存"],
  ["total", "合計"],
];

function logTimings(timings: Timings) {
  const lines = TIMING_LABELS.flatMap(([key, label]) => {
    const ms = timings[key];
    return ms === undefined ? [] : [`  ${label}: ${(ms / 1000).toFixed(2)}秒`];
  });
  console.log(["[api/ask] 所要時間", ...lines].join("\n"));
}

function extractSources(answer: string): Source[] {
  const seen = new Map<string, Source>();
  for (const match of answer.matchAll(CITATION_PATTERN)) {
    const source = { file: match[1], page: Number(match[2]) };
    seen.set(`${source.file}\u0000${source.page}`, source);
  }
  return [...seen.values()];
}

function errorResponse(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const timings: Timings = {};
  try {
    return await handleAsk(request, timings);
  } finally {
    timings.total = performance.now() - startedAt;
    logTimings(timings);
  }
}

async function handleAsk(request: Request, timings: Timings): Promise<Response> {
  // 回答を作る前に、サーバー側でログインとメールドメインを確認する
  let started = performance.now();
  const auth = await getAuthStatus();
  timings.auth = performance.now() - started;
  if (auth.status === "signed_out") {
    return errorResponse("ログインしてください。", 401);
  }
  if (auth.status === "forbidden_domain") {
    return errorResponse("このアカウントでは検索できません。", 403);
  }

  // フォーム送信など JSON 以外のリクエストは受け付けない（他サイトからの送信対策）
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return errorResponse("リクエストの形式が正しくありません。", 415);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("リクエストの形式が正しくありません。", 400);
  }

  const raw = (body as { question?: unknown } | null)?.question;
  const question = typeof raw === "string" ? raw.trim() : "";
  if (!question) {
    return errorResponse("質問を入力してください。", 400);
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return errorResponse(`質問は${MAX_QUESTION_LENGTH}文字以内で入力してください。`, 400);
  }

  let answer: string;
  try {
    answer = (
      await answerQuestion(question, { signal: AbortSignal.timeout(TIMEOUT_MS), timings })
    ).trim();
  } catch (error) {
    if (error instanceof RagTimeoutError) {
      console.error("[api/ask] 回答の作成が制限時間を超えました");
      return errorResponse("回答に時間がかかりすぎたため中断しました。", 504);
    }
    // RagError のメッセージは原因の短い説明だけ（質問・回答・キーは含まない）
    console.error(
      error instanceof RagError
        ? `[api/ask] 回答を作成できませんでした: ${error.message}`
        : `[api/ask] 回答の作成中に予期しないエラー: ${error instanceof Error ? error.constructor.name : typeof error}`,
    );
    return errorResponse("回答を取得できませんでした。", 500);
  }

  if (!answer) {
    console.error("[api/ask] 回答が空でした");
    return errorResponse("回答を取得できませんでした。", 500);
  }

  const sources = extractSources(answer);
  // 回答を得たあと、ログイン中のユーザーのセッションで履歴を保存する（Secret key は使わない）
  // 保存に失敗しても回答は返し、saved: false で画面に知らせる
  started = performance.now();
  const conversation = await saveConversation(auth.supabase, { question, answer, sources });
  timings.save = performance.now() - started;
  if (!conversation) {
    console.error("[api/ask] failed to save conversation");
  }

  return Response.json({ answer, sources, saved: conversation !== null, conversation });
}
