import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { isAllowedEmail } from "@/lib/auth/allowed-domains";

// ログインセッションの Cookie を更新し、未ログインのままトップページを開いたらログイン画面へ案内する。
// ここは画面遷移のための簡易チェック。最終的な確認はページと /api/ask で個別に行う。
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { url, key } = getSupabaseConfig();

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  let signedIn = false;
  if (claims) {
    if (isAllowedEmail(typeof claims.email === "string" ? claims.email : null)) {
      signedIn = true;
    } else {
      // 対象外ドメインのセッションは削除する（/ と /login の往復も防ぐ）
      await supabase.auth.signOut({ scope: "local" });
    }
  }

  if (!signedIn && request.nextUrl.pathname === "/") {
    return redirectWithCookies(request, response, "/login");
  }
  return response;
}

// 更新した Cookie を失わないよう、リダイレクトにも引き継ぐ
function redirectWithCookies(request: NextRequest, from: NextResponse, path: string) {
  const redirect = NextResponse.redirect(new URL(path, request.url));
  for (const cookie of from.cookies.getAll()) redirect.cookies.set(cookie);
  const cacheControl = from.headers.get("Cache-Control");
  if (cacheControl) redirect.headers.set("Cache-Control", cacheControl);
  return redirect;
}

export const config = {
  matcher: ["/", "/login", "/api/ask", "/api/pdf/:path*"],
};
