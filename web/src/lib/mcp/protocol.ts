import { z } from "zod";
import type { Member } from "@/lib/members";

/*
 * The connector's wire format (Model Context Protocol, Streamable HTTP, one plain answer per call, no open streams,
 * so it stays light on Vercel). This file has no server imports: the tools are handed in.
 */

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const SERVER_INFO = { name: "sidfiy-studio", title: "Sidfiy Studio", version: "1.0.0" };

export const INSTRUCTIONS = [
  "Sidfiy Studio is a private studio that turns a script or an idea into a voiceover and a finished YouTube video.",
  "Start with studio_overview. Use list_channels and list_voices to get the ids the other tools need.",
  "Money is in Indian rupees. A paid step first answers with its cost; call it again with confirm_cost set to true only after the person agrees.",
  "Voiceovers and videos take minutes: start one, then check it with get_voiceover or get_auto_video instead of waiting.",
  "This connector never schedules, publishes or uploads to YouTube, and cannot see or change keys, budget limits or team members. Those stay in the Studio website.",
].join(" ");

export type ToolAnswer = { text: string; data?: Record<string, unknown>; isError?: boolean };

export type Tool<S extends z.ZodType = z.ZodType> = {
  name: string;
  title: string;
  description: string;
  input: S;
  /** True when the tool only reads. */
  readOnly: boolean;
  /** Owner-only tools are hidden from editors and refused if called. */
  ownerOnly?: boolean;
  run(member: Member, input: z.infer<S>): Promise<ToolAnswer>;
};

export function defineTool<S extends z.ZodType>(tool: Tool<S>): Tool {
  return tool as unknown as Tool;
}

type Rpc = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
type RpcAnswer = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const fail = (id: RpcAnswer["id"], code: number, message: string): RpcAnswer => ({ jsonrpc: "2.0", id, error: { code, message } });

export function toolListing(tool: Tool) {
  const schema = z.toJSONSchema(tool.input) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: schema,
    annotations: { title: tool.title, readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: false },
  };
}

function visibleTools(tools: Tool[], member: Member): Tool[] {
  return tools.filter((t) => !t.ownerOnly || member.role === "owner");
}

async function callTool(tools: Tool[], member: Member, params: unknown, onError: (name: string, e: unknown) => void) {
  const p = params && typeof params === "object" ? (params as { name?: unknown; arguments?: unknown }) : {};
  const tool = tools.find((t) => t.name === p.name);
  if (!tool) return null;
  const answer = (a: ToolAnswer) => ({
    content: [{ type: "text", text: a.text }],
    ...(a.data ? { structuredContent: a.data } : {}),
    isError: Boolean(a.isError),
  });
  if (tool.ownerOnly && member.role !== "owner") return answer({ text: "Only the owner can do this.", isError: true });
  const parsed = tool.input.safeParse(p.arguments ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return answer({ text: `Check the details sent to ${tool.name}. ${where}${issue?.message ?? "Something is missing."}`, isError: true });
  }
  try {
    return answer(await tool.run(member, parsed.data));
  } catch (e) {
    onError(tool.name, e);
    return answer({ text: "The studio could not do that just now. Try again in a minute.", isError: true });
  }
}

/** One message in, one answer out (or nothing for a notification). */
export async function handleMessage(msg: unknown, tools: Tool[], member: Member, onError: (name: string, e: unknown) => void = () => {}): Promise<RpcAnswer | null> {
  const m = msg && typeof msg === "object" && !Array.isArray(msg) ? (msg as Rpc) : null;
  if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(null, -32600, "Invalid request");
  const isCall = typeof m.id === "string" || typeof m.id === "number";
  if (!isCall) return null; // notifications (initialized, cancelled …) need no answer
  const id = m.id as string | number;
  switch (m.method) {
    case "initialize": {
      const asked = (m.params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
      const version = (PROTOCOL_VERSIONS as readonly string[]).includes(String(asked)) ? String(asked) : PROTOCOL_VERSIONS[0];
      return { jsonrpc: "2.0", id, result: { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: visibleTools(tools, member).map(toolListing) } };
    case "tools/call": {
      const result = await callTool(tools, member, m.params, onError);
      return result ? { jsonrpc: "2.0", id, result } : fail(id, -32602, "Unknown tool");
    }
    default:
      return fail(id, -32601, "Method not found");
  }
}

/** A whole request body: one message or a batch. Null means "nothing to send back" (answer 202). */
export async function handleBody(body: unknown, tools: Tool[], member: Member, onError?: (name: string, e: unknown) => void): Promise<RpcAnswer | RpcAnswer[] | null> {
  if (Array.isArray(body)) {
    if (!body.length || body.length > 20) return fail(null, -32600, "Invalid request");
    const out: RpcAnswer[] = [];
    for (const m of body) {
      const a = await handleMessage(m, tools, member, onError);
      if (a) out.push(a);
    }
    return out.length ? out : null;
  }
  return handleMessage(body, tools, member, onError);
}
