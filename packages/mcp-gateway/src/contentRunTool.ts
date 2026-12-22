/**
 * @module
 * An agent's plugin command on a pointed block's content (#1668, ADR-0406): `board.table.row.add`
 * and the commands like it name a block, and when that block points at a document they are run in
 * that document by one of its type's plans instead of on the board (`contentPlan` on the command).
 * The gateway reads the block over the agent's own connection, so the board's scope, lock and thread
 * rules hold and the document is always the one the block points at, refuses a locked block, and
 * asks the core to run the plan under the agent's own writer, after it has checked the owning
 * plugin is on and in the agent's groups. A block that points at nothing, or cannot be read, is
 * left to the command's board plan, which answers it as it always has.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Gateway
 *   participant Board
 *   participant Core
 *   Agent->>Gateway: board_table_row_add (id, cells)
 *   Gateway->>Board: read the block as the agent
 *   Board-->>Gateway: its kind, its pointer, whether it is locked
 *   Gateway->>Core: run plan row.add on the pointed document
 *   Core-->>Gateway: kept, or refused by name
 * ```
 */
import { cutText } from "@notorious/mcp-code-mode";
import {
  AGENT_CONTENT_RUN,
  AGENT_CONTENT_RUN_ANSWER,
  type AgentContentRunAnswer,
  type Command,
  commandGroup,
  type EditCommand,
} from "@notorious/commands";
import type { RefusalCode } from "@notorious/protocol";
import { check, ownField } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import { isRefusal, pointedBlock } from "./contentReadTool.ts";
import { withRunnerScope } from "./runnerScope.ts";
import { type AgentSession, scopeVault } from "./session.ts";
import type { VaultRunner } from "./tools.ts";

/**
 * How asking to run the command in the document ended: left to the board, refused, or done.
 */
export type ContentRunOutcome =
  | { readonly kind: "board" }
  | {
    readonly kind: "refused";
    readonly code: RefusalCode;
    readonly message: string;
    readonly retryAfter?: number | null;
  }
  | { readonly kind: "done"; readonly edits: number };

/**
 * Asks the core to run a plan, in the vault the agent works in.
 */
export type ContentRunAsk = (command: string, input: unknown) => Promise<unknown>;

/**
 * The refusal for what the core answered when the plan did not run, or null when it ran.
 */
function notRun(command: EditCommand, answer: AgentContentRunAnswer): ContentRunOutcome | null {
  // Content of another plugin reads the same as no content, so none says whom it belongs to.
  if (
    answer.owner === null || answer.type === null || answer.owner !== commandGroup(command.name)
  ) {
    return {
      kind: "refused",
      code: "missing",
      message: "this block shows no content you can change",
    };
  }
  if (!answer.on) {
    return {
      kind: "refused",
      code: "not_allowed",
      message: `the ${answer.owner} plugin is off, so its content cannot be changed`,
    };
  }
  if (!answer.allowed) {
    return {
      kind: "refused",
      code: "not_allowed",
      message: `you may not change content of the ${answer.owner} plugin`,
    };
  }
  return null;
}

/**
 * The refusal code a plan's refusal reaches the agent as.
 */
function codeOf(reason: string | undefined): RefusalCode {
  if (reason === "update_required") return "update_required";
  return reason === "not_owner" || reason === "token" ? "not_allowed" : "invalid";
}

/**
 * Runs `command`, whose arguments are `input` read, in the document block `board`/`block` points
 * at, or leaves it to the board when the block points at nothing.
 */
export async function runOnContent(
  session: AgentSession,
  ask: ContentRunAsk,
  command: EditCommand,
  board: string,
  input: Readonly<Record<string, unknown>>,
): Promise<ContentRunOutcome> {
  const route = command.contentPlan;
  const block = route === undefined ? undefined : ownField(input, route.block);
  if (route === undefined || typeof block !== "string" || !session.mayUse(board)) {
    return { kind: "board" };
  }
  // The block is read as the agent, so its pointer, never an id the agent gave, names the asset.
  const pointed = await pointedBlock(session, board, block);
  if (isRefusal(pointed)) return { kind: "board" };
  if (pointed.locked) {
    return { kind: "refused", code: "locked", message: `block ${cutText(block, 64)} is locked` };
  }
  const rest = Object.fromEntries(Object.entries(input).filter(([key]) => key !== route.block));
  const groups = session.scope.groups === undefined ? null : [...session.scope.groups];
  const { kind, asset } = pointed;
  let made: unknown;
  try {
    made = await ask(AGENT_CONTENT_RUN, {
      board,
      block,
      kind,
      asset,
      plan: route.plan,
      by: session.name,
      input: rest,
      groups,
    });
  } catch (error) {
    const failed: ContentRunOutcome = {
      kind: "refused",
      code: "invalid",
      message: "this content cannot be changed now; try again shortly",
    };
    return loggedFallback(error, failed, "agent");
  }
  const read = check(AGENT_CONTENT_RUN_ANSWER, made, "answer");
  if (!read.ok) {
    const fault = new UnexpectedError({
      message: `the content answer did not read, ${read.problem.path}: ${read.problem.message}`,
      part: "agent",
    });
    const failed: ContentRunOutcome = {
      kind: "refused",
      code: "invalid",
      message: "this content cannot be changed now",
    };
    return loggedFallback(fault, failed, "agent");
  }
  const refusal = notRun(command, read.value);
  if (refusal !== null) return refusal;
  const result = read.value.result;
  if (result?.ok === true) return { kind: "done", edits: result.edits };
  return {
    kind: "refused",
    code: codeOf(result?.reason),
    message: result?.message ?? "this content cannot be changed now",
  };
}

/**
 * Runs an edit command whose block points at a content document in that document (#1668), or
 * answers `board` when it does not and the board plans it. It spends from the write budget by its
 * input's size, as a vault write does (#1755), refusing past it by name before anything runs.
 */
export async function routeToContent(
  runner: VaultRunner | undefined,
  session: AgentSession,
  command: Command,
  board: string,
  read: unknown,
): Promise<ContentRunOutcome> {
  if (command.kind !== "edit" || command.contentPlan === undefined || runner === undefined) {
    return { kind: "board" };
  }
  const budget = session.writeBudget;
  const size = JSON.stringify(read ?? null).length;
  const input = typeof read === "object" && read !== null
    ? Object.fromEntries(Object.entries(read))
    : {};
  // The session holds the call while the core runs it, so a revoked, narrowed or decided session
  // refuses it before the document is written and a thread move waits for it (ADR-0505).
  const run = () =>
    withRunnerScope(session, (scope) => {
      const ask = (name: string, asked: unknown) =>
        runner(name, asked, scopeVault(session.scope), session.agent, scope);
      return runOnContent(session, ask, command, board, input);
    });
  if (budget === null) return await run();
  // The bytes are held while the plan runs, so plans run together are checked together (#1755).
  const spent = await budget.guarded(
    session.writeSpender,
    size,
    run,
    (made) => made.kind === "done",
  );
  if ("refusal" in spent) {
    return {
      kind: "refused",
      code: "budget_exceeded",
      message: spent.refusal.message,
      retryAfter: spent.refusal.retryAfter ?? null,
    };
  }
  return spent.answer;
}
