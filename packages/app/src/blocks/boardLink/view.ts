/**
 * @module
 * The board link's view (ADR-0072, docs/features/sub-board-links.md): a card that stands for
 * another board. It has no add tool of its own, since a card needs the board it links to: New sub
 * board and Link a board make one, from the tool rail's More blocks flyout, the board's
 * right-click Add menu and the empty board's More list. It has no text of its own to edit, so a
 * double click and Enter open its board instead, as the Open arrow and Open board do; a single
 * press selects it, as for every block. Its toolbar is Open board, Change board, its fill and
 * Lock or Unlock, and its instance offers Open board, Restore board and Change board in its menu
 * for the one card selected.
 */
import { BOARD_LINK } from "@notorious/model/blocks";
import type {
  BlockContext,
  BlockKindView,
  KindInstance,
  MakeRow,
  SceneBlock,
} from "../shared/contract.ts";
import { keptRows } from "../shared/plainInstance.ts";
import { translate, worded } from "../shared/worded.ts";
import { ALIGN_SECTION, GROUP_SECTION, LOCK_SECTION, UNLOCK_SECTION } from "../shared/sections.ts";
import { styleSections } from "../shared/styleSections.ts";
import { BoardLinkCard } from "./card.tsx";
import { zoomToCard } from "../shared/zoomToCard.ts";
import { LINK_SECTION, linkRows, sameRows } from "./rows.ts";

/**
 * The board link's toolbar: Open board and Change board, then its fill from its style
 * declaration, and Lock, or Unlock alone on a card locked in place (#136), as every kind's.
 */
const BOARD_LINK_TOOLBAR = Object.freeze([
  LINK_SECTION,
  ...styleSections(BOARD_LINK.style),
  ALIGN_SECTION,
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The ways to make a board link: a new board with its card, or a card for a board the vault
 * already holds.
 */
export const BOARD_LINK_MAKES: readonly MakeRow[] = Object.freeze([
  worded<MakeRow>("boardLink.newSub", {
    id: "new-sub-board",
    icon: "board",
    get description() {
      return translate("boardLink.newSubTip");
    },
    command: "app.board.new_sub_board",
  }),
  worded<MakeRow>("boardLink.link", {
    id: "link-board",
    icon: "link",
    get description() {
      return translate("boardLink.linkTip");
    },
    command: "app.board.link_board",
  }),
]);

/**
 * The board link's instance: its menu rows follow the one card selected and where its board
 * stands, a new array only when they change, so the menu draws again only then.
 */
export function mountBoardLink(context: BlockContext<"boardLink">): KindInstance {
  const kept = keptRows(() => linkRows(context.blocks()), sameRows);
  return {
    changed: kept.renew,
    toolbarSections: () => BOARD_LINK_TOOLBAR,
    menuRows: kept.rows,
    editStart: () => {},
    editEnd: () => {},
    unmount: () => {},
  };
}

/**
 * What a screen reader hears as a board link's name (#1888): the board's name as the vault knows
 * it, else the card's own title, else "Untitled board".
 */
export function boardLinkAccessibleName(block: SceneBlock): string {
  const name = (block.link?.name ?? "").replace(/\s+/g, " ").trim();
  const title = block.title.replace(/\s+/g, " ").trim();
  return name !== "" ? name : title !== "" ? title : translate("boardLink.unnamed");
}

/**
 * What a screen reader hears after a board link's name (#1888): where its board stands when it is
 * not there to open ("This board was deleted"), else the project it is in.
 */
export function boardLinkAccessibleSummary(block: SceneBlock): string {
  const caption = (block.link?.caption ?? "").replace(/\s+/g, " ").trim();
  if (caption !== "") return caption;
  const project = (block.link?.project ?? "").replace(/\s+/g, " ").trim();
  return project === "" ? "" : translate("boardLink.mirrorIn", { project });
}

/**
 * The board link's view.
 */
export const BOARD_LINK_VIEW: BlockKindView<"boardLink"> = Object.freeze({
  kind: "boardLink",
  definition: BOARD_LINK,
  tool: null,
  card: Object.freeze({ Body: BoardLinkCard, offsetTop: 0, measuresHeight: false }),
  editing: null,
  // A double click zooms to the card, as the reference whiteboard's does; the Open arrow and Open
  // board open its board.
  opens: zoomToCard,
  makes: BOARD_LINK_MAKES,
  toolbar: BOARD_LINK_TOOLBAR,
  accessibleName: boardLinkAccessibleName,
  accessibleSummary: boardLinkAccessibleSummary,
  mount: mountBoardLink,
});
