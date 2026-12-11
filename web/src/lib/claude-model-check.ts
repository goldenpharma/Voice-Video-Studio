import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getSecret } from "@/lib/secrets";

export type ModelCheck = "ok" | "unknown_model" | "no_key" | "bad_key" | "unreachable";

/**
 * Asks Claude whether a model name exists (Models API: a free lookup, no tokens, no model call).
 * The key is read on the server and used in memory only; nothing from the answer is logged or returned.
 */
export async function checkClaudeModel(model: string, client?: Pick<Anthropic, "models">): Promise<ModelCheck> {
  let c = client;
  if (!c) {
    const key = await getSecret("anthropic_api_key").catch(() => null);
    if (!key) return "no_key";
    c = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 8_000 });
  }
  try {
    await c.models.retrieve(model);
    return "ok";
  } catch (err) {
    if (err instanceof Anthropic.NotFoundError) return "unknown_model";
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return "bad_key";
    return "unreachable";
  }
}
