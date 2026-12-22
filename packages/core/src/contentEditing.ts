/**
 * @module
 * Editing a block's content (ADR-0436 §3, #1666): an edit token is granted only to a writer who
 * holds the block's editing lease on its board, so the board actor's own checks run first. The
 * writer's scope reaches the board through its connection, a block that is not there is refused
 * as `missing`, a lock stored on the board as `locked_block`, and another writer's editing lock,
 * hold or frame as `locked`, each in the board's own words (ADR-0187). The lease is taken through
 * the same `board.block.edit.begin` a block's text editor takes, so a writer editing a block's
 * content holds it against every other writer. Ending the edit revokes its tokens, then ends the
 * lease.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Writer
 *   participant Board as Board actor
 *   participant Pool as Content pool
 *   Writer->>Board: edit begin (block)
 *   Board-->>Writer: done, or refused by name
 *   Writer->>Pool: grant (document, board, writer, block)
 *   Pool-->>Writer: token
 *   Writer->>Pool: edit end: revoke the block's tokens
 *   Writer->>Board: edit end (block)
 * ```
 */
import type { CollaborationClient, ContentWriter } from "@notorious/collaboration-server";
import type { ContentPool } from "./contentPool.ts";

/**
 * The part of a writer's connection to the board that takes and ends a block's editing lease.
 */
export type EditingLease = Pick<CollaborationClient, "edit">;

/**
 * Which block's content a writer edits: the content document, the board that shows it, and the
 * block on that board whose content it is.
 */
export interface ContentEditing {
  readonly document: string;
  readonly board: string;
  readonly block: string;
  readonly writer: ContentWriter;
}

/**
 * What beginning to edit a block's content answered: its token, or the board's refusal by its
 * code and words.
 */
export type EditingAnswer =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * The document a block of a board points at now, or null (`pointedContent`, read from the board).
 */
export type PointedDocument = (board: string, block: string) => Promise<string | null>;

/**
 * Takes the block's editing lease through `lease`, then grants a token for editing its content.
 * A block whose own pointer does not name `editing.document` is refused as `not_allowed` before
 * the lease is asked for, so a token is never granted for a document the block does not show
 * (#1666). A lease the board refuses grants nothing. A token refused after the lease was taken
 * ends the lease again, so a refusal never leaves the block held.
 */
export async function beginContentEditing(
  pool: ContentPool,
  lease: EditingLease,
  editing: ContentEditing,
  pointed: PointedDocument,
): Promise<EditingAnswer> {
  if ((await pointed(editing.board, editing.block)) !== editing.document) {
    return { ok: false, code: "not_allowed", message: "this block does not show that content" };
  }
  const begun = await lease.edit(editing.board, editing.block, "begin");
  if (begun.type === "refused") return { ok: false, code: begun.code, message: begun.message };
  try {
    const token = await pool.grant(editing.document, editing.board, editing.writer, editing.block);
    return { ok: true, token };
  } catch (error) {
    await lease.edit(editing.board, editing.block, "end");
    throw error;
  }
}

/**
 * Ends editing a block's content: its tokens are revoked first, so nothing writes the content once
 * the board lets the block go, then the lease ends.
 */
export async function endContentEditing(
  pool: ContentPool,
  lease: EditingLease,
  editing: Omit<ContentEditing, "writer">,
): Promise<void> {
  await pool.revokeEditing(editing.document, editing.board, editing.block);
  await lease.edit(editing.board, editing.block, "end");
}
