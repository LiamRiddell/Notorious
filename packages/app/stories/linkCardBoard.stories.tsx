/**
 * @module
 * The link card on the board (link-card.md section 5), in both themes, with Pressed and Focus as
 * interaction stories: a web page's card selected, locked in place, and the keyboard and a press
 * on its Open button, and the keyboard on its header's Open link and Zoom to the card. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { headerSizeAtThreeZooms } from "../../../storybook/harness/headerSizePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  cardButtonTakesThePressedFill,
  headerButtonsTakeFocus,
  pageCardLocked,
  pageCardSelected,
  renameInPlace,
} from "../../../storybook/harness/linkHeaderPlays.ts";
import { renameFromHeader } from "../../../storybook/harness/blockHeaderPlays.ts";
import { selectionSitsOnTheCard } from "../../../storybook/harness/linkSelectionPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One web page's card, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Link card on the board",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "link", link: "page", count: 0, zoom: 1, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The card selected: its header offers Open link and Zoom to the card, and no bar floats over it.
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  args: { contextUi: true },
  play: () => pageCardSelected("link-page"),
};

/**
 * The card locked in place: its padlock badge and no handles, and it still opens.
 */
export const Locked: Story<BoardStoryArgs> = {
  name: "Locked in place",
  args: { link: "page-locked" },
  play: () => pageCardLocked("link-page"),
};

/**
 * Focus: Tab reaches Open link and Zoom to the card, the ring drawn on the one the keyboard is on.
 */
export const HeaderFocus: Story<BoardStoryArgs> = {
  name: "Focus on the header's buttons",
  play: () => headerButtonsTakeFocus("link-page", ["open", "focus"]),
};

/**
 * Pressed: the card's own Open button takes the pressed fill and scale.
 */
export const OpenPressed: Story<BoardStoryArgs> = {
  name: "Pressed on the Open button",
  play: () => cardButtonTakesThePressedFill("[data-link-open]", "the card's Open button"),
};

/**
 * F2 renames the card in the header's place: the name typed is kept as its own title and names the
 * card, script-shaped text stays text, one Ctrl+Z takes it back, and Escape keeps a title as it was.
 */
export const RenameByKey: Story<BoardStoryArgs> = {
  name: "Rename in place",
  play: () => renameInPlace("link-page"),
};

/**
 * A double click on the header's name opens it in place with the caret where it fell; a double
 * click on the card itself still zooms.
 */
export const RenameFromHeader: Story<BoardStoryArgs> = {
  name: "Rename from the header",
  args: { link: "page-titled" },
  play: () => renameFromHeader("link-page", "Ferry times"),
};

/**
 * The selection line and the corner handles sit on the card's edge within a pixel at 25%, 34%, 36%,
 * 100% and 400%, the kit's card drawn where it is (issue #1880).
 */
export const SelectionOnTheEdge: Story<BoardStoryArgs> = {
  name: "Selection on the edge at five zooms",
  play: () => selectionSitsOnTheCard("link-page"),
};

/**
 * The link card's header at 25%, 100% and 400%: 32 pixels high, 14 pixel type, 8 above the card.
 */
export const HeaderAtThreeZooms: Story<BoardStoryArgs> = {
  name: "Header at 25%, 100% and 400%",
  play: () => headerSizeAtThreeZooms("link-page"),
};
