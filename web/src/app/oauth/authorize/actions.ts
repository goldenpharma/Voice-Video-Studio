"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentMember } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { originOf, signingKey } from "@/lib/mcp/oauth";
import { checkAuthRequest, issueCode, redirectWithCode, redirectWithError } from "@/lib/mcp/oauth-core";

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource"] as const;

/** Allow or Cancel on the connect page. The request is checked again here; only a signed-in member can allow. */
export async function decideAction(formData: FormData): Promise<void> {
  const q: Record<string, string | undefined> = {};
  for (const f of FIELDS) {
    const v = formData.get(f);
    if (typeof v === "string" && v) q[f] = v;
  }
  const check = checkAuthRequest(q, signingKey());
  if (!check.ok) redirect(check.redirectTo ?? "/");
  if (formData.get("decision") !== "allow") redirect(redirectWithError(check.request, "access_denied"));
  const member = await currentMember();
  if (!member) redirect("/login");
  const h = await headers();
  const origin = originOf(new Request("http://studio.invalid/", { headers: h }));
  logEvent("mcp.allowed", { member: member.id, role: member.role });
  redirect(redirectWithCode(check.request, issueCode(check.request, member.id, origin, signingKey())));
}
