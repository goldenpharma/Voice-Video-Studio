import { NextResponse, type NextRequest } from "next/server";
import { createSessionClient } from "@/lib/supabase/server";

async function signOut(request: NextRequest) {
  try {
    const supabase = await createSessionClient();
    await supabase.auth.signOut();
  } catch {
    // Not configured or already signed out — still go to the login page.
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = request.nextUrl.searchParams.get("reason") === "not_member" ? "?reason=not_member" : "";
  return NextResponse.redirect(url, { status: 303 });
}

export const GET = signOut;
export const POST = signOut;
