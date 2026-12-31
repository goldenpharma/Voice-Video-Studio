import { headers } from "next/headers";
import { Card, CardHint, CardTitle } from "@/components/ui";
import { originOf } from "@/lib/mcp/oauth";
import { MCP_PATH } from "@/lib/mcp/oauth-core";

const STEPS = [
  "In Claude, open Settings, then Connectors, and choose Add custom connector.",
  "Name it Sidfiy Studio and paste the address below.",
  "Press Connect. This studio opens: sign in if asked, then press Allow.",
];

/** Settings → About: the address to paste into Claude to use the studio from a Claude chat. */
export async function ConnectClaude() {
  const address = `${originOf(new Request("http://studio.invalid/", { headers: await headers() }))}${MCP_PATH}`;
  return (
    <Card>
      <CardTitle>Use the studio from Claude</CardTitle>
      <CardHint>Ask Claude to make a voiceover, start a video from one idea, or check progress and spending. It never schedules or uploads, and it cannot see your keys.</CardHint>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
        {STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <label className="mt-3 block text-sm font-medium" htmlFor="claude-connector-address">
        Connector address
      </label>
      <input
        id="claude-connector-address"
        readOnly
        value={address}
        data-testid="claude-connector-address"
        className="mt-1 min-h-11 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-900"
      />
      <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">Each person connects with their own studio login. Removing someone from the team disconnects their Claude at once.</p>
    </Card>
  );
}
