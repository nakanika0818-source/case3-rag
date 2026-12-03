// ログインには Supabase の公開用キー（publishable key）だけを使う。
// Secret key はここでは読まず、rag_sample.py がサーバー側の環境変数から直接読む。
export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL と NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY を設定してください。",
    );
  }
  // 誤ってサーバー用キーを公開用の変数に入れた場合は、ブラウザへ渡る前に止める
  if (key.startsWith("sb_secret_")) {
    throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY に Secret key が設定されています。");
  }
  return { url, key };
}
