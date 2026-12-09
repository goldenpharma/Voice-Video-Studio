import { NextResponse, type NextRequest } from "next/server";
import { createSessionClient } from "@/lib/supabase/server";

/** Landing point for the emailed sign-in link. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const home = request.nextUrl.clone();
  home.search = "";
  if (code) {
    try {
      const supabase = await createSessionClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        home.pathname = "/";
        return NextResponse.redirect(home);
      }
    } catch {
      // fall through to the login page
    }
  }
  home.pathname = "/login";
  home.search = "?reason=link_expired";
  return NextResponse.redirect(home);
}
