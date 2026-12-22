/**
 * @module
 * Who may point a block at which asset (ADR-0404 §2, the reviews' A3 and S2, #1663). A pointer is
 * not a capability: the server checks every write of one, whatever sent it (a command, a batch, an
 * undo, a restore or a paste, which are all adds and points by the time they reach the board).
 *
 * A writer may point a block at an asset only when
 *
 * - the core vouched for it in this run (`grants`): an asset the core created in the same run, or
 *   one it checked this writer can read, with its type; or
 * - a block of the same kind on this board already points at it, so the writer reaches it here
 *   and its type is one the kind took before; or
 * - the writer is a person and the edit is an undo or a redo of their own history, which puts
 *   back what the board held;
 *
 * and only when the asset's type is one the block's kind accepts. Anything else is `not_allowed`,
 * in words that are the same whether or not the asset exists, so a refusal never says.
 *
 * ```mermaid
 * flowchart TD
 *   WRITE["a write of a pointer"] --> GRANT{"vouched for in this run?"}
 *   GRANT -->|"yes"| TYPE{"type accepted by the kind?"}
 *   GRANT -->|"no"| HERE{"same kind already points at it here?"}
 *   HERE -->|"yes"| ALLOWED["allowed"]
 *   HERE -->|"no"| UNDO{"a person's own undo or redo?"}
 *   UNDO -->|"yes"| ALLOWED
 *   UNDO -->|"no"| REFUSED["not_allowed"]
 *   TYPE -->|"yes"| ALLOWED
 *   TYPE -->|"no"| REFUSED
 * ```
 */
import { pointersOfBlock } from "@notorious/model";
import type { PointerGrant } from "@notorious/protocol/contentPointer";

/**
 * A content type list entry that accepts every type: a row's file may be any file the vault keeps.
 */
export const ANY_TYPE = "*";

/**
 * Who writes the pointer, as the gate reads them.
 */
export interface PointerWriter {
  readonly kind: "person" | "agent";
  /**
   * Whether the write is an undo or a redo.
   */
  readonly restoring?: boolean;
  /**
   * The assets the core vouched for in this run, each with its type.
   */
  readonly grants?: readonly PointerGrant[];
}

/**
 * Everything the gate decides one write of a pointer from.
 */
export interface PointerWrite {
  /**
   * The kind of the block that would point.
   */
  readonly kind: string;
  /**
   * The content types that kind accepts.
   */
  readonly accepted: readonly string[];
  readonly asset: string;
  readonly writer: PointerWriter;
  /**
   * The kinds of the blocks on this board that point at an asset now, asked only when no grant
   * answers, since reading every block costs.
   */
  readonly pointedBy: (asset: string) => ReadonlySet<string>;
}

/**
 * What the gate decides: allowed, or refused with the code and words the writer is told.
 */
export type PointerVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: "not_allowed"; readonly message: string };

/**
 * The words every refused pointer gets, whatever the reason, so none says whether the asset is
 * there.
 */
export const POINTER_REFUSAL =
  "this block can't point at that: it is not something this writer can show here";

const ALLOWED: PointerVerdict = Object.freeze({ allowed: true });

const REFUSED: PointerVerdict = Object.freeze({
  allowed: false,
  code: "not_allowed",
  message: POINTER_REFUSAL,
});

/**
 * Whether `write` may happen. Pure: the caller reads the board and the run.
 */
export function pointerVerdict(write: PointerWrite): PointerVerdict {
  if (write.accepted.length === 0) return REFUSED;
  const grant = (write.writer.grants ?? []).find((granted) => granted.asset === write.asset);
  if (grant !== undefined) {
    return write.accepted.includes(ANY_TYPE) || write.accepted.includes(grant.type)
      ? ALLOWED
      : REFUSED;
  }
  if (write.pointedBy(write.asset).has(write.kind)) return ALLOWED;
  if (write.writer.kind === "person" && write.writer.restoring === true) return ALLOWED;
  return REFUSED;
}

/**
 * A block as the gate reads it: its kind and the fields a pointer can sit in.
 */
export interface PointingBlock {
  readonly kind: string;
  readonly content?: unknown;
  readonly image?: unknown;
  readonly table?: unknown;
}

/**
 * The kinds of the blocks that point at each asset, from a board's blocks as read: each block's
 * content, picture and row files (`pointersOfBlock`, which drops a name's extension), for the
 * gate's "already points at it here".
 */
export function pointersByAsset(blocks: Iterable<PointingBlock>): Map<string, Set<string>> {
  const byAsset = new Map<string, Set<string>>();
  for (const block of blocks) {
    for (const asset of pointersOfBlock(block)) {
      const kinds = byAsset.get(asset) ?? new Set<string>();
      kinds.add(block.kind);
      byAsset.set(asset, kinds);
    }
  }
  return byAsset;
}
