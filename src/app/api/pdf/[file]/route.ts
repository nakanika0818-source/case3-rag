import { readFile } from "node:fs/promises";
import path from "node:path";
import { getAuthStatus } from "@/lib/auth/session";
import { isDocumentFile } from "@/lib/documents-shared";

// 教材PDFの置き場所（public/ の外）
const DOCS_DIR = path.join(process.cwd(), "private-docs");

function textResponse(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function GET(_request: Request, ctx: RouteContext<"/api/pdf/[file]">) {
  // 検索APIと同じく、ログインとメールドメインをサーバー側で確認する
  const auth = await getAuthStatus();
  if (auth.status === "signed_out") return textResponse("ログインしてください。", 401);
  if (auth.status === "forbidden_domain") return textResponse("このアカウントでは閲覧できません。", 403);

  // 許可した5本のファイル名と完全一致したときだけ配信する（../ などの指定はここで弾かれる）
  const { file } = await ctx.params;
  if (!isDocumentFile(file)) return textResponse("ファイルが見つかりません。", 404);

  let data: Buffer;
  try {
    data = await readFile(path.join(DOCS_DIR, file));
  } catch {
    console.error("[api/pdf] document file is missing");
    return textResponse("ファイルが見つかりません。", 404);
  }

  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(data.length),
      // ダウンロードではなくブラウザ内で表示する
      "Content-Disposition": `inline; filename="${file}"`,
      // ログインした本人のブラウザ以外（共有キャッシュなど）には保存させない
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
