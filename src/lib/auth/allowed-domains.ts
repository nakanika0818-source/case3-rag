// proxy.ts とサーバー側からだけ使う（NEXT_PUBLIC_ ではないのでブラウザには渡らない）
// ALLOWED_EMAIL_DOMAINS にカンマ区切りで指定（例: example.co.jp,example.com）
// 未設定のときは、だれもログイン・検索できない（安全側に倒す）
function getAllowedDomains(): Set<string> {
  return new Set(
    (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
      .split(",")
      .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
      .filter(Boolean),
  );
}

// ドメインは完全一致で判定する（sub.example.com や example.com.evil.jp は別ドメイン扱い）
export function isAllowedEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at <= 0 || at === normalized.length - 1) return false;
  return getAllowedDomains().has(normalized.slice(at + 1));
}
