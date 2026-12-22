/**
 * @module
 * What a board link reads of the vault (ADR-0072): a card stores only the linked board's
 * document id, its `target`, and its name, its project and whether it still exists are read
 * from the vault tree whenever the card is read or exported, so they are never stale. This file
 * holds the shapes those answers take and the rule that turns a target into one, without the
 * CRDT, so the page, the commands and the exports read links the same way.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["Card: target"] --> RESOLVE["resolveLink"]
 *   TREE["Vault tree and Recently deleted: VaultBoards"] --> RESOLVE
 *   RESOLVE --> READ["targetState: ok, deleted, missing, self or hidden<br/>targetName, targetProject"]
 *   SCOPE["Reader's scope: scopedVaultBoards"] --> RESOLVE
 * ```
 */
import { BOARD_ID_PATTERN } from "@notorious/protocol";

/**
 * Where a board link's target stands: a board of the vault (`ok`), one in Recently deleted
 * (`deleted`), one the vault does not hold, such as a card pasted from another vault
 * (`missing`), the board the card is on (`self`), or a board outside the reader's scope (`hidden`,
 * ADR-0072 addendum): an agent limited to some boards learns neither the name nor the project of a
 * board it may not use, nor whether the vault holds it.
 */
export const LINK_STATES = Object.freeze(
  ["ok", "deleted", "missing", "self", "hidden"] as const,
);

/**
 * Where a board link's target stands.
 */
export type LinkState = (typeof LINK_STATES)[number];

/**
 * One board as the vault knows it: its name, the project it sits in (null at the top of the
 * vault), and whether it is in Recently deleted rather than the tree.
 */
export interface VaultBoard {
  readonly name: string;
  readonly project: string | null;
  readonly deleted: boolean;
}

/**
 * The boards a vault knows, by document id: those in its tree and those in Recently deleted.
 * A lookup by any text, a prototype word included, answers a board only when the vault holds
 * one under exactly that id.
 */
export interface VaultBoards {
  board(id: string): VaultBoard | undefined;
  /**
   * Whether the reader may not see board `id`: a link to it reads `hidden`, whether or not the
   * vault holds it. A reader without a scope leaves this out and sees every board.
   */
  hides?(id: string): boolean;
}

/**
 * A vault that knows no boards: every link reads `missing`.
 */
export const NO_VAULT_BOARDS: VaultBoards = Object.freeze({ board: () => undefined });

/**
 * The boards of a vault from a list, kept in a `Map` so an id such as `__proto__` is an ordinary
 * key. A board listed twice keeps its first entry, and one in the tree wins over one deleted.
 */
export function vaultBoardsOf(
  boards: Iterable<{ readonly id: string } & VaultBoard>,
): VaultBoards {
  const byId = new Map<string, VaultBoard>();
  for (const board of boards) {
    const known = byId.get(board.id);
    if (known !== undefined && (known.deleted === false || board.deleted)) continue;
    byId.set(board.id, { name: board.name, project: board.project, deleted: board.deleted });
  }
  return { board: (id) => (typeof id === "string" ? byId.get(id) : undefined) };
}

/**
 * The boards a reader limited to some of them sees: those `mayUse` allows, as `boards` knows them,
 * and no others. A board outside the scope answers nothing from `board` and `true` from `hides`,
 * so a link to it reads `hidden` with no name, no project and no sign of whether the vault holds it.
 */
export function scopedVaultBoards(
  boards: VaultBoards,
  mayUse: (id: string) => boolean,
): VaultBoards {
  return {
    board: (id) => mayUse(id) ? boards.board(id) : undefined,
    hides: (id) => !mayUse(id),
  };
}

/**
 * Whether a value is a vault document id: 26 characters of Crockford's base 32 in capitals,
 * the pattern `app.board.reopen` checks, so a look-alike letter or a prototype word is none.
 */
export function isBoardId(value: unknown): value is string {
  return typeof value === "string" && BOARD_ID_PATTERN.test(value);
}

/**
 * A board link's target as a read answers it: where it stands, and, when the vault knows the
 * board, its name and its project (null at the top of the vault).
 */
export interface ResolvedLink {
  readonly targetState: LinkState;
  readonly targetName?: string;
  readonly targetProject?: string | null;
}

/**
 * Resolves a card's target against the vault, on board `onBoard` (null when not known): `self`
 * for the board the card is on, `hidden` for a board outside the reader's scope (with no name and
 * no project, held or not), `missing` for no target or a board the vault does not hold,
 * `deleted` for one in Recently deleted, and `ok` otherwise.
 */
export function resolveLink(
  target: string | undefined,
  onBoard: string | null,
  boards: VaultBoards,
): ResolvedLink {
  if (target === undefined || !isBoardId(target)) return { targetState: "missing" };
  // The scope is checked first and says nothing else: not even that the vault holds the board.
  if (target !== onBoard && boards.hides?.(target) === true) return { targetState: "hidden" };
  const board = boards.board(target);
  const known = board === undefined ? {} : { targetName: board.name, targetProject: board.project };
  if (target === onBoard) return { targetState: "self", ...known };
  if (board === undefined) return { targetState: "missing" };
  return { targetState: board.deleted ? "deleted" : "ok", ...known };
}

/**
 * A board link as an export writes it: where its target stands, the board's name when the vault
 * knows it, and the files that stand for the board in the export, the `.canvas` file and the
 * Markdown file a link names, or null when the board is not written (deleted or missing).
 */
export interface ExportedLink {
  readonly state: LinkState;
  readonly name: string | null;
  readonly canvas: string | null;
  readonly markdown: string | null;
}

/**
 * How an export finds what a board link's target stands for.
 */
export type ExportLinks = (target: string) => ExportedLink;

/**
 * An export that knows no boards: every link is written as not found.
 */
export const NO_EXPORT_LINKS: ExportLinks = (): ExportedLink => ({
  state: "missing",
  name: null,
  canvas: null,
  markdown: null,
});
