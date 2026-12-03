// 配信を許可する教材PDF（この5本だけ）。サーバーと画面の両方で使う。
// ファイル名は rag_sample.py が出典に出す source_file と同じ。
// 実体は rag-web/private-docs/ にあり、public/ の外なので直接は配信されない。
export const DOCUMENTS = {
  "case3-doc1-employment-rules.pdf": { title: "就業規則（抜粋）", pages: 2 },
  "case3-doc2-expense-manual.pdf": { title: "経費精算マニュアル", pages: 2 },
  "case3-doc3-security-policy.pdf": { title: "情報セキュリティ規程", pages: 2 },
  "case3-doc4-remote-work.pdf": { title: "リモートワーク規程", pages: 1 },
  "case3-doc5-it-onboarding.pdf": { title: "社内ITツール・アカウント申請ガイド", pages: 2 },
} as const satisfies Record<string, { title: string; pages: number }>;

export type DocumentFile = keyof typeof DOCUMENTS;

export function isDocumentFile(file: string): file is DocumentFile {
  return Object.hasOwn(DOCUMENTS, file);
}

// 出典の表示名。教材なら文書名、それ以外（仮の資料など）はファイル名のまま
export function sourceLabel(file: string): string {
  return isDocumentFile(file) ? DOCUMENTS[file].title : file;
}

// 出典のリンク先。教材の実在するページだけリンクにし、それ以外は null（文字だけ表示）
export function sourceHref(file: string, page: number): string | null {
  if (!isDocumentFile(file)) return null;
  if (!Number.isInteger(page) || page < 1 || page > DOCUMENTS[file].pages) return null;
  // #page=N は Edge・Chrome などの PDF ビューアーで該当ページを開く指定
  return `/api/pdf/${encodeURIComponent(file)}#page=${page}`;
}
