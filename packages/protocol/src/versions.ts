/**
 * @module
 * The format version numbers, held in one place (#1149, ADR-0303). The board schema, the
 * fragment version, the collaboration protocol version, the archive format and the vault format
 * are separate things that change for separate reasons, but a change to a stored shape touches
 * several of them at once, and numbers written by hand in five files drift. Each of those
 * packages derives its constant from `FORMAT_VERSIONS` and writes no number of its own.
 *
 * `deno task migration:new` is the one tool that edits this object, so a bump is made the same
 * way every time; `deno task migration:check` fails when a constant is written by hand again.
 * Keep each value on its own line as `name: number,`: the tool finds it by that shape.
 */

/**
 * The version of each format this build writes and reads, as plain numbers. Vault format 3 started
 * every document schema, the fragment and the archive again at 1 (ADR-0404 §1), with no step from
 * any number an earlier build wrote. They are plain numbers: a constant derived from one is a
 * `number`, so a test can hand it any other.
 */
export interface FormatVersions {
  /**
   * A board's own shape, `meta.schema` in its Loro document. Raised by a migration step in
   * `@notorious/model` and by nothing else.
   */
  readonly boardSchema: number;
  /**
   * The vault tree's own shape, `meta.schema` in the tree document (a tree with none is
   * schema 1). Raised by a tree step in `@notorious/model`.
   */
  readonly treeSchema: number;
  /**
   * The thread index's own shape, `meta.schema` in the index document.
   */
  readonly threadIndexSchema: number;
  /**
   * A thread's messages document shape, `meta.schema` in each thread document.
   */
  readonly threadMessagesSchema: number;
  /**
   * The clipboard and agent interchange format `notorious.fragment`.
   */
  readonly fragment: number;
  /**
   * The collaboration protocol; a client must match it exactly.
   */
  readonly protocol: number;
  /**
   * The newest format a piece of the history archive is written in. A piece is written in the lowest
   * format that holds it (ADR-0175).
   */
  readonly archive: number;
  /**
   * The vault folder's own format (`notorious.json`). Format 3 is the fresh format of ADR-0404:
   * every vault, plain or encrypted, is written in it, an encrypted vault's manifest carries a MAC,
   * and a vault of format 1 or 2 is refused as `older_format` before anything is written. A vault
   * of a newer format opens read-only and asks for an update (ADR-0408).
   */
  readonly vault: number;
}

/**
 * The version of each format this build writes and reads.
 */
export const FORMAT_VERSIONS: FormatVersions = Object.freeze({
  boardSchema: 7,
  treeSchema: 4,
  threadIndexSchema: 1,
  threadMessagesSchema: 1,
  fragment: 6,
  protocol: 67,
  archive: 2,
  vault: 3,
});

/**
 * The name of one format in `FORMAT_VERSIONS`.
 */
export type FormatName = keyof FormatVersions;
