/**
 * @module
 * What an outside MCP client is sent for a tool's answer. A refusal carries its code, message and
 * locks as `structuredContent`, which the built-in agent reads from the gateway. A tool that
 * advertises an `outputSchema` has a result of another shape, and the official MCP clients check
 * any `structuredContent` against that schema, even on an error, and throw "does not match the
 * tool's output schema" in place of showing the refusal. So over HTTP the refusal of such a tool is
 * sent as its text alone, which still names the refusal's code and says why, with the fields beside
 * it in `_meta` under `notorious/refusal` (so a wait's length is not lost); every other answer is
 * sent as it is.
 */
import { type Incoming, type Response, resultResponse } from "./jsonRpc.ts";
import type { Tool } from "./tools.ts";

/**
 * The `_meta` key a stripped refusal's fields are kept under.
 */
export const REFUSAL_META = "notorious/refusal";

/**
 * The answer to send an outside client: `response` without its `structuredContent` when it is an
 * error result of a `tools/call` for a tool in `tools()` that advertises an `outputSchema`, and
 * `response` otherwise. `tools` is asked only for an error result, so most answers cost nothing.
 */
export function outsideAnswer(
  incoming: Incoming,
  response: Response | null,
  tools: () => readonly Tool[],
): Response | null {
  if (response === null || !("result" in response) || incoming.kind !== "request") {
    return response;
  }
  const { method, params } = incoming.request;
  const { result } = response;
  if (method !== "tools/call" || typeof result !== "object" || result === null) return response;
  if (!("isError" in result) || result.isError !== true || !("structuredContent" in result)) {
    return response;
  }
  const name = params["name"];
  const shaped = tools().some((tool) => tool.name === name && tool.outputSchema !== undefined);
  if (!shaped) return response;
  const { structuredContent, ...text } = result;
  const meta = "_meta" in result ? result._meta : undefined;
  const kept = typeof meta === "object" && meta !== null ? meta : {};
  return resultResponse(response.id, {
    ...text,
    _meta: { ...kept, [REFUSAL_META]: structuredContent },
  });
}
