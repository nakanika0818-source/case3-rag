"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isAllowedEmail } from "@/lib/auth/allowed-domains";

export type LoginState = { error: string | null };

const INVALID_CREDENTIALS = "メールアドレスまたはパスワードが正しくありません。";

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "メールアドレスとパスワードを入力してください。" };
  }
  // 対象外のドメインは Supabase に問い合わせる前に断る
  if (!isAllowedEmail(email)) {
    return { error: "このメールアドレスではログインできません。" };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      return { error: INVALID_CREDENTIALS };
    }
    // Supabase 側に登録されたメールアドレスでも、念のためドメインを確かめ直す
    if (!isAllowedEmail(data.user.email)) {
      await supabase.auth.signOut();
      return { error: "このメールアドレスではログインできません。" };
    }
  } catch {
    return { error: "ログインできませんでした。時間をおいて再度お試しください。" };
  }

  redirect("/");
}

export async function logout() {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch {
    // 失敗してもログイン画面へ戻す
  }
  redirect("/login");
}
