// Tiny stand-in for Supabase Auth + REST, used only by the Playwright shell tests.
// Run: node tests/e2e/fake-supabase.mjs <port> <role>
import http from "node:http";

const port = Number(process.argv[2] ?? 54399);
const role = process.argv[3] ?? "owner";
const user = { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "owner@example.com" };
const members = [
  { id: "10000000-0000-4000-8000-000000000001", email: "owner@example.com", display_name: "Sidfiy", role, user_id: user.id, active: true, created_at: "2026-12-09T00:00:00Z" },
  { id: "10000000-0000-4000-8000-000000000002", email: "faizan@example.com", display_name: "Faizan", role: "editor", user_id: null, active: true, created_at: "2026-12-09T01:00:00Z" },
];

function send(res, status, body, accept = "") {
  let payload = body;
  if (Array.isArray(body) && accept.includes("vnd.pgrst.object")) payload = body[0] ?? null;
  res.writeHead(status, { "content-type": "application/json", "content-range": "0-0/*" });
  res.end(payload === undefined ? "" : JSON.stringify(payload));
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const accept = String(req.headers.accept ?? "");
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (url.pathname === "/auth/v1/user") return send(res, 200, user);
      if (url.pathname.startsWith("/auth/v1/logout")) return send(res, 204);
      if (url.pathname.startsWith("/rest/v1/rpc/")) return send(res, 200, 0);
      const table = url.pathname.replace("/rest/v1/", "");
      if (req.method !== "GET") return send(res, 200, []);
      if (table === "members") {
        const email = url.searchParams.get("email")?.replace(/^eq\./, "");
        return send(res, 200, email ? members.filter((m) => m.email === email) : members, accept);
      }
      return send(res, 200, [], accept);
    });
  })
  .listen(port, "127.0.0.1");
