import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAuthStatus } from "@/lib/auth/session";
import { listRecentConversations } from "@/lib/conversations";
import { logout } from "./auth-actions";
import { AskForm } from "./ask-form";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-16">
      <h1 className="text-3xl font-bold">社内文書検索AI</h1>
      {/* ログイン確認はリクエストごとに行うため、Suspense の内側で読み込む */}
      <Suspense fallback={<p className="mt-8 text-sm text-gray-500">読み込み中…</p>}>
        <SignedInContent />
      </Suspense>
    </main>
  );
}

async function SignedInContent() {
  const auth = await getAuthStatus();
  // 未ログイン・対象外ドメインはログイン画面へ（対象外ドメインのセッションは proxy.ts が削除する）
  if (auth.status !== "signed_in") redirect("/login");

  // 再読み込みしても表示できるよう、保存済みの履歴をサーバー側で読み込む
  const history = await listRecentConversations(auth.userId);

  return (
    <>
      <div className="mt-2 flex items-center justify-between gap-4 text-sm text-gray-600 dark:text-gray-400">
        <p>社内文書について質問を入力してください。</p>
        <form action={logout} className="flex shrink-0 items-center gap-3">
          <span className="hidden sm:inline">{auth.email}</span>
          <button
            type="submit"
            className="rounded-md border border-gray-300 px-3 py-1 hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
          >
            ログアウト
          </button>
        </form>
      </div>
      <AskForm initialHistory={history} />
    </>
  );
}
