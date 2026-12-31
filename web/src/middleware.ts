import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { CONNECT_PATH } from "@/lib/login-next";

const PUBLIC_PAGES = ["/login", "/setup"];
// The Claude connector checks its own sign-in token (api/mcp) and its sign-in addresses hold nothing private.
const PUBLIC_PREFIXES = ["/auth/", "/api/cron/", "/api/worker/", "/api/mcp", "/api/oauth/", "/.well-known/oauth-"];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PAGES.includes(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const toLogin = () => {
    const login = request.nextUrl.clone();
    login.pathname = "/login";
    // Connecting Claude: come back to the Allow page after sign-in (the login page accepts no other return address).
    login.search = pathname === CONNECT_PATH ? `?next=${encodeURIComponent(pathname + request.nextUrl.search)}` : "";
    return NextResponse.redirect(login);
  };

  if (!url || !anonKey || url.includes("your-project-ref")) {
    return isPublicPath(pathname) ? NextResponse.next() : toLogin();
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });

  // Refreshes the session cookie if needed.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isPublicPath(pathname)) {
    const redirect = toLogin();
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)"],
};
