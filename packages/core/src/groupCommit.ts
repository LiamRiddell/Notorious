/**
 * @module
 * The group commit (ADR-0404 §5, #1673, #1666): a command that writes a block's content and the
 * board's index commits the content first and the index second under one `group`. Each content
 * half names the board versions it was made against, the index half names each content document's
 * version after its half (`deps`), and the index half waits until every content half is in a chunk
 * on disk, so a group's content chunks are always saved before its index chunk. A crash between
 * the two leaves the content saved and the index unsaved, never the other way round.
 *
 * When the index half never lands (refused, or its board worker failed), the content halves are
 * undone by their group at once, so the command is all or nothing: the content is put back
 * whether or not the person presses undo, and nothing points at a half-made change.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Content as Content actor
 *   participant Board as Board actor
 *   Core->>Content: edit (group, deps: board)
 *   Content-->>Core: kept, frontiers
 *   Core->>Content: save now
 *   Content-->>Core: in a chunk on disk
 *   Core->>Board: run (group, deps: content frontiers)
 *   Board-->>Core: done, or refused or failed
 *   Core->>Content: on failure: undo the group
 * ```
 */
import { randomHex } from "@notorious/common";
import { type GroupDep, type GroupLink, MAX_GROUP_DEPS } from "@notorious/protocol/documentGroup";
import { ArgumentError } from "@notorious/validation/errors";
import type { ContentPool } from "./contentPool.ts";
import { logFailure } from "./failureLog.ts";

/**
 * The part of the content pool a group commit writes through.
 */
export type GroupContent = Pick<ContentPool, "edit" | "undoGroup" | "save">;

/**
 * One content half of a group: the edits a plugin planned for one content document, written
 * through the writer's edit token for it.
 */
export interface ContentHalf {
  readonly token: string;
  readonly document: string;
  readonly planner: string | null;
  readonly edits: unknown;
}

/**
 * What the index half answered: the board change's number, or the board's refusal.
 */
export type IndexAnswer =
  | { readonly ok: true; readonly seq: number | null }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * Runs the index half with the link it must carry (`run(..., grants, link)` on the board).
 */
export type IndexHalf = (link: GroupLink) => Promise<IndexAnswer>;

/**
 * What a group commit answered: done, with its group and the change number, or refused at the
 * stage that refused it, every content half already undone.
 */
export type GroupAnswer =
  | { readonly ok: true; readonly group: string; readonly seq: number | null }
  | {
    readonly ok: false;
    readonly stage: "content" | "save" | "index";
    readonly code: string;
    readonly message: string;
  };

/**
 * How many random bytes a group id holds: 128 bits.
 */
const GROUP_BYTES = 16;

/**
 * Commits `halves` first, then the index half, as one group. `board` is the board's version the
 * halves were planned against, named in each content half's deps. A content half that is refused,
 * or that is not in a chunk on disk once saved, refuses the group before the index is written; an
 * index half that is refused or throws undoes every content half by its group. A throw is passed
 * on after the undo.
 */
export async function commitGroup(
  content: GroupContent,
  halves: readonly ContentHalf[],
  index: IndexHalf,
  board: GroupDep | null = null,
): Promise<GroupAnswer> {
  if (halves.length === 0 || halves.length > MAX_GROUP_DEPS) {
    throw new ArgumentError({
      message: `a group writes 1 to ${MAX_GROUP_DEPS} content documents`,
      context: { argument: "halves", count: halves.length },
    });
  }
  const group = randomHex(GROUP_BYTES);
  const link: GroupLink = { group, deps: board === null ? [] : [board] };
  const written: ContentHalf[] = [];
  const deps: GroupDep[] = [];
  for (const half of halves) {
    const answer = await content.edit(half.token, half.document, half.planner, half.edits, link);
    if (!answer.ok) {
      await rollBack(content, written, group);
      const { code, message } = answer.error;
      return { ok: false, stage: "content", code, message };
    }
    written.push(half);
    deps.push({ document: half.document, version: [...(answer.frontiers ?? [])] });
  }
  return await indexAfterContent(content, written, index, { group, deps });
}

/**
 * Waits until every content half is in a chunk on disk, then runs the index half; undoes the
 * content halves when either fails.
 */
async function indexAfterContent(
  content: GroupContent,
  written: readonly ContentHalf[],
  index: IndexHalf,
  link: GroupLink,
): Promise<GroupAnswer> {
  for (const half of written) {
    if (await content.save(half.document)) continue;
    await rollBack(content, written, link.group);
    const message = "this content could not be saved, so the board was left as it was";
    return { ok: false, stage: "save", code: "unsaved", message };
  }
  let answer: IndexAnswer;
  try {
    answer = await index(link);
  } catch (error) {
    // The board worker failed between the two commits: the content goes back, then the failure
    // goes on to the caller's own handling.
    await rollBack(content, written, link.group);
    throw error;
  }
  if (answer.ok) return { ok: true, group: link.group, seq: answer.seq };
  await rollBack(content, written, link.group);
  return { ok: false, stage: "index", code: answer.code, message: answer.message };
}

/**
 * Undoes each written content half of `group`, the last first. A half whose undo fails (its
 * worker is restarting) is logged and the rest still go back: the content it holds is saved and
 * named by the group, and the index never pointed at it.
 */
async function rollBack(
  content: GroupContent,
  written: readonly ContentHalf[],
  group: string,
): Promise<void> {
  for (const half of [...written].reverse()) {
    try {
      const answer = await content.undoGroup(half.token, half.document, group);
      if (!answer.ok) logFailure(answer.error, "core");
    } catch (error) {
      logFailure(error, "core");
    }
  }
}
