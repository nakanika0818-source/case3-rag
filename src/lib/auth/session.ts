import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isAllowedEmail } from "./allowed-domains";

export type AuthStatus =
  | { status: "signed_in"; userId: string; email: string; supabase: SupabaseClient }
  | { status: "signed_out" }
  | { status: "forbidden_domain" };

// サーバー側で Supabase Auth に問い合わせてログイン状態を確かめる。
// Cookie の中身をそのまま信用せず、getUser() で検証済みのユーザーだけを使う。
// ログイン済みのときは、同じセッションの Supabase クライアントも返す（履歴の保存などに使う）
export async function getAuthStatus(): Promise<AuthStatus> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return { status: "signed_out" };

    const email = data.user.email;
    if (!email || !isAllowedEmail(email)) return { status: "forbidden_domain" };
    return { status: "signed_in", userId: data.user.id, email, supabase };
  } catch {
    return { status: "signed_out" };
  }
}
