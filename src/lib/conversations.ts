import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { HISTORY_LIMIT, toSources, type Conversation, type Source } from "./conversations-shared";

// 列名は create_conversations.sql の public.conversations に合わせる
const TABLE = "conversations";
const COLUMNS = "id, question, answer, sources, created_at";

type Row = { id: string; question: string; answer: string; sources: unknown; created_at: string };

function toConversation(row: Row): Conversation {
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    sources: toSources(row.sources),
    createdAt: row.created_at,
  };
}

// ログイン中のユーザーのセッション（公開用キー + Cookie）で保存する。
// user_id と created_at は DB の既定値（auth.uid()・now()）に任せ、RLS で本人の行だけに限る。
// 失敗したときは null を返す（回答の表示は止めない）
export async function saveConversation(
  supabase: SupabaseClient,
  input: { question: string; answer: string; sources: Source[] },
): Promise<Conversation | null> {
  try {
    const { data, error } = await supabase
      .from(TABLE)
      .insert({ question: input.question, answer: input.answer, sources: input.sources })
      .select(COLUMNS)
      .single<Row>();
    if (error || !data) return null;
    return toConversation(data);
  } catch {
    return null;
  }
}

// 本人の最新の履歴を新しい順に取得する。失敗したときは null を返す
export async function listRecentConversations(userId: string): Promise<Conversation[] | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from(TABLE)
      .select(COLUMNS)
      // RLS でも本人の行に限られるが、索引 (user_id, created_at) を使うため明示する
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT)
      .returns<Row[]>();
    if (error || !data) return null;
    return data.map(toConversation);
  } catch {
    return null;
  }
}
