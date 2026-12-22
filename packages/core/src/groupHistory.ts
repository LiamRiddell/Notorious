/**
 * @module
 * Undo and redo of a command that wrote several documents, as one step (ADR-0404 §5, #1673). The
 * board's history holds the index half of each such command and names its group when an undo or a
 * redo of it is done (`done.group`); the core keeps, by group, which content documents the command
 * wrote and the edit tokens it wrote them through, and steps each content half the same way. A
 * content half's undo finds its entry by the group, under any later edits, so typing done since in
 * the same table stays.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Board as Board actor
 *   participant Content as Content actor
 *   Core->>Board: history undo
 *   Board-->>Core: done, group g
 *   Core->>Content: content.undo.group g (each half)
 *   Content-->>Core: kept
 * ```
 */
import type { ContentPool } from "./contentPool.ts";
import { logFailure } from "./failureLog.ts";

/**
 * The part of the content pool a grouped undo or redo steps through.
 */
export type GroupSteps = Pick<ContentPool, "undoGroup" | "redoGroup">;

/**
 * One content half of a remembered group: its document and the token it was written through.
 */
export interface RememberedHalf {
  readonly token: string;
  readonly document: string;
}

/**
 * What stepping a group's content halves answered: how many documents it stepped, or the first
 * refusal by its code and words, the other halves stepped all the same.
 */
export type GroupStepAnswer =
  | { readonly ok: true; readonly documents: number }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * The most groups one history remembers; the board's own history keeps at most 200 steps per
 * writer, so this outlasts every step a writer can still take.
 */
export const MAX_REMEMBERED_GROUPS = 2_000;

/**
 * The groups a core's writers committed, by id, and how to step their content halves.
 */
export class GroupHistory {
  readonly #groups = new Map<string, readonly RememberedHalf[]>();

  /**
   * Remembers the content halves of `group`, a command that has landed; the oldest group is
   * forgotten past `MAX_REMEMBERED_GROUPS`.
   */
  remember(group: string, halves: readonly RememberedHalf[]): void {
    this.#groups.delete(group);
    this.#groups.set(group, halves.map(({ token, document }) => ({ token, document })));
    for (const oldest of this.#groups.keys()) {
      if (this.#groups.size <= MAX_REMEMBERED_GROUPS) break;
      this.#groups.delete(oldest);
    }
  }

  /**
   * Whether `group` is remembered.
   */
  has(group: string): boolean {
    return this.#groups.has(group);
  }

  /**
   * How many groups are remembered.
   */
  get size(): number {
    return this.#groups.size;
  }

  /**
   * Steps the content halves of `group` as the board's `step` of its index half was just done.
   * A group this core does not remember (it started again since) is refused by name as `missing`;
   * a half refused (its token is gone) or whose worker failed answers the first such refusal,
   * logged when it failed, and every other half is still stepped.
   */
  async stepped(
    content: GroupSteps,
    step: "undo" | "redo",
    group: string,
  ): Promise<GroupStepAnswer> {
    const halves = this.#groups.get(group);
    if (halves === undefined) {
      const message = `this change's content could not be ${step === "undo" ? "undone" : "redone"}`;
      return { ok: false, code: "missing", message };
    }
    let refusal: GroupStepAnswer | null = null;
    for (const half of step === "undo" ? [...halves].reverse() : halves) {
      const failed = await stepHalf(content, step, half, group);
      refusal ??= failed;
    }
    return refusal ?? { ok: true, documents: halves.length };
  }
}

/**
 * Steps one content half, answering its refusal, or null when it was stepped. A worker that fails
 * is logged and answered as its error's code, so the other halves still go.
 */
async function stepHalf(
  content: GroupSteps,
  step: "undo" | "redo",
  half: RememberedHalf,
  group: string,
): Promise<GroupStepAnswer | null> {
  try {
    const answer = step === "undo"
      ? await content.undoGroup(half.token, half.document, group)
      : await content.redoGroup(half.token, half.document, group);
    if (answer.ok) return null;
    return { ok: false, code: answer.error.code, message: answer.error.message };
  } catch (error) {
    const typed = logFailure(error, "core");
    return { ok: false, code: typed.code, message: typed.message };
  }
}
