/**
 * @module
 * The vault writes a Code Mode session is offered as direct tools (ADR-0515, amending ADR-0413,
 * #2949). A run is one atomic change on one board, so it refuses every vault write ("call it
 * outside a run"); a session in Code Mode is offered four tools and no way outside a run, which
 * left a default agent unable to make a board or save a recipe. These writes are offered beside
 * Code Mode's four, one typed tool each, and a call to one is a call in tools mode: the same
 * command, the same scope check, the same write budget and the same answer.
 *
 * The set is the writes a first-run agent needs to do ordinary work that no script can do, that
 * are not about who may reach the vault or about other writers' work, and whose result the vault
 * keeps (the trash, a recipe's earlier versions). The rest stay tools mode only (ADR-0515).
 */
import { type Command, toolName } from "@notorious/commands";
import type { AgentSession } from "./session.ts";
import {
  callTool,
  offered,
  type Tool,
  type ToolContext,
  type ToolResult,
  writes,
} from "./tools.ts";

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
 * The commands of the set a session is offered now: written for a key that may write, in a scope
 * and a vault the command is offered to, exactly as the tools-mode list decides.
 */
function offeredWrites(context: ToolContext, session: AgentSession): Command[] {
  if (session.scope.readOnly) return [];
  const found: Command[] = [];
  for (const name of CODE_MODE_VAULT_WRITES) {
    const command = context.registry.get(name);
    if (command !== undefined && writes(command) && offered(context, session, command)) {
      found.push(command);
    }
  }
  return found;
}

/**
 * The direct tools beside Code Mode's four: each command's own tool, as tools mode lists it.
 */
export function codeModeVaultTools(context: ToolContext, session: AgentSession): Tool[] {
  return offeredWrites(context, session).map((command) => ({
    name: toolName(command.name),
    title: command.title,
    description: command.description,
    inputSchema: command.input.json,
    ...(command.output === undefined ? {} : { outputSchema: command.output.json }),
    annotations: { readOnlyHint: false },
  }));
}

/**
 * Runs the tool named `name` when it is one of the set, as tools mode runs it; undefined when it
 * is not, so a tool outside the set stays unknown in Code Mode.
 */
export async function callCodeModeVaultTool(
  context: ToolContext,
  session: AgentSession,
  name: unknown,
  args: unknown,
): Promise<ToolResult | undefined> {
  const command = context.registry.fromTool(name);
  if (command === undefined || !CODE_MODE_VAULT_WRITES.includes(command.name)) return undefined;
  return await callTool(context, session, name, args);
}
