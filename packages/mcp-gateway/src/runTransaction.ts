/**
 * @module
 * The gateway's run transaction (ADR-0413 decision 7): the `RunTransaction` a Code Mode run
 * writes through, built on today's board actor over the agent's own connection. Each binding call
 * is the agent's scoped command, the same path a `tools/call` takes, with its board messages
 * routed into the run: the first write names the one board the run writes and opens the actor's
 * transaction there; every later write and every read of that board go into it, so the script
 * reads its own writes; a write to a second board is refused `not_allowed`, and so is anything
 * that would change the board outside the run (an undo, a lock, a vault write).
 *
 * The scope is read at every call from the session as it is then, and again at commit: a key
 * narrowed while the run went refuses the commit, and nothing applies.
 */
import type { Command } from "@notorious/commands";
import type {
  BindingAnswer,
  RunChange,
  RunDifference,
  RunTransaction,
  TransactionAnswer,
} from "@notorious/mcp-code-mode";
import { NO_DIFFERENCE } from "@notorious/mcp-code-mode";
import type { ServerMessage } from "@notorious/protocol";
import { logFailure } from "@notorious/validation/errorReports";
import { ConnectionError } from "./boardConnection.ts";
import { type AgentSession, scopeVault } from "./session.ts";
import type { BoardMessage, CallRoute } from "./callRoute.ts";
import { CallPace } from "./runPace.ts";
import {
  callRouted,
  isOffered,
  mayCall,
  refused,
  type ToolContext,
  type ToolResult,
  writes,
} from "./tools.ts";

/**
 * Board messages a run may not send: each would change the board outside the run's one change.
 */
export const OUTSIDE_THE_RUN: ReadonlySet<string> = new Set([
  "command",
  "history",
  "lock",
  "unlock",
  "edit",
  "break",
]);

/**
 * What a run is told when it sends one of those messages: what it cannot do, why, and what is true
 * for the person to do. A session in Code Mode is offered no tool outside its runs for any of
 * them, so the words never send the agent looking for one.
 */
export const OUTSIDE_THE_RUN_WORDS: Readonly<Record<string, string>> = Object.freeze({
  history: "a run cannot undo or redo: its own changes are one step that lands when it ends. " +
    "To take this agent's work back, ask the person to press Discard in Activity",
  lock: "a run cannot take a lock: it changes the board in one step when it ends. " +
    "A block someone else locked refuses the run until they let go",
  unlock: "a run cannot release a lock: it holds none of its own",
  break: "a run cannot break another writer's lock",
  edit: "a run cannot hold an edit lease: it changes the board in one step when it ends",
  command: "a run cannot send that board message: the script's calls are its only way to the board",
});

/**
 * The most locks a refusal's details carry to the script.
 */
const MAX_LOCK_DETAILS = 10;

/**
 * A binding answer from a tool result: its structured value, or its refusal's code and message.
 */
export function bindingAnswerOf(result: ToolResult): BindingAnswer {
  const structured = result.structuredContent ?? {};
  if (result.isError !== true) return { ok: true, value: structured };
  const code = typeof structured["code"] === "string" ? structured["code"] : "invalid";
  const message = typeof structured["message"] === "string"
    ? structured["message"]
    : (result.content[0]?.text ?? "refused");
  // The locks in the way are facts about the board, kept for the script in details.
  const locks = structured["locks"];
  const details = Array.isArray(locks) && locks.length > 0
    ? { details: { locks: locks.slice(0, MAX_LOCK_DETAILS) } }
    : {};
  return { ok: false, error: { code, message, ...details } };
}

/**
 * What a binding call's answer is made into before the script reads it: the gateway's Code Mode
 * tools write each refusal for a model (`modelErrors.ts`). `command` is the command the name
 * reaches when the session may call it, else null.
 */
export type ExplainAnswer = (
  name: string,
  command: Command | null,
  answer: BindingAnswer,
) => BindingAnswer;

/**
 * The binding a script's `notorious.boards()` reaches: the boards the session may use.
 */
export const BOARD_LIST_BINDING = "board.list";

/**
 * One run's transaction for one agent session.
 */
export class GatewayRunTransaction implements RunTransaction {
  /**
   * The actor's name for it: a random UUID, which the protocol's id pattern takes.
   */
  readonly id = crypto.randomUUID();
  readonly #context: ToolContext;
  readonly #session: AgentSession;
  readonly #commands = new Map<string, Command>();
  readonly #explain: ExplainAnswer;
  /**
   * The run's own budget of calls a second (security review M1).
   */
  readonly #pace: CallPace;
  #board: string | null = null;
  /**
   * Every board the run named in a message to the actor: the one it writes, and each it only read,
   * whose transaction was opened at that first read so its base is the board as the script first
   * saw it (security review M6).
   */
  readonly #named = new Set<string>();
  #over = false;

  /**
   * A transaction for `session`'s next run; `explain` makes each answer what the script reads,
   * the answer as it is unless given.
   */
  constructor(
    context: ToolContext,
    session: AgentSession,
    explain: ExplainAnswer = (_name, _command, answer) => answer,
    pace: CallPace = new CallPace(),
  ) {
    this.#pace = pace;
    this.#context = context;
    this.#session = session;
    this.#explain = explain;
  }

  /**
   * The board the run writes, or null before its first write.
   */
  get board(): string | null {
    return this.#board;
  }

  /**
   * The script's only way out: each call run as the agent's command, routed into the run.
   */
  readonly bindings = async (name: string, input: unknown): Promise<BindingAnswer> => {
    if (this.#over) {
      return { ok: false, error: { code: "not_allowed", message: "this run has ended" } };
    }
    // Each call is paced by the run's own budget, so a loop of calls cannot peg the core (M1);
    // the run may have ended while the call waited.
    await this.#pace.take();
    if (this.#over) {
      return { ok: false, error: { code: "not_allowed", message: "this run has ended" } };
    }
    if (name === BOARD_LIST_BINDING) return await this.#boards();
    const route: CallRoute = {
      board: (board, message) => this.#route(board, message),
      command: (command) => this.#admit(command),
    };
    const result = await callRouted(this.#context, this.#session, name, input, route);
    const command = this.#context.registry.get(name);
    const known = command !== undefined && mayCall(this.#context, this.#session, command);
    return this.#explain(name, known ? command : null, bindingAnswerOf(result));
  };

  /**
   * The boards the session may use, each by id and name, as `notorious.boards()` answers them.
   */
  async #boards(): Promise<BindingAnswer> {
    const listed = await this.#context.boards.list(scopeVault(this.#session.scope));
    const boards = listed.filter((board) => this.#session.mayUse(board.id))
      .map((board) => ({ id: board.id, name: board.name }));
    return { ok: true, value: boards };
  }

  /**
   * A command the run may call, remembered so the commit checks it is still offered; a vault
   * command that writes would change the vault outside the run, and is refused.
   */
  #admit(command: Command): ToolResult | null {
    if (command.kind === "vault" && command.effect === "write") {
      return refused("not_allowed", `${command.name} changes the vault; call it outside a run`);
    }
    // A render paints the person's window and a window command acts on their screen; the script
    // is told only a size or a report, so nothing useful comes of either inside a run (M1).
    if (command.kind === "render" || command.kind === "window") {
      return refused(
        "not_allowed",
        `${command.name} acts on the person's screen; call it outside a run`,
      );
    }
    // Bringing people and the dot vote reach everyone on the board at once, outside the run's one
    // change, in a preview or a run that throws too (security review M2).
    if (command.kind === "selection" && writes(command)) {
      return refused("not_allowed", `${command.name} reaches other people; call it outside a run`);
    }
    this.#commands.set(command.name, command);
    return null;
  }

  /**
   * A board message as the run sends it: a write goes into the run's transaction on the one
   * board it writes, a read of that board reads the transaction, and the rest go as they are.
   */
  #route(board: string, message: BoardMessage): BoardMessage | ToolResult {
    // A call still in the bindings when the run ended must not open a transaction nobody ends.
    if (this.#over) return refused("not_allowed", "this run has ended");
    if (OUTSIDE_THE_RUN.has(message.type)) {
      const words = OUTSIDE_THE_RUN_WORDS[message.type] ?? `a run cannot send a ${message.type}`;
      return refused("not_allowed", words);
    }
    if (message.type === "run") {
      this.#board ??= board;
      if (board !== this.#board) {
        const why = `a run writes one board, and this one writes ${this.#board} already`;
        return refused("not_allowed", why);
      }
      // A run is one change: the actor keeps no call's note or edit session, only the commit's.
      this.#named.add(board);
      return { ...message, transaction: this.id };
    }
    if (message.type === "read") {
      // The first read of a board opens the transaction there, so a block another writer changes
      // after the script read it makes the commit `stale`, never a lost update. The copy of the
      // board is still made only at the first write, so a read costs no more than before.
      this.#named.add(board);
      return { ...message, transaction: this.id };
    }
    return message;
  }

  /**
   * Drops the run's transaction on every board it only read, so none is left open; `except` is the
   * board the run writes, which commit, preview or drop deals with itself.
   */
  async #dropReads(except: string | null): Promise<void> {
    const reads = [...this.#named].filter((board) => board !== except);
    for (const board of reads) {
      this.#named.delete(board);
      // A drop the board cannot hear is still a drop: the actor forgets the run when it is idle.
      await this.#send(board, "drop", null).catch((error: unknown) => logFailure(error));
    }
  }

  /**
   * Why the run may not commit now, read from the session's scope as it is: a key that may only
   * read, a board it may no longer use, or a command it is no longer offered.
   */
  #outOfScope(board: string): string | null {
    const scope = this.#session.scope;
    if (scope.readOnly) return "this agent may only read now";
    if (!this.#session.mayUse(board)) return `this agent may no longer use board ${board}`;
    for (const command of this.#commands.values()) {
      if (!isOffered(this.#context, this.#session, command)) {
        return `this agent may no longer run ${command.name}`;
      }
    }
    return null;
  }

  /**
   * Sends the transaction's end or preview to its board, answering a closed connection as the
   * refusal it is.
   */
  async #send(
    board: string,
    step: "commit" | "preview" | "drop",
    note: string | null,
  ): Promise<ServerMessage | ToolResult> {
    const message = { type: "transaction", board, transaction: this.id, step, note };
    try {
      return await this.#session.request(board, message);
    } catch (error) {
      if (error instanceof ConnectionError) return refused(error.reason, error.message);
      throw error;
    }
  }

  async commit(note: string | null): Promise<TransactionAnswer<RunChange | null>> {
    const board = this.#board;
    if (this.#over) return over();
    // A run that wrote nothing has nothing to commit; the boards it only read are let go.
    if (board === null) {
      this.#over = true;
      await this.#dropReads(null);
      return { ok: true, value: null };
    }
    const outside = this.#outOfScope(board);
    if (outside !== null) {
      await this.drop();
      return {
        ok: false,
        error: { code: "not_allowed", message: `${outside}; nothing was applied` },
      };
    }
    // The scope still holds: the run ends, lets go of the boards it only read and commits.
    this.#over = true;
    await this.#dropReads(board);
    const reply = await this.#send(board, "commit", note);
    if (!("type" in reply)) return refusalOf(reply);
    if (reply.type === "refused") {
      return { ok: false, error: { code: reply.code, message: reply.message } };
    }
    if (reply.type !== "done") return unexpected(reply.type);
    if (reply.seq === null) return { ok: true, value: null };
    return { ok: true, value: { board, seq: reply.seq, created: reply.created ?? [] } };
  }

  async preview(): Promise<TransactionAnswer<RunDifference>> {
    const board = this.#board;
    if (this.#over) return over();
    if (board === null) {
      await this.#dropReads(null);
      return { ok: true, value: NO_DIFFERENCE };
    }
    const reply = await this.#send(board, "preview", null);
    if (!("type" in reply)) return refusalOf(reply);
    if (reply.type === "refused") {
      return { ok: false, error: { code: reply.code, message: reply.message } };
    }
    if (reply.type !== "done" || reply.difference === undefined) return unexpected(reply.type);
    return { ok: true, value: { board, ...reply.difference } };
  }

  async drop(): Promise<void> {
    const board = this.#board;
    this.#over = true;
    this.#board = null;
    await this.#dropReads(board);
    if (board === null) return;
    // A drop the board cannot hear is still a drop: the actor forgets the run when the
    // connection closes or the run is idle past its time.
    const reply = await this.#send(board, "drop", null).catch((error: unknown) => {
      logFailure(error);
      return null;
    });
    if (reply !== null && "type" in reply && reply.type === "refused") {
      logFailure(new ConnectionError(reply.code, reply.message));
    }
  }
}

/**
 * The answer of a transaction that already ended.
 */
function over<Value>(): TransactionAnswer<Value> {
  return { ok: false, error: { code: "not_allowed", message: "this run has ended" } };
}

/**
 * A tool result's refusal as a transaction's answer.
 */
function refusalOf<Value>(result: ToolResult): TransactionAnswer<Value> {
  const answer = bindingAnswerOf(result);
  return answer.ok
    ? { ok: false, error: { code: "invalid", message: "the board did not answer" } }
    : { ok: false, error: { code: answer.error.code, message: answer.error.message } };
}

/**
 * The answer to a reply of a kind a transaction step never gets.
 */
function unexpected<Value>(type: string): TransactionAnswer<Value> {
  return { ok: false, error: { code: "invalid", message: `the board answered with ${type}` } };
}
