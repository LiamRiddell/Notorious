/**
 * @module
 *
 * Block details (#227, ADR-0226): what `board.block.info` answers about blocks, shared by the Info
 * submenu and the agents' `board_block_info` tool, so a person and an agent read the same facts.
 * The stamps are the server's: the writer and the time of the change that made a block and of the
 * one that last changed it. A block written before stamps has none and says so with null, never
 * with a guessed name.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["Block ids"] --> READ["Board read"]
 *   READ --> ROWS["One row per block: kind, place, parent, order, lock, created, edited"]
 *   ROWS --> COUNTS["Count of blocks per kind, in the order met"]
 * ```
 */
import type { BlocksMessage } from "@notorious/protocol";
import type { RequestAnswer } from "./registry.ts";

/**
 * The most blocks one details read names, as many as a selection holds.
 */
export const MAX_DETAIL_BLOCKS = 1000;

/**
 * A stamp as the answer states it.
 */
interface DetailStamp {
  readonly kind: string;
  readonly name: string;
  readonly at: number;
}

/**
 * One block of the answer.
 */
interface DetailRow {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent: string | null;
  readonly order: string;
  readonly locked: boolean;
  readonly created: DetailStamp | null;
  readonly edited: DetailStamp | null;
}

/**
 * How many of the blocks read are of one kind.
 */
interface DetailCount {
  readonly kind: string;
  readonly count: number;
}

/**
 * The blocks counted by kind, in the order each kind is first met. A list rather than a map, so
 * a kind named like an inherited property is only ever a value.
 */
export function countByKind(kinds: readonly string[]): DetailCount[] {
  const counts: { kind: string; count: number }[] = [];
  for (const kind of kinds) {
    const found = counts.find((each) => each.kind === kind);
    if (found === undefined) counts.push({ kind, count: 1 });
    else found.count += 1;
  }
  return counts;
}

/**
 * The answer to `board.block.info`: a row for each block named, in the order named, and the count
 * of each kind. Refused with `missing` for the first block the board does not hold.
 */
export function detailsAnswer(ids: readonly string[], reply: BlocksMessage): RequestAnswer {
  const rows: DetailRow[] = [];
  for (const id of ids) {
    const block = reply.blocks.find((each) => each.id === id);
    if (block === undefined) return { ok: false, code: "missing", message: `no block ${id}` };
    rows.push({
      id,
      kind: block.kind,
      x: block.x,
      y: block.y,
      w: block.w,
      h: block.h,
      parent: block.parent,
      order: block.z,
      locked: block.locked,
      created: block.created ?? null,
      edited: block.edited ?? null,
    });
  }
  return { ok: true, value: { blocks: rows, kinds: countByKind(rows.map((row) => row.kind)) } };
}
