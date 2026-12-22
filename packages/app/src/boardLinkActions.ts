/**
 * @module
 * What the board link commands do on the board shown (ADR-0072, docs/features/sub-board-links.md,
 * Making a link): open a card's board, make a new sub board with its card, open the board picker
 * to link a board or change a card's board, put back a card's deleted board, and rename the board
 * of a card just made. Each runs registered commands: `vault.board.create`, `board.block.add`,
 * `board.link.retarget`, `vault.entry.restore` and `vault.entry.rename`, and opening goes through
 * the store's `openFromLink`, which keeps the way back. The board controller and the Storybook
 * harness each give a `LinkHost`, so a story runs exactly what the app runs.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Person
 *   participant Actions as Link actions
 *   participant Vault as Vault commands
 *   participant Board as Board commands
 *   Person->>Actions: New sub board
 *   Actions->>Vault: vault.board.create in this project
 *   Vault-->>Actions: the tree, with the new board
 *   Actions->>Board: board.block.add, kind boardLink, target
 *   Actions->>Person: the card selected, its name ready to type
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { Point, SceneBlock } from "@notorious/canvas";
import { UNNAMED_BOARD_TEXT } from "@notorious/model/blocks";
import { openRefusal } from "./blocks/boardLink/rows.ts";
import { parentForNewBoard } from "./boardParent.ts";
import { linksToBoard } from "./boardLinks.ts";
import type { CommandCall } from "./edits.ts";
import { translate } from "./language.ts";
import type { LinkPick } from "./store/boardStoreTypes.ts";
import type { TreeChange, TreeEntry } from "./types.ts";
import { freshName } from "./vaultHome/homeHelpers.ts";

/**
 * What the board link commands do, as the page's command runner calls them.
 */
export interface LinkActions {
  /**
   * Whether the card `block`'s board can be opened now.
   */
  canOpen(block: string): boolean;
  /**
   * Opens the card's board in this window, keeping the way back; says why when it cannot.
   */
  open(block: string): void;
  /**
   * Opens the card's board in this window, keeping the way back, and says it opened in this
   * window (#1745): a vault shows in one window (ADR-0271), so there is no new one.
   */
  openInWindow(block: string): void;
  /**
   * Makes an empty board in this board's project and its card at `at` (the middle of the view
   * for null), selects the card and opens the new board's name on it.
   */
  newSubBoard(at: Point | null): Promise<void>;
  /**
   * Opens the board picker for a new card or for a card's board.
   */
  pick(pick: LinkPick): void;
  /**
   * The picker's choice: a card for `document` where the picker was opened, or the card it was
   * opened for pointed at it.
   */
  chosen(pick: LinkPick, document: string): Promise<void>;
  /**
   * The picker's New board: a new sub board where the picker was opened, or a new board in this
   * project that the card it was opened for points at, its name ready to type on the card.
   */
  fresh(pick: LinkPick): Promise<void>;
  /**
   * Puts back the card's deleted board from Recently deleted.
   */
  restore(block: string): Promise<void>;
  /**
   * Renames the card's board to `name`, and ends naming it; an empty or unchanged name only
   * ends the naming.
   */
  rename(block: string, name: string): Promise<void>;
}

/**
 * What the link actions need from the board shown.
 */
export interface LinkHost {
  /**
   * The document id of the board shown.
   */
  readonly board: string;
  block(id: string): SceneBlock | undefined;
  /**
   * The vault's tree as the page has it.
   */
  entries(): readonly TreeEntry[];
  /**
   * The removal a deleted board comes back from, or null.
   */
  removalOf(document: string | undefined): string | null;
  /**
   * Adds a board link card for `target` at `at` (the middle of the view for null), selects it,
   * and answers its id, or null when the board refused it (and said why).
   */
  addLink(target: string, at: Point | null): Promise<string | null>;
  /**
   * Runs edit commands on the board as one change; false when refused (and said why).
   */
  run(calls: readonly CommandCall[]): Promise<boolean>;
  /**
   * Runs a vault command and answers the tree after it, or null when refused (and said why).
   */
  vault(command: string, input: Record<string, unknown>): Promise<TreeChange | null>;
  /**
   * Opens `document` from the card `block`, keeping the way back; false when it cannot.
   */
  openFromLink(document: string, block: string): boolean;
  /**
   * Moves the view to show the card, readable, once it is on the board.
   */
  reveal(block: string): void;
  say(message: BoardMessage): void;
  /**
   * Remembers that New sub board made `block` for the new board `document`, so an undo of the
   * card takes the empty board with it (#1745); left out where nothing steps the vault.
   */
  remember?(block: string, document: string): void;
  setNaming(block: string | null): void;
  openPicker(pick: LinkPick | null): void;
}

/**
 * The name a new sub board starts with: "Untitled board", or the next free "Untitled board 2"
 * among the boards beside it.
 */
export function subBoardName(entries: readonly TreeEntry[], parent: string | null): string {
  const taken = entries.filter((entry) => entry.parent === parent).map((entry) => entry.name);
  return freshName(UNNAMED_BOARD_TEXT, taken);
}

/**
 * The card a command names, if it is a card that links to a board.
 */
function cardOf(host: LinkHost, id: string): SceneBlock | undefined {
  const block = host.block(id);
  return block !== undefined && linksToBoard(block) ? block : undefined;
}

/**
 * Makes an empty board beside the board shown, in its project, and answers its document id, or
 * null when it was refused (and said).
 */
async function newBoard(host: LinkHost): Promise<string | null> {
  const entries = host.entries();
  const beside = entries.find((entry) => entry.documentId === host.board)?.parent ?? null;
  const parent = await parentForNewBoard(entries, beside, async (projectName) => {
    const made = await host.vault("vault.project.create", { name: projectName });
    return made?.created ?? null;
  });
  const name = subBoardName(host.entries(), parent);
  const change = await host.vault("vault.board.create", { name, parent });
  return change?.entries.find((entry) => entry.id === change.created)?.documentId ?? null;
}

/**
 * Makes a new sub board beside the board shown, and its card.
 */
async function newSubBoard(host: LinkHost, at: Point | null): Promise<void> {
  const made = await newBoard(host);
  if (made === null) return;
  const card = await host.addLink(made, at);
  if (card === null) return;
  host.remember?.(card, made);
  host.reveal(card);
  host.setNaming(card);
}

/**
 * Opens a card's board, keeping the way back, or says why it cannot.
 */
function openCard(host: LinkHost, id: string): void {
  const card = cardOf(host, id);
  if (card === undefined) return host.say(failure(translate("lnk.notLink")));
  const refusal = openRefusal(card);
  if (refusal !== null || card.target === undefined) {
    return host.say(failure(refusal ?? translate("lnk.notFound")));
  }
  if (!host.openFromLink(card.target, card.id)) host.say(failure(translate("lnk.notFound")));
}

/**
 * Open board in this window (#1745): the card's board opens in this window, since a vault shows in one window
 * (ADR-0271), and the person is told that is what happened (#1745).
 */
function openCardInWindow(host: LinkHost, id: string): void {
  const card = cardOf(host, id);
  if (card === undefined || openRefusal(card) !== null || card.target === undefined) {
    return openCard(host, id);
  }
  if (host.openFromLink(card.target, card.id)) host.say(translate("lnk.oneWindow"));
  else host.say(failure(translate("lnk.notFound")));
}

/**
 * The picker's choice: a new card where it was opened, or the card it was opened for re-pointed.
 */
async function choose(host: LinkHost, pick: LinkPick, document: string): Promise<void> {
  host.openPicker(null);
  if (document === host.board) return host.say(failure(translate("lnk.selfLink")));
  if (!("block" in pick)) {
    await host.addLink(document, pick.at);
    return;
  }
  if (cardOf(host, pick.block) === undefined) {
    return host.say(failure(translate("lnk.cardGone")));
  }
  await host.run([
    { command: "board.link.retarget", input: { block: pick.block, target: document } },
  ]);
}

/**
 * The picker's New board: a new sub board with its card, or a new board the card it was opened
 * for points at, its name ready to type.
 */
async function fresh(host: LinkHost, pick: LinkPick): Promise<void> {
  host.openPicker(null);
  if (!("block" in pick)) return await newSubBoard(host, pick.at);
  if (cardOf(host, pick.block) === undefined) {
    return host.say(failure(translate("lnk.cardGone")));
  }
  const made = await newBoard(host);
  if (made === null) return;
  const retarget = { block: pick.block, target: made };
  if (!(await host.run([{ command: "board.link.retarget", input: retarget }]))) return;
  host.reveal(pick.block);
  host.setNaming(pick.block);
}

/**
 * Puts back a card's deleted board, or says it is not in Recently deleted.
 */
async function restore(host: LinkHost, id: string): Promise<void> {
  const card = cardOf(host, id);
  const removal = host.removalOf(card?.target);
  if (card === undefined || removal === null) {
    return host.say(failure(translate("lnk.notDeleted")));
  }
  await host.vault("vault.entry.restore", { removal });
}

/**
 * Ends naming a card's board, renaming the board to `name` when it is new and not empty.
 */
async function rename(host: LinkHost, id: string, name: string): Promise<void> {
  host.setNaming(null);
  const card = cardOf(host, id);
  const entry = host.entries().find((item) =>
    item.kind === "board" && item.documentId === card?.target
  );
  const trimmed = name.trim();
  if (entry === undefined || trimmed === "" || trimmed === entry.name) return;
  await host.vault("vault.entry.rename", { entry: entry.id, name: trimmed });
}

/**
 * The link actions over a board shown.
 */
export function linkActions(host: LinkHost): LinkActions {
  return {
    canOpen: (id) => {
      const card = cardOf(host, id);
      return card !== undefined && openRefusal(card) === null;
    },
    open: (id) => openCard(host, id),
    openInWindow: (id) => openCardInWindow(host, id),
    newSubBoard: (at) => newSubBoard(host, at),
    pick: (pick) => {
      if ("block" in pick && cardOf(host, pick.block) === undefined) {
        return host.say(failure(translate("lnk.notLink")));
      }
      host.openPicker(pick);
    },
    chosen: (pick, document) => choose(host, pick, document),
    fresh: (pick) => fresh(host, pick),
    restore: (id) => restore(host, id),
    rename: (id, name) => rename(host, id, name),
  };
}
