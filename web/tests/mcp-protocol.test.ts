import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineTool, handleBody, handleMessage, PROTOCOL_VERSIONS, type Tool } from "@/lib/mcp/protocol";
import type { Member } from "@/lib/members";

const owner: Member = { id: "o", email: "o@example.com", display_name: "Owner", role: "owner", user_id: "u", active: true };
const editor: Member = { ...owner, id: "e", role: "editor" };

const ran = vi.fn();
const tools: Tool[] = [
  defineTool({
    name: "say",
    title: "Say",
    description: "Says a word back.",
    input: z.object({ word: z.string().min(1), times: z.number().int().optional() }),
    readOnly: true,
    async run(member, input) {
      ran(member.id, input);
      return { text: `${member.display_name}: ${input.word}`, data: { word: input.word } };
    },
  }),
  defineTool({ name: "owner_thing", title: "Owner thing", description: "Owner only.", input: z.object({}), readOnly: false, ownerOnly: true, run: async () => ({ text: "done" }) }),
  defineTool({
    name: "breaks",
    title: "Breaks",
    description: "Always fails.",
    input: z.object({}),
    readOnly: true,
    run: async () => {
      throw new Error("secret detail sk-abcdefgh12345678");
    },
  }),
];

const call = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, params });
type Result = { result?: Record<string, unknown>; error?: { code: number } };
const send = async (msg: unknown, member = owner) => (await handleMessage(msg, tools, member)) as Result | null;

describe("connector messages", () => {
  it("says hello with a version Claude asked for, or the newest", async () => {
    const a = await send(call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude" } }));
    expect(a?.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "sidfiy-studio" } });
    const b = await send(call("initialize", { protocolVersion: "1999-01-01" }));
    expect(b?.result?.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
  });

  it("answers nothing to a notification and pong to a ping", async () => {
    expect(await send({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect((await send(call("ping")))?.result).toEqual({});
    expect(await handleBody([{ jsonrpc: "2.0", method: "notifications/initialized" }], tools, owner)).toBeNull();
  });

  it("lists tools with a plain schema, hiding owner-only ones from editors", async () => {
    const all = (await send(call("tools/list")))?.result?.tools as { name: string; inputSchema: { type: string; properties: object; required?: string[] } }[];
    expect(all.map((t) => t.name)).toEqual(["say", "owner_thing", "breaks"]);
    expect(all[0]!.inputSchema).toMatchObject({ type: "object", required: ["word"] });
    expect(all[0]!.inputSchema).not.toHaveProperty("$schema");
    const forEditor = (await send(call("tools/list"), editor))?.result?.tools as { name: string }[];
    expect(forEditor.map((t) => t.name)).toEqual(["say", "breaks"]);
  });

  it("runs a tool as the signed-in member", async () => {
    const a = await send(call("tools/call", { name: "say", arguments: { word: "hi" } }), editor);
    expect(a?.result).toEqual({ content: [{ type: "text", text: "Owner: hi" }], structuredContent: { word: "hi" }, isError: false });
    expect(ran).toHaveBeenLastCalledWith("e", { word: "hi" });
  });

  it("refuses bad details, owner-only tools for editors, and unknown tools", async () => {
    ran.mockClear();
    const bad = await send(call("tools/call", { name: "say", arguments: { word: 5 } }));
    expect(bad?.result?.isError).toBe(true);
    expect(ran).not.toHaveBeenCalled();
    const refused = await send(call("tools/call", { name: "owner_thing", arguments: {} }), editor);
    expect(refused?.result).toMatchObject({ isError: true, content: [{ text: "Only the owner can do this." }] });
    expect((await send(call("tools/call", { name: "owner_thing" })))?.result?.isError).toBe(false);
    expect((await send(call("tools/call", { name: "nope" })))?.error?.code).toBe(-32602);
    expect((await send(call("resources/list")))?.error?.code).toBe(-32601);
    expect((await send({ id: 1, method: "ping" }))?.error?.code).toBe(-32600);
  });

  it("a tool that breaks gives a plain message and keeps the reason out of the answer", async () => {
    const seen: string[] = [];
    const a = (await handleMessage(call("tools/call", { name: "breaks" }), tools, owner, (name) => seen.push(name))) as Result;
    expect(a.result?.isError).toBe(true);
    expect(JSON.stringify(a)).not.toContain("secret detail");
    expect(seen).toEqual(["breaks"]);
  });

  it("handles a batch and refuses an empty or huge one", async () => {
    const out = (await handleBody([call("ping", undefined, 1), { jsonrpc: "2.0", method: "notifications/initialized" }, call("ping", undefined, "b")], tools, owner)) as { id: unknown }[];
    expect(out.map((o) => o.id)).toEqual([1, "b"]);
    expect(await handleBody([], tools, owner)).toMatchObject({ error: { code: -32600 } });
    expect(await handleBody(Array.from({ length: 21 }, () => call("ping")), tools, owner)).toMatchObject({ error: { code: -32600 } });
  });
});
