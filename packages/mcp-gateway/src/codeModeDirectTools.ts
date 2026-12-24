/**
 * @module
 * The tools a Code Mode session is offered beside Code Mode's own, for what a run cannot do
 * (ADR-0515, amending ADR-0413, #2949, #3986). A run is one atomic change on one board that hands back
 * a little text, so it refuses every vault write ("call it outside a run"), and it has no room for a
 * whole export; and a session in Code Mode has no way outside a run, which left a default agent
 * unable to make a board, save a recipe or take a board's files. Those commands are offered as direct
 * tools, one typed tool each, and a call to one is a call in tools mode: the same command, the same
 * scope check, the same write budget and the same answer.
 *
 * The vault writes in the set are those a first-run agent needs to do ordinary work that no script
 * can do, that are not about who may reach the vault or about other writers' work, and whose result
 * the vault keeps (the trash, a recipe's earlier versions). The rest stay tools mode only (ADR-0515).
 */
import type { Command } from "@notorious/commands";
import { toolOf } from "./commandTool.ts";
import type { AgentSession } from "./session.ts";
import { callTool, mayCall, type Tool, type ToolContext, type ToolResult } from "./tools.ts";

/**
 * The vault commands a Code Mode session may call as direct tools, in the order they are listed.
 */
export const CODE_MODE_VAULT_WRITES: readonly string[] = Object.freeze([
  "vault.project.create",
  "vault.board.create",
  "vault.entry.rename",
  "vault.entry.move",
  "vault.entry.remove",
  "vault.entry.restore",
  "vault.recipe.save",
  "vault.recipe.update",
  "vault.recipe.rename",
  "vault.recipe.remove",
  "vault.recipe.restore",
  "vault.image.store",
  "vault.file.store",
]);

/**
 * The reads a Code Mode session may call as direct tools: those whose ordinary answer is larger than
 * a run hands back, so a script could only take it a piece at a time.
 */
export const CODE_MODE_WHOLE_READS: readonly string[] = Object.freeze(["board.export.files"]);

/**
 * The commands of the set a session is offered now: in a scope and a vault the command is offered
 * to, and none that writes for a key that only reads, exactly as the tools-mode list decides.
 */
function offeredDirect(context: ToolContext, session: AgentSession): Command[] {
  return [...CODE_MODE_VAULT_WRITES, ...CODE_MODE_WHOLE_READS].flatMap((name) => {
    const command = context.registry.get(name);
    return command !== undefined && mayCall(context, session, command) ? [command] : [];
  });
}

/**
 * The direct tools beside Code Mode's own: each command's tool as tools mode lists it.
 */
export function codeModeDirectTools(context: ToolContext, session: AgentSession): Tool[] {
  return offeredDirect(context, session).map((command) => toolOf(context, command));
}

/**
 * Runs the tool named `name` when it is one of the set, as tools mode runs it; undefined when it
 * is not, so a tool outside the set stays unknown in Code Mode.
 */
export async function callCodeModeDirectTool(
  context: ToolContext,
  session: AgentSession,
  name: unknown,
  args: unknown,
): Promise<ToolResult | undefined> {
  const command = context.registry.fromTool(name);
  if (command === undefined) return undefined;
  const direct = CODE_MODE_VAULT_WRITES.includes(command.name) ||
    CODE_MODE_WHOLE_READS.includes(command.name);
  return direct ? await callTool(context, session, name, args) : undefined;
}
