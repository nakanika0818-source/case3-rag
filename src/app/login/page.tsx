import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "ログイン | 社内文書検索AI",
};

export default function LoginPage() {
  return (
    <main className="mx-auto w-full max-w-sm flex-1 px-6 py-16">
      <h1 className="text-3xl font-bold">社内文書検索AI</h1>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
        社内のメールアドレスとパスワードでログインしてください。
      </p>
      <LoginForm />
      <p className="mt-6 text-xs text-gray-500">
        アカウントが必要な場合は、管理者にお問い合わせください。
      </p>
    </main>
  );
}
