import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fakeSignIn, seedProject, waitForApp } from "./helpers";

test.skip(!process.env.E2E_FAKE_SUPABASE, "The Claude connector test needs the fake Supabase stand-in");

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const rpc = (id: number, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, params });

test("Claude connects with a studio login and uses the tools as that member", async ({ page, context, request, baseURL }, info) => {
  const mcp = `${baseURL}/api/mcp`;

  // 1. No token: Claude is told where to sign in.
  const refused = await request.post(mcp, { data: rpc(1, "initialize", {}) });
  expect(refused.status()).toBe(401);
  expect(refused.headers()["www-authenticate"]).toContain(`resource_metadata="${baseURL}/.well-known/oauth-protected-resource/api/mcp"`);
  const resource = await (await request.get(`${baseURL}/.well-known/oauth-protected-resource/api/mcp`)).json();
  expect(resource).toMatchObject({ resource: mcp, authorization_servers: [baseURL] });
  const meta = await (await request.get(`${baseURL}/.well-known/oauth-authorization-server`)).json();
  expect(meta.code_challenge_methods_supported).toEqual(["S256"]);

  // 2. Only Claude may register.
  const evil = await request.post(meta.registration_endpoint, { data: { redirect_uris: ["https://evil.example/cb"] } });
  expect(evil.status()).toBe(400);
  const reg = await request.post(meta.registration_endpoint, { data: { client_name: "Claude", redirect_uris: [CLAUDE] } });
  expect(reg.status()).toBe(201);
  const clientId = (await reg.json()).client_id as string;

  // 3. The Allow page: signed out goes to sign-in first and comes back.
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CLAUDE, code_challenge: challenge, code_challenge_method: "S256", state: "state-123", resource: mcp });
  await page.goto(`/oauth/authorize?${query}`);
  await expect(page).toHaveURL(/\/login\?next=%2Foauth%2Fauthorize/);
  await fakeSignIn(context, baseURL!);
  await page.goto(`/oauth/authorize?${query}`);
  await waitForApp(page);
  await expect(page.getByText("Claude will be able to")).toBeVisible();
  await expect(page.getByTestId("connect-return-host")).toContainText("claude.ai");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: info.outputPath("connect-claude.png") });

  // 4. Allow sends a code back to Claude.
  await page.route("https://claude.ai/**", (route) => route.fulfill({ status: 200, contentType: "text/plain", body: "back at Claude" }));
  await page.getByTestId("connect-allow").click();
  await page.waitForURL(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback/);
  const back = new URL(page.url());
  expect(back.searchParams.get("state")).toBe("state-123");
  const code = back.searchParams.get("code")!;

  // 5. The code needs the right proof.
  const wrong = await request.post(meta.token_endpoint, { form: { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: CLAUDE, code_verifier: "x".repeat(64) } });
  expect(wrong.status()).toBe(400);
  const tokenRes = await request.post(meta.token_endpoint, { form: { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: CLAUDE, code_verifier: verifier } });
  expect(tokenRes.status()).toBe(200);
  const tokens = await tokenRes.json();
  const auth = { authorization: `Bearer ${tokens.access_token}` };

  // 6. The tools.
  const title = `Connector test video ${info.project.name}`;
  const videoId = await seedProject(request, { title, channel: "handset-graveyard", status: "draft", currentStep: 1, script: "The pager was everywhere. Then it was gone." });
  const hello = await (await request.post(mcp, { headers: auth, data: rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "1" } }) })).json();
  expect(hello.result.serverInfo.name).toBe("sidfiy-studio");
  expect((await request.post(mcp, { headers: auth, data: { jsonrpc: "2.0", method: "notifications/initialized" } })).status()).toBe(202);
  const list = await (await request.post(mcp, { headers: auth, data: rpc(2, "tools/list") })).json();
  const names = (list.result.tools as { name: string }[]).map((t) => t.name);
  expect(names).toEqual(expect.arrayContaining(["studio_overview", "list_channels", "list_voices", "list_videos", "get_video", "make_voiceover", "get_voiceover", "start_auto_video", "get_auto_video"]));
  for (const forbidden of ["schedule", "upload", "publish", "delete", "settings", "key", "member"]) expect(names.filter((n) => n.includes(forbidden))).toEqual([]);

  const call = async (name: string, args: Record<string, unknown> = {}) => (await (await request.post(mcp, { headers: auth, data: rpc(3, "tools/call", { name, arguments: args }) })).json()).result;
  const overview = await call("studio_overview");
  expect(overview.isError).toBe(false);
  expect(overview.content[0].text).toContain("Connected as Sidfiy (owner)");
  expect(overview.content[0].text).toContain("₹");
  const channels = await call("list_channels");
  expect(channels.content[0].text).toContain("Handset Graveyard");
  const voices = await call("list_voices", { language: "en-US" });
  expect(voices.isError).toBe(false);
  const videos = await call("list_videos");
  expect(videos.content[0].text).toContain(title);
  const video = await call("get_video", { video_id: videoId });
  expect(video.content[0].text).toContain("The pager was everywhere.");
  expect((await call("get_video", { video_id: "not-an-id" })).isError).toBe(true);
  expect((await call("get_video_file", { video_id: videoId })).content[0].text).toContain("no finished file yet");

  // 7. Refresh works; a made-up token does not.
  const refreshed = await request.post(meta.token_endpoint, { form: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId } });
  expect(refreshed.status()).toBe(200);
  expect((await request.post(mcp, { headers: { authorization: "Bearer ssa_e30.AAAA" }, data: rpc(9, "ping") })).status()).toBe(401);
  expect((await request.get(mcp)).status()).toBe(405);
});

test("Cancel on the Allow page tells Claude it was refused", async ({ page, context, request, baseURL }) => {
  const reg = await request.post(`${baseURL}/api/oauth/register`, { data: { redirect_uris: [CLAUDE] } });
  const clientId = (await reg.json()).client_id as string;
  const challenge = createHash("sha256").update("y".repeat(64)).digest("base64url");
  await fakeSignIn(context, baseURL!);
  await page.goto(`/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CLAUDE, code_challenge: challenge, code_challenge_method: "S256", state: "s" })}`);
  await waitForApp(page);
  await page.route("https://claude.ai/**", (route) => route.fulfill({ status: 200, contentType: "text/plain", body: "back at Claude" }));
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.waitForURL(/error=access_denied/);

  // A request with a return address that is not Claude's shows a message and goes nowhere.
  await page.goto(`/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "https://evil.example/cb", code_challenge: challenge, code_challenge_method: "S256" })}`);
  await expect(page.getByText("does not belong to Claude")).toBeVisible();
});

test("Settings shows the connector address", async ({ page, context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
  await page.goto("/settings?tab=about");
  await waitForApp(page);
  await expect(page.getByTestId("claude-connector-address")).toHaveValue(`${baseURL}/api/mcp`);
});
