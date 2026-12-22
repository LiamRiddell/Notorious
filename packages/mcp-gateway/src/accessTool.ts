/**
 * @module
 * `access_request` (docs/architecture/mcp.md): the gateway's tool an agent that reaches less than
 * everything calls to ask the person for more. Its input, when it is offered, and whether a scope
 * already reaches everything; the asking itself runs with the gateway's other tools (tools.ts).
 * Code Mode offers it as tools mode does (ADR-0413).
 */
import { MAX_ACCESS_REASON } from "@notorious/protocol";
import { object, optional, text } from "@notorious/commands";
import type { AgentSession, Scope } from "./session.ts";
import type { Tool, ToolContext } from "./tools.ts";

/**
 * The tool's name.
 */
export const ACCESS_TOOL = "access_request";

/**
 * The input of `access_request`: why the agent wants more, shown to the person.
 */
export const ACCESS = object({
  reason: optional(
    text({
      max: MAX_ACCESS_REASON,
      description: "Why you need more, in one sentence the person will read",
    }),
  ),
});

/**
 * Whether a scope already reaches everything: every board, with writes.
 */
export function reachesEverything(scope: Scope): boolean {
  return scope.boards === "all" && !scope.readOnly;
}

/**
 * `access_request`, for a session that reaches less than everything where the person can be asked.
 */
export function accessTool(context: ToolContext, session: AgentSession): Tool | null {
  if (context.requestAccess === undefined || reachesEverything(session.scope)) return null;
  return {
    name: ACCESS_TOOL,
    title: "Ask for more access",
    description: "Asks the person to let you reach more of the vault (another board, a project, " +
      "every board, or changing what you can only read). They choose what to allow; your tools " +
      "change to match, or you are refused.",
    inputSchema: ACCESS.json,
    annotations: { readOnlyHint: true },
  };
}
