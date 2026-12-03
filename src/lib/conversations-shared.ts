// サーバーと画面の両方で使う型・関数（キーや Supabase クライアントは含めない）

export type Source = { file: string; page: number };

export type Conversation = {
  id: string;
  question: string;
  answer: string;
  sources: Source[];
  createdAt: string;
};

export const HISTORY_LIMIT = 10;

// DB や API から来た出典を、表示できる形だけに絞る
export function toSources(value: unknown): Source[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const { file, page } = item as { file?: unknown; page?: unknown };
    return typeof file === "string" && typeof page === "number" && Number.isInteger(page)
      ? [{ file, page }]
      : [];
  });
}

// サーバーとブラウザで表示がずれないよう、日本時間に固定して書式化する
const dateFormatter = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dateFormatter.format(date);
}
