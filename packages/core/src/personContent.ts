/**
 * @module
 * A person's plugin command on a pointed block's content (#1668, ADR-0406, ADR-0477): the page's
 * `board.table.cells.set` for a table that points at a dataset is not planned on the board but run
 * inside the dataset's own actor, as one of the plugin's `plans`, under the person's own writer.
 * The core reads the block's pointer from the board itself, never a document the page names,
 * refuses a plugin that is off and a block locked in place, opens the document for the board and
 * runs the plan. Each plan is remembered as a content step (`personHistory.ts`) so the person's
 * undo and redo take the board's steps and the content's in the order they were made; the keystrokes
 * of one edit session are one step.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Board as Board replica
 *   participant Actor as Dataset actor
 *   Page->>Core: run board.table.cells.set (group = edit session)
 *   Core->>Board: the block's pointer, its lock
 *   Core->>Actor: content.run cells.set (step = the session's tag)
 *   Actor-->>Core: kept
 *   Core-->>Page: done, the undo and redo depth with the content steps
 *   Page->>Core: history undo
 *   Core->>Actor: content.undo.group (the step's tag), or the board's undo
 * ```
 */
import { type Command, type EditCommand } from "@notorious/commands";
import type { CommandCall, RefusalCode, WriteResultView } from "@notorious/protocol";
import type { BoardSnapshot } from "./boardView.ts";
import type { ContentWriter } from "@notorious/collaboration-server";
import { ownField } from "@notorious/validation";
import { isNotoriousError } from "@notorious/validation/errors";
import type { CommandLookup } from "./contentCreate.ts";
import type { ContentPool } from "./contentPool.ts";
import type { ContentPointer, ContentViews } from "./contentViews.ts";
import { type ContentStep, PersonHistory, type StepDepth, type StepHalf } from "./personHistory.ts";

/**
 * The writer a person's content edits are made as: the person, whose own stack of content steps
 * each board keeps.
 */
export const PERSON_EDIT_WRITER: ContentWriter = Object.freeze({ id: "person", agent: false });

/**
 * What a block on a board is as the core reads it: where it points, and whether it is locked.
 */
export interface PointedBlockRead {
  readonly pointer: ContentPointer;
  readonly locked: boolean;
}

/**
 * The parts a person's content run is made over, each its own so tests can stand in for it.
 */
export interface PersonContentParts {
  readonly lookup: CommandLookup;
  /**
   * The block as the board holds it now, or null when it points at nothing or is not there.
   */
  readonly read: (board: string, block: string) => Promise<PointedBlockRead | null>;
  readonly views: Pick<ContentViews, "openFor">;
  readonly pool: () => Promise<
    Pick<ContentPool, "grant" | "run" | "undoGroup" | "redoGroup">
  >;
  /**
   * Whether the plugin `owner` is on.
   */
  readonly enabled: (owner: string) => boolean;
  /**
   * The owner of content of `type` (the plugin whose plans run on it), or null when no plugin
   * here registers it.
   */
  readonly ownerOf: (type: string) => string | null;
  /**
   * The depth of the board's own history for the person now.
   */
  readonly boardDepth: (board: string) => Promise<StepDepth>;
}

/**
 * One call of a run that a document's plan answers: the command, its plan and the block it names.
 */
interface RoutedCall {
  readonly command: EditCommand;
  readonly plan: string;
  readonly block: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/**
 * The refusal answer of a content run.
 */
function refusal(code: RefusalCode, message: string): WriteResultView {
  return { ok: false, code, message };
}

/**
 * Reads the call as the command that names a plan, or null when it names none.
 */
function routedOf(lookup: CommandLookup, call: CommandCall): RoutedCall | null | "unread" {
  const command: Command | undefined = lookup(call.command);
  if (command?.kind !== "edit" || command.contentPlan === undefined) return null;
  let read: unknown;
  try {
    read = command.input.read(call.input, "input");
  } catch (error) {
    // An input the schema does not read is the board's to refuse by name.
    if (isNotoriousError(error)) return "unread";
    throw error;
  }
  const route = command.contentPlan;
  if (typeof read !== "object" || read === null) return "unread";
  const block = ownField(read, route.block);
  if (typeof block !== "string") return "unread";
  // The plan reads what the command took besides the block it is run on.
  const input = Object.fromEntries(Object.entries(read).filter(([key]) => key !== route.block));
  return { command, plan: route.plan, block, input };
}

/**
 * The reason a plan's refusal reaches the person as: the code the board would give it.
 */
function codeOf(error: object): RefusalCode {
  const reason: unknown = Reflect.get(error, "reason");
  if (reason === "update_required") return "update_required";
  // A refused token has no reason of its own.
  return reason === "not_owner" || typeof reason !== "string" ? "not_allowed" : "invalid";
}

/**
 * The person's content runs and their history over one core's boards.
 */
export class PersonContent {
  readonly #parts: PersonContentParts;
  readonly #histories = new Map<string, PersonHistory>();
  readonly #tokens = new Map<string, string>();

  constructor(parts: PersonContentParts) {
    this.#parts = parts;
  }

  /**
   * The content steps of `board`, kept until it closes.
   */
  historyOf(board: string): PersonHistory {
    let history = this.#histories.get(board);
    if (history === undefined) {
      history = new PersonHistory();
      this.#histories.set(board, history);
    }
    return history;
  }

  /**
   * Lets go of what is kept for `board`, as it closes: its steps and its tokens.
   */
  forget(board: string): void {
    this.#histories.delete(board);
    for (const key of [...this.#tokens.keys()]) {
      if (key.startsWith(`${board} `)) this.#tokens.delete(key);
    }
  }

  /**
   * The undo and redo depth the person sees for `board`: the board's steps and the content's.
   */
  async depth(board: string): Promise<StepDepth> {
    return joined(await this.#parts.boardDepth(board), this.historyOf(board).depth);
  }

  /**
   * The whole board `snapshot` as the page starts from, its depth with the content steps in it.
   */
  snapshotOf(board: string, snapshot: BoardSnapshot): BoardSnapshot {
    return { ...snapshot, history: joined(snapshot.history, this.historyOf(board).depth) };
  }

  /**
   * `result` of a run on the board's own history: a change ends the redo of the content steps, as
   * it ends the board's, and the depth the content steps are in is added.
   */
  afterBoardRun(board: string, result: WriteResultView): WriteResultView {
    if (result.ok && result.seq !== null) this.historyOf(board).endRedo();
    return this.withDepth(board, result);
  }

  /**
   * `result` of a write to `board` with the undo and redo depth the content steps are in.
   */
  withDepth(board: string, result: WriteResultView): WriteResultView {
    if (result.history === undefined) return result;
    return { ...result, history: joined(result.history, this.historyOf(board).depth) };
  }

  /**
   * Runs `calls` in the documents their blocks point at when every call names a plan of a block
   * that points at content, as one step; null when none does, so the board plans them. A run that
   * mixes the two is refused by name, since one change cannot be written in two places at once.
   * `group` is the edit session the page names, which makes the keystrokes of one edit one step.
   */
  async run(
    board: string,
    calls: readonly CommandCall[],
    group: string | null,
  ): Promise<WriteResultView | null> {
    const routed: RoutedCall[] = [];
    let unrouted = 0;
    for (const call of calls) {
      const found = routedOf(this.#parts.lookup, call);
      if (found === null || found === "unread") unrouted += 1;
      else routed.push(found);
    }
    if (routed.length === 0) return null;
    const pointed: PointedBlockRead[] = [];
    for (const call of routed) {
      const block = await this.#parts.read(board, call.block);
      if (block === null) return null;
      pointed.push(block);
    }
    if (unrouted > 0) {
      return refusal("invalid", "a table's rows change on their own, apart from the board");
    }
    return await this.#runAll(board, routed, pointed, group);
  }

  async #runAll(
    board: string,
    routed: readonly RoutedCall[],
    pointed: readonly PointedBlockRead[],
    group: string | null,
  ): Promise<WriteResultView> {
    const history = this.historyOf(board);
    const at = (await this.#parts.boardDepth(board)).undo;
    const halves: StepHalf[] = [];
    let first: RoutedCall | undefined;
    for (const [index, call] of routed.entries()) {
      const block = pointed[index];
      if (block === undefined) continue;
      const refused = this.#guard(call, block);
      if (refused !== null) return refused;
      const tag = history.tagFor(group, at, block.pointer.document);
      const done = await this.#plan(board, call, block, tag);
      if (!done.ok) return done.refusal;
      first ??= call;
      if (done.edits > 0) halves.push({ document: block.pointer.document, token: done.token, tag });
    }
    if (first !== undefined && halves.length > 0) {
      history.record({ at, block: first.block, session: group, halves });
    }
    return { ok: true, seq: null, history: await this.depth(board) };
  }

  /**
   * Why a call may not run now: its plugin is off, or its block is locked in place.
   */
  #guard(call: RoutedCall, block: PointedBlockRead): WriteResultView | null {
    const owner = this.#parts.ownerOf(block.pointer.type);
    if (owner === null) {
      return refusal("missing", "this block shows no content you can change");
    }
    if (!this.#parts.enabled(owner)) {
      return refusal("not_allowed", `the ${owner} plugin is off, so its content cannot be changed`);
    }
    if (block.locked) return refusal("locked", `block ${call.block.slice(0, 64)} is locked`);
    return null;
  }

  /**
   * Runs one plan in its document, granting the person's token when it has none yet, and again
   * once when the worker that held the token restarted.
   */
  async #plan(
    board: string,
    call: RoutedCall,
    block: PointedBlockRead,
    tag: string,
  ): Promise<
    | { readonly ok: true; readonly edits: number; readonly token: string }
    | { readonly ok: false; readonly refusal: WriteResultView }
  > {
    const { document } = block.pointer;
    const owner = this.#parts.ownerOf(block.pointer.type);
    await this.#parts.views.openFor(board, block.pointer);
    const pool = await this.#parts.pool();
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.#tokenFor(pool, board, document, call.block, attempt > 0);
      const answer = await pool.run(token, document, owner, call.plan, call.input, tag);
      if (answer.ok) return { ok: true, edits: answer.edits, token };
      if (codeOf(answer.error) !== "not_allowed" || attempt > 0) {
        return { ok: false, refusal: refusal(codeOf(answer.error), answer.error.message) };
      }
    }
    return { ok: false, refusal: refusal("not_allowed", "this content cannot be changed now") };
  }

  /**
   * The person's token for `document` on `board`, granted once and kept until the board closes or
   * a run finds it refused.
   */
  async #tokenFor(
    pool: Pick<ContentPool, "grant">,
    board: string,
    document: string,
    block: string,
    fresh: boolean,
  ): Promise<string> {
    const key = `${board} ${document}`;
    const kept = fresh ? undefined : this.#tokens.get(key);
    if (kept !== undefined) return kept;
    const token = await pool.grant(document, board, PERSON_EDIT_WRITER, block);
    this.#tokens.set(key, token);
    return token;
  }

  /**
   * Undoes or redoes the next content step when it comes before the board's own, as the order the
   * steps were made in says. Null when the board's step is next, so the board takes it.
   */
  async step(board: string, step: "undo" | "redo"): Promise<WriteResultView | null> {
    const history = this.historyOf(board);
    const own = await this.#parts.boardDepth(board);
    const next = step === "undo"
      ? history.nextUndo(own.undo)
      : history.nextRedo(own.undo, own.redo);
    if (next === undefined) return null;
    const pool = await this.#parts.pool();
    const refused = await stepHalves(pool, next, step);
    if (refused !== null) {
      history.drop(next);
      return { ...refused, history: await this.depth(board) };
    }
    if (step === "undo") history.undone(next);
    else history.redone(next);
    return { ok: true, seq: null, history: await this.depth(board), touched: [next.block] };
  }
}

/**
 * The board's undo and redo depth with the content steps' added. The board's step labels (#1738)
 * are kept while no content step stands in a direction: a content step has no label, and the next
 * step may be it, so a label there would name the wrong step and is left out.
 */
function joined(board: StepDepth, content: StepDepth): StepDepth {
  const undoLabel = content.undo === 0 ? board.undoLabel : undefined;
  const redoLabel = content.redo === 0 ? board.redoLabel : undefined;
  return {
    undo: board.undo + content.undo,
    redo: board.redo + content.redo,
    ...(undoLabel === undefined ? {} : { undoLabel }),
    ...(redoLabel === undefined ? {} : { redoLabel }),
  };
}

/**
 * Steps each half of a content step, the last first when undoing; answers the first refusal, the
 * other halves stepped all the same, or null.
 */
async function stepHalves(
  pool: Pick<ContentPool, "undoGroup" | "redoGroup">,
  step: ContentStep,
  direction: "undo" | "redo",
): Promise<WriteResultView | null> {
  let refused: WriteResultView | null = null;
  const halves = direction === "undo" ? [...step.halves].reverse() : step.halves;
  for (const half of halves) {
    const answer = direction === "undo"
      ? await pool.undoGroup(half.token, half.document, half.tag)
      : await pool.redoGroup(half.token, half.document, half.tag);
    if (!answer.ok) {
      refused ??= refusal(
        codeOf(answer.error),
        direction === "undo"
          ? "this change could not be undone"
          : "this change could not be made again",
      );
    }
  }
  return refused;
}
