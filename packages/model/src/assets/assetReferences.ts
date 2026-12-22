/**
 * @module
 * Which blocks point at which assets (ADR-0404 §3, ADR-0435): derived on each device from the
 * board indexes, never stored in the registry or synced. Stored `ref` keys were proven to
 * disagree with the pointers after concurrent edits, so the pointers themselves are the truth and
 * this table is their index, rebuilt from each board's blocks at each board's version.
 *
 * The search worker, which reads every board's index already, keeps the table beside its
 * segments, so it answers right after launch without opening a board. Every reader that acts on
 * a reference (a restore, the storage view's unreferenced finder, an agent's reach) uses the
 * table to find candidates and checks the index before it acts.
 *
 * ```mermaid
 * flowchart LR
 *   INDEX["Board index<br/>at a version"] -->|"pointersOfBlock"| TABLE["asset to board to blocks"]
 *   TABLE --> READ["blocksOf, boardsOf, reachable"]
 * ```
 */
import { ASSET_ID_PATTERN } from "./assetRegistry.ts";

/**
 * The most assets one block may point at that the table keeps: a row of a table holds at most
 * 20 files, and nothing else holds more than one.
 */
export const MAX_BLOCK_POINTERS = 64;

/**
 * A block that points at an asset, by its board.
 */
export interface AssetPlace {
  readonly board: string;
  readonly block: string;
}

/**
 * One block's pointers as a board reads them.
 */
export interface BlockPointers {
  readonly block: string;
  readonly assets: readonly string[];
}

/**
 * An own field of a plain value, or undefined.
 */
function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined;
}

/**
 * Orders two ids by their code units.
 */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The asset id a pointer value `{ asset }` names, or null. A content pointer names the bare id;
 * a picture or a row's file names it as `<id>.<extension>` (ADR-0486), the extension a hint that
 * is dropped here, so the table is keyed by the registry's ids only.
 */
function pointerOf(value: unknown): string | null {
  const asset = field(value, "asset");
  if (typeof asset !== "string") return null;
  const id = asset.length > 27 && asset[26] === "." ? asset.slice(0, 26) : asset;
  return ASSET_ID_PATTERN.test(id) ? id : null;
}

/**
 * Every asset a block points at, in the order it names them, each once: a heavy kind's
 * `content`, a picture's `image`, and each file of a table's rows. A value that names no asset id
 * (a blob name an older board kept, a forged string) is left out. At most `MAX_BLOCK_POINTERS`.
 */
export function pointersOfBlock(block: unknown): string[] {
  const found = new Set<string>();
  for (const key of ["content", "image", "picture"]) {
    const asset = pointerOf(field(block, key));
    if (asset !== null) found.add(asset);
  }
  const rows = field(field(block, "table"), "rows");
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const files = field(row, "files");
      if (!Array.isArray(files)) continue;
      for (const file of files) {
        const asset = pointerOf(file);
        if (asset !== null) found.add(asset);
        if (found.size >= MAX_BLOCK_POINTERS) return [...found];
      }
    }
  }
  return [...found].slice(0, MAX_BLOCK_POINTERS);
}

/**
 * The device-local table of pointers, by asset and by board.
 */
export class AssetReferences {
  /**
   * Asset to board to the blocks there that point at it.
   */
  readonly #byAsset = new Map<string, Map<string, Set<string>>>();
  /**
   * Board to block to the assets it points at, so a board's blocks are replaced cleanly.
   */
  readonly #byBoard = new Map<string, Map<string, readonly string[]>>();

  /**
   * Replaces everything the table holds for `board` with `blocks`.
   */
  setBoard(board: string, blocks: Iterable<BlockPointers>): void {
    this.forgetBoard(board);
    for (const block of blocks) this.setBlock(board, block);
  }

  /**
   * Replaces what the table holds for one block of `board`; a block with no pointers is dropped.
   */
  setBlock(board: string, block: BlockPointers): void {
    this.forgetBlock(board, block.block);
    const assets = block.assets.filter((asset) => ASSET_ID_PATTERN.test(asset))
      .slice(0, MAX_BLOCK_POINTERS);
    if (assets.length === 0) return;
    const blocks = this.#byBoard.get(board) ?? new Map<string, readonly string[]>();
    this.#byBoard.set(board, blocks);
    blocks.set(block.block, assets);
    for (const asset of assets) {
      const boards = this.#byAsset.get(asset) ?? new Map<string, Set<string>>();
      this.#byAsset.set(asset, boards);
      const places = boards.get(board) ?? new Set<string>();
      boards.set(board, places);
      places.add(block.block);
    }
  }

  /**
   * Drops one block of `board` from the table.
   */
  forgetBlock(board: string, block: string): void {
    const blocks = this.#byBoard.get(board);
    const assets = blocks?.get(block);
    if (blocks === undefined || assets === undefined) return;
    blocks.delete(block);
    if (blocks.size === 0) this.#byBoard.delete(board);
    for (const asset of assets) {
      const boards = this.#byAsset.get(asset);
      const places = boards?.get(board);
      places?.delete(block);
      if (places?.size === 0) boards?.delete(board);
      if (boards?.size === 0) this.#byAsset.delete(asset);
    }
  }

  /**
   * Drops every block of `board` from the table (a board removed, or read again whole).
   */
  forgetBoard(board: string): void {
    for (const block of [...(this.#byBoard.get(board)?.keys() ?? [])]) {
      this.forgetBlock(board, block);
    }
  }

  /**
   * The blocks that point at `asset`, by board and block id in order.
   */
  blocksOf(asset: string): AssetPlace[] {
    const places: AssetPlace[] = [];
    for (const [board, blocks] of this.#byAsset.get(asset) ?? []) {
      for (const block of blocks) places.push({ board, block });
    }
    return places.sort((left, right) =>
      compareText(left.board, right.board) || compareText(left.block, right.block)
    );
  }

  /**
   * The assets one block of `board` points at, as last set.
   */
  assetsOfBlock(board: string, block: string): readonly string[] {
    return this.#byBoard.get(board)?.get(block) ?? [];
  }

  /**
   * Every asset a block on `board` points at.
   */
  assetsOfBoard(board: string): Set<string> {
    const assets = new Set<string>();
    for (const held of this.#byBoard.get(board)?.values() ?? []) {
      for (const asset of held) assets.add(asset);
    }
    return assets;
  }

  /**
   * The boards holding a block that points at `asset`.
   */
  boardsOf(asset: string): string[] {
    return [...(this.#byAsset.get(asset)?.keys() ?? [])].sort();
  }

  /**
   * True when a block on one of `boards` (every board, with "all") points at `asset`: whether an
   * agent scoped to those boards can reach it. A candidate only; the caller checks the index.
   */
  reachable(asset: string, boards: "all" | ReadonlySet<string>): boolean {
    const held = this.#byAsset.get(asset);
    if (held === undefined) return false;
    if (boards === "all") return held.size > 0;
    for (const board of held.keys()) if (boards.has(board)) return true;
    return false;
  }

  /**
   * True when no block on any board points at `asset`, as far as this device has read.
   */
  unreferenced(asset: string): boolean {
    return !this.#byAsset.has(asset);
  }
}
