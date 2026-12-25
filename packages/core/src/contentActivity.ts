/**
 * @module
 * An agent's edit to a content document in the activity of every board that shows it (#1677,
 * ADR-0437 §8, ADR-0438): a dataset shown by a table on three boards changes for all three, so each
 * board's activity says who changed it, not only the board the agent named. The boards come from
 * the search worker's derived pointer table (`placesOf`), which is a candidate list and never
 * trusted: each board it names must be one of the vault's own, and its own index must still point
 * the named block at the asset (`pointsAt`), so a forged entry in the table writes nothing on an
 * unrelated board. At most `MAX_SHOWING_BOARDS` boards are checked, so a document shown everywhere
 * costs a bounded look. The board the agent named is always listed, with the block it named,
 * which the gateway has just read as the agent.
 *
 * ```mermaid
 * flowchart TD
 *   WRITE["the agent's plan was kept"] --> TABLE["derived pointer table: blocks that point at the asset"]
 *   TABLE --> VAULT{"a board of this vault?"}
 *   VAULT -->|"no"| DROP["left out"]
 *   VAULT -->|"yes"| INDEX{"its index still points the block at it?"}
 *   INDEX -->|"no"| DROP
 *   INDEX -->|"yes"| ENTRY["an activity entry on that board, by the agent"]
 * ```
 */
import type { ActivityChange } from "@notorious/protocol";

/**
 * The most boards one write is recorded on; a document shown on more is recorded on the first.
 */
export const MAX_SHOWING_BOARDS = 16;

/**
 * The most blocks one entry names, as a board's own activity does.
 */
const MAX_BLOCKS_NAMED = 100;

/**
 * What is read from the core to record a write.
 */
export interface ContentActivityParts {
  /**
   * The id of the vault `board` is in, and the ids of its boards, or null when no open vault
   * holds it.
   */
  vaultOf(board: string): { readonly id: string; readonly boards: ReadonlySet<string> } | null;
  /**
   * The blocks the derived pointer table says point at `asset`, on `boards` only.
   */
  places(
    asset: string,
    boards: ReadonlySet<string>,
  ): Promise<readonly { readonly board: string; readonly block: string }[]>;
  /**
   * Whether `board`'s own index points `block` at `asset` now.
   */
  pointsAt(board: string, block: string, asset: string): Promise<boolean>;
  /**
   * Keeps the entries in the vault's activity stream and tells the page.
   */
  record(vault: string, changes: readonly ActivityChange[]): void;
  /**
   * The time of an entry in milliseconds, the clock when left out.
   */
  now?(): number;
}

/**
 * What an agent's kept write is told as.
 */
export interface ContentWrite {
  /**
   * The board and block the agent named, read as the agent.
   */
  readonly board: string;
  readonly block: string;
  readonly asset: string;
  /**
   * The agent's name as the person sees it.
   */
  readonly by: string;
  readonly plan: string;
  readonly edits: number;
}

/**
 * The note an entry carries: what ran and how many edits it made.
 */
function noteOf(write: ContentWrite): string {
  const plural = write.edits === 1 ? "edit" : "edits";
  return `Changed shared content (${write.plan}, ${write.edits} ${plural})`;
}

/**
 * The boards that show `write.asset` and the blocks that show it, verified: the named block first,
 * then the table's candidates in the vault, each checked against its board's own index.
 */
async function showing(
  parts: ContentActivityParts,
  write: ContentWrite,
  boards: ReadonlySet<string>,
): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>([[write.board, [write.block]]]);
  const candidates = await parts.places(write.asset, boards);
  for (const place of candidates) {
    if (!boards.has(place.board)) continue;
    const kept = found.get(place.board);
    if (kept?.includes(place.block) === true) continue;
    // The named board's own blocks are checked too, so only a block that still points is named.
    if (kept === undefined && found.size >= MAX_SHOWING_BOARDS) continue;
    if (!await parts.pointsAt(place.board, place.block, write.asset)) continue;
    if (kept === undefined) found.set(place.board, [place.block]);
    else if (kept.length < MAX_BLOCKS_NAMED) kept.push(place.block);
  }
  return found;
}

/**
 * Records `write` in the activity of every board that shows its document; answers how many
 * boards it was recorded on. Nothing is recorded for a board no open vault holds, a write that
 * made no edit, or a board the derived table names that does not point at the document.
 */
export async function recordContentWrite(
  parts: ContentActivityParts,
  write: ContentWrite,
): Promise<number> {
  if (write.edits < 1) return 0;
  const vault = parts.vaultOf(write.board);
  if (vault === null) return 0;
  const at = parts.now?.() ?? Date.now();
  const note = noteOf(write);
  const changes: ActivityChange[] = [];
  for (const [board, blocks] of await showing(parts, write, vault.boards)) {
    changes.push({
      board,
      seq: 0,
      at,
      author: { kind: "agent", name: write.by },
      thread: null,
      note,
      blocks,
      blockCount: blocks.length,
      // The document was written, and the blocks that show it were there before and still are.
      counts: {
        blocks: { added: 0, changed: blocks.length, removed: 0 },
        connectors: { added: 0, changed: 0, removed: 0 },
      },
    });
  }
  if (changes.length > 0) parts.record(vault.id, changes);
  return changes.length;
}
