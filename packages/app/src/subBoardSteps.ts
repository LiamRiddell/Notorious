/**
 * @module
 * New sub board as one undo step (#1745, docs/product/blocks/board-link.md section 4). New sub
 * board makes a board in the vault and its card on the board shown; the board's history holds
 * only the card. This page remembers each card New sub board made and the board it made for it,
 * and once an undo or a redo of the board has arrived it steps the vault the same way:
 *
 * - **Undo** that takes the card off the board moves its new board to Recently deleted, while the
 *   board is still empty (a board the person has since filled is left where it is).
 * - **Redo** that puts the card back restores that board from Recently deleted, exactly that
 *   removal.
 *
 * Every step goes through the registered vault commands (`vault.entry.remove`,
 * `vault.entry.restore`), so the vault's own rules hold. What is remembered is this window's: a
 * card made before the window opened is undone as the card alone, as before. At most
 * `MAX_FRESH_CARDS` cards are remembered for each board, the oldest let go first.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Board
 *   participant Vault
 *   Page->>Vault: vault.board.create
 *   Page->>Board: board.block.add (the card)
 *   Page->>Board: history undo
 *   Board-->>Page: the card is gone
 *   Page->>Vault: vault.entry.remove (the empty board)
 * ```
 */
import type { TreeChange, TreeEntry } from "./types.ts";

/**
 * The most cards New sub board made that each board remembers.
 */
export const MAX_FRESH_CARDS = 50;

/**
 * A card New sub board made: the board it made for it, and the removal that board went to when an
 * undo took it to Recently deleted (null while it is in the vault).
 */
interface FreshCard {
  readonly document: string;
  removal: string | null;
}

/**
 * The cards each board's New sub board made, by board and then by card.
 */
const FRESH = new Map<string, Map<string, FreshCard>>();

/**
 * What stepping the vault needs from the board shown: its id, whether a block is on it, the
 * vault's tree and summaries, and running a vault command.
 */
export interface SubBoardStepHost {
  readonly board: string;
  has(block: string): boolean;
  entries(): readonly TreeEntry[];
  /**
   * How many blocks board `document` holds, or null when the page knows no summary of it.
   */
  blocksOn(document: string): number | null;
  vault(command: string, input: Record<string, unknown>): Promise<TreeChange | null>;
}

/**
 * Remembers that New sub board on `board` made `card` for the new board `document`.
 */
export function rememberSubBoard(board: string, card: string, document: string): void {
  const fresh = FRESH.get(board) ?? new Map<string, FreshCard>();
  FRESH.set(board, fresh);
  fresh.delete(card);
  fresh.set(card, { document, removal: null });
  for (const oldest of fresh.keys()) {
    if (fresh.size <= MAX_FRESH_CARDS) break;
    fresh.delete(oldest);
  }
}

/**
 * Forgets every card remembered, for a test or a vault closed.
 */
export function forgetSubBoards(): void {
  FRESH.clear();
}

/**
 * The vault's entry for board `document`, if it is in the tree.
 */
function boardEntry(host: SubBoardStepHost, document: string): TreeEntry | undefined {
  return host.entries().find((entry) => entry.kind === "board" && entry.documentId === document);
}

/**
 * Moves `fresh`'s board to Recently deleted when its card has gone and the board is still empty.
 */
async function undoOne(host: SubBoardStepHost, card: string, fresh: FreshCard): Promise<void> {
  if (host.has(card) || fresh.removal !== null) return;
  const entry = boardEntry(host, fresh.document);
  // A board someone filled since is the person's work: only an empty one goes.
  const blocks = host.blocksOn(fresh.document);
  if (entry === undefined || (blocks !== null && blocks > 0)) return;
  const change = await host.vault("vault.entry.remove", { entry: entry.id });
  fresh.removal = change?.removal ?? null;
}

/**
 * Restores `fresh`'s board from Recently deleted when its card is back.
 */
async function redoOne(host: SubBoardStepHost, card: string, fresh: FreshCard): Promise<void> {
  const removal = fresh.removal;
  if (!host.has(card) || removal === null) return;
  fresh.removal = null;
  await host.vault("vault.entry.restore", { removal });
}

/**
 * Steps the vault with an undo or a redo of the board that has arrived, for each card New sub
 * board made on it. An undo's answer names only the blocks still on the board, so every
 * remembered card is looked at: one gone with its board still in the vault takes it to Recently
 * deleted, one back with its board deleted restores it.
 */
export async function steppedSubBoards(
  host: SubBoardStepHost,
  step: "undo" | "redo",
): Promise<void> {
  const fresh = FRESH.get(host.board);
  if (fresh === undefined) return;
  for (const [card, kept] of [...fresh]) {
    if (step === "undo") await undoOne(host, card, kept);
    else await redoOne(host, card, kept);
  }
}
