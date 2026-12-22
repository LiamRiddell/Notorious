/**
 * @module
 * The board link's stories (ADR-0072, #417): its card drawn by its view at rest and selected,
 * in each state (deleted, not found, linking to its own board, hidden from the reader), opened every way, its board
 * renamed, moved, deleted and restored while it is on screen, names that stay text, made with
 * New sub board from the rail and Link a board from the board's menu, drawn by the scene at 30%
 * with its preview, and locked in place with its padlock badge and no handles. Every story runs
 * in both themes (storybook/scripts/interactionTests.ts).
 */
import { headerSizeAtThreeZooms } from "../../../storybook/harness/headerSizePlays.ts";
import { nameSizeAtFiveZooms } from "../../../storybook/harness/nameSizePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  changedWhileShown,
  hostileNamesAsText,
  linkABoardFromTheMenu,
  linkCardAtRest,
  linkCardInState,
  linkCardSelected,
  linkPickerLeftOpen,
  lockedLinkCard,
  newSubBoardFromTheRail,
  openEveryWay,
  previewAtTheMiddleLevel,
  restoreBringsItBack,
  wheelOverOpenMovesTheBoard,
} from "../../../storybook/harness/linkPlays.ts";
import {
  cardButtonTakesThePressedFill,
  headerButtonsTakeFocus,
} from "../../../storybook/harness/linkHeaderPlays.ts";
import { pastingABoardAddressMakesABoardLink } from "../../../storybook/harness/linkCardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The board link's stories: one card linking to Budget, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Board link",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "link", link: "ok", count: 0, zoom: 1 },
  argTypes: {
    link: {
      control: "inline-radio",
      options: ["ok", "deleted", "missing", "self", "hidden", "locked"],
    },
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The card at rest: Budget's name, its preview, and the Open arrow.
 */
export const Card: Story<BoardStoryArgs> = {
  name: "Card",
  play: linkCardAtRest,
};

/**
 * The card selected: Open board and Change board on its toolbar and in its menu.
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  args: { contextUi: true },
  play: linkCardSelected,
};

/**
 * A card whose board is in Recently deleted: it says so over a grayed preview, with Restore.
 */
export const Deleted: Story<BoardStoryArgs> = {
  name: "Board deleted",
  args: { link: "deleted" },
  play: () => linkCardInState("This board was deleted", ["Restore"]),
};

/**
 * A card whose board the vault does not hold (pasted from another vault): its id for support,
 * Change board and Delete.
 */
export const NotFound: Story<BoardStoryArgs> = {
  name: "Board not found",
  args: { link: "missing" },
  play: () => linkCardInState("Board not found", ["Change board", "Delete"]),
};

/**
 * A card that links to the board it is on (only a paste makes one).
 */
export const Self: Story<BoardStoryArgs> = {
  name: "Links to this board",
  args: { link: "self" },
  play: () => linkCardInState("Links to this board", []),
};

/**
 * A card whose board the reader may not see, as in a picture painted for an agent limited to some
 * boards: it says so, with no name, no preview and no id, and offers nothing.
 */
export const Hidden: Story<BoardStoryArgs> = {
  name: "Board hidden from the reader",
  args: { link: "hidden" },
  play: () => linkCardInState("This board is not available to you", []),
};

/**
 * Restore on a deleted board's card brings the board back, and the card works again.
 */
export const Restore: Story<BoardStoryArgs> = {
  name: "Restore from the card",
  args: { link: "deleted" },
  play: restoreBringsItBack,
};

/**
 * A card locked in place: its padlock badge, no handles, Unlock alone, and it still opens.
 */
export const Locked: Story<BoardStoryArgs> = {
  name: "Locked in place",
  args: { link: "locked", contextUi: true },
  play: lockedLinkCard,
};

/**
 * The header's Open board and Enter open the board; a click only selects, a double click zooms.
 */
export const OpenEveryWay: Story<BoardStoryArgs> = {
  name: "Open every way",
  args: { chrome: true },
  play: openEveryWay,
};

/**
 * The linked board renamed, moved, deleted and restored while its card is on screen.
 */
export const ChangedWhileShown: Story<BoardStoryArgs> = {
  name: "Its board changes while shown",
  play: changedWhileShown,
};

/**
 * Boards named with zero-width characters, a direction override and markup: drawn as text.
 */
export const OddNames: Story<BoardStoryArgs> = {
  name: "Odd names stay text",
  args: { fixture: "link-names", zoom: 0.5 },
  play: hostileNamesAsText,
};

/**
 * More blocks on the rail, New sub board: a new board, its card selected, its name typed.
 */
export const NewSubBoard: Story<BoardStoryArgs> = {
  name: "New sub board from the rail",
  args: { rail: true, zoom: 0.6 },
  play: newSubBoardFromTheRail,
};

/**
 * The board's menu, Add, Link a board: the picker, and the card for the board chosen.
 */
export const LinkABoard: Story<BoardStoryArgs> = {
  name: "Link a board from the menu",
  args: { contextUi: true, zoom: 0.6 },
  play: linkABoardFromTheMenu,
};

/**
 * At 30% the scene draws the card: its name and its preview painted into a texture.
 */
export const MiddleLevel: Story<BoardStoryArgs> = {
  name: "At 30%, drawn by the scene",
  args: { zoom: 0.3 },
  play: previewAtTheMiddleLevel,
};

/**
 * The wheel and a middle drag over a card's button move the board and press nothing (#1377).
 */
export const WheelOverOpen: Story<BoardStoryArgs> = {
  name: "The wheel over a card button",
  // Two captures of one build differed: its last picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  args: { link: "missing" },
  play: wheelOverOpenMovesTheBoard,
};

/**
 * Focus: Tab reaches Open board and Zoom to the card on the header, the ring drawn on the one the
 * keyboard is on.
 */
export const HeaderFocus: Story<BoardStoryArgs> = {
  name: "Focus on the header's buttons",
  args: { chrome: true },
  play: () => headerButtonsTakeFocus("link-card", ["open", "focus"]),
};

/**
 * Pressed: a button on a card whose board is not found takes the pressed fill and scale.
 */
export const ChangePressed: Story<BoardStoryArgs> = {
  name: "Pressed on Change board",
  args: { link: "missing" },
  play: () =>
    cardButtonTakesThePressedFill(
      '[data-link-state] button[aria-label="Change board"]',
      "Change board",
    ),
};

/**
 * A board's copy link pasted on the board makes one board link, selected, in one undo step; this
 * board's own address and one the vault does not hold make their own cards; hostile addresses make
 * none (#1882).
 */
export const PasteBoardAddress: Story<BoardStoryArgs> = {
  name: "Paste a board's address",
  // The pasted card's preview arrives while the picture is taken, so the picture depends on when.
  tags: ["unsteady-picture"],
  play: pastingABoardAddressMakesABoardLink,
};

/**
 * The board link's header at 25%, 100% and 400%: 32 pixels high, 14 pixel type, 8 above the card.
 */
export const HeaderAtThreeZooms: Story<BoardStoryArgs> = {
  name: "Header at 25%, 100% and 400%",
  play: () => headerSizeAtThreeZooms("link-card"),
};

/**
 * The board link's name at 25%, 34%, 36%, 100% and 400%: held in height and type size, and in
 * width at 100% and 400%.
 */
export const NameHeldAtFiveZooms: Story<BoardStoryArgs> = {
  name: "Name held at 25%, 34%, 36%, 100% and 400%",
  play: () => nameSizeAtFiveZooms("link-card"),
};

/**
 * The board picker left open under the top islands, for the measure of its place (#1697).
 */
export const LinkPickerOpen: Story<BoardStoryArgs> = {
  name: "Link picker, open",
  args: { contextUi: true, zoom: 0.6 },
  play: linkPickerLeftOpen,
};
