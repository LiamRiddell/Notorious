/**
 * @module
 * The right-click and More menus (#77), run in both themes: for a sticky, a frame and a note a
 * right-click, the toolbar's More and Shift F10 open the same rows in the reference whiteboard's
 * order; a mixed selection shows only what every block can do; Delete runs one command; the empty
 * board's menu is walked into its Add submenu and out by the arrow keys, and adds a sticky; a right
 * drag pans and opens nothing; a sticky's menu is left open, as a person sees it; and a right click
 * at the right edge, the bottom edge and the corner opens the menu and its Add submenu whole inside
 * the window (#1110). Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { menuStaysInsideTheWindow } from "../../../storybook/harness/menuEdgePlays.ts";
import { menuBehavesAsOneSystem } from "../../../storybook/harness/menuSystemPlays.ts";
import {
  addStickyHere,
  deleteFromTheMenu,
  dimmedRowShowsItsWholeLabel,
  emptyBoardMenuWalkedByKeys,
  everyWayOpensTheSameMenu,
  menuLeftOpen,
  mixedSelectionMenu,
  onLeftBorder,
  rightDragOpensNothing,
} from "../../../storybook/harness/menuPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block at 100% with the context toolbar and the menu drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextMenu",
  render: (args) => <BoardStory {...args} />,
  args: {
    fixture: "single",
    kind: "sticky",
    count: 0,
    zoom: 1,
    contextUi: true,
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky's menu every way, then Delete: its own rows first, then the one order every kind shares
 * (ADR-0417 N1).
 */
export const Sticky: Story<BoardStoryArgs> = {
  name: "Sticky",
  play: async () => {
    await everyWayOpensTheSameMenu("kind-sticky", [
      "Edit",
      "Color",
      "Shape",
      "Size",
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
      "Add comment",
      "Copy style",
      "Clear content",
      "Save style as preset",
      "Arrange",
      "Link to",
      "Lock",
      "Create frame",
      "Save as template",
      "Export",
      "Info",
    ]);
    await deleteFromTheMenu("kind-sticky");
  },
};

/**
 * The one menu system's checks (design 4.5.11): inside the window less `chrome-inset`, one
 * highlighted row, Escape back to a page element, and a press on the board let through while the
 * menu leaves.
 */
export const OneMenuSystem: Story<BoardStoryArgs> = {
  name: "One menu system",
  play: () => menuBehavesAsOneSystem("kind-sticky"),
};

/**
 * A sticky's menu opened by a right-click and left open, with the toolbar under it.
 */
export const StickyOpen: Story<BoardStoryArgs> = {
  name: "Sticky, open",
  play: () =>
    menuLeftOpen("kind-sticky", [
      "Edit",
      "Color",
      "Shape",
      "Size",
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
      "Add comment",
      "Copy style",
      "Clear content",
      "Save style as preset",
      "Arrange",
      "Link to",
      "Lock",
      "Create frame",
      "Save as template",
      "Export",
      "Info",
    ]),
};

/**
 * A note and a frame selected together: Group is dimmed, its whole name shown and "Frames can't be
 * grouped" under it (#682, #188).
 */
export const DimmedRow: Story<BoardStoryArgs> = {
  name: "Dimmed row, whole label",
  args: { fixture: "per-kind", zoom: 0.6 },
  play: () =>
    dimmedRowShowsItsWholeLabel(
      "kind-note",
      "Group",
      "Frames can't be grouped",
      ["kind-note", "kind-frame"],
    ),
};

/**
 * A frame's menu every way.
 */
export const Frame: Story<BoardStoryArgs> = {
  name: "Frame",
  args: { kind: "frame" },
  play: () =>
    everyWayOpensTheSameMenu(
      "kind-frame",
      [
        "Rename",
        "Zoom to frame",
        "Export frame as image",
        "Copy link to frame",
        "Copy",
        "Cut",
        "Paste",
        "Copy link",
        "Copy as image",
        "Duplicate",
        "Delete",
        "Copy style",
        "Save style as preset",
        "Arrange",
        "Link to",
        "Lock",
        "Create frame",
        "Save as template",
        "Export",
        "Info",
      ],
      // A press in a frame's empty body is a press on the board (design S6): the frame's border.
      onLeftBorder,
    ),
};

/**
 * A note's menu every way.
 */
export const Note: Story<BoardStoryArgs> = {
  name: "Note",
  args: { kind: "note" },
  play: () =>
    everyWayOpensTheSameMenu("kind-note", [
      "Copy as Markdown",
      "Fit height to content",
      "Collapse or expand",
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
      "Add comment",
      "Copy style",
      "Clear content",
      "Save style as preset",
      "Arrange",
      "Link to",
      "Lock",
      "Create frame",
      "Save as template",
      "Export",
      "Info",
    ]),
};

/**
 * A note and a sticky selected together: Filter (#56) first among their own rows, and Layout
 * after Arrange, since two blocks are selected (#1264). A sticky does not fold, so the pair offers
 * no Collapse or expand (ADR-0189 addendum).
 */
export const Mixed: Story<BoardStoryArgs> = {
  name: "Mixed selection",
  args: { fixture: "per-kind", zoom: 0.6 },
  play: () =>
    mixedSelectionMenu(["kind-note", "kind-sticky"], [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
      "Add comment",
      "Copy style",
      "Clear content",
      "Save style as preset",
      "Arrange",
      "Link to",
      "Lock",
      "Group",
      "Create frame",
      "Save as template",
      "Export",
      "Info",
    ]),
};

/**
 * A right click a few pixels from the right edge: the menu opens on the left of the point, and its
 * Add submenu on the side with room, every panel whole inside the window (#1110).
 */
export const AtTheRightEdge: Story<BoardStoryArgs> = {
  name: "At the right edge",
  play: () => menuStaysInsideTheWindow("right"),
};

/**
 * A right click a few pixels from the bottom edge: the menu opens above the point (#1110).
 */
export const AtTheBottomEdge: Story<BoardStoryArgs> = {
  name: "At the bottom edge",
  play: () => menuStaysInsideTheWindow("bottom"),
};

/**
 * A right click in the bottom right corner: the menu opens above and to the left (#1110).
 */
export const AtTheCorner: Story<BoardStoryArgs> = {
  name: "At the corner",
  play: () => menuStaysInsideTheWindow("corner"),
};

/**
 * The empty board's menu, walked by the keys; a right drag that pans; adding a sticky.
 */
export const EmptyBoard: Story<BoardStoryArgs> = {
  name: "Empty board",
  // Two captures of one build differed: its last picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  play: async () => {
    await emptyBoardMenuWalkedByKeys();
    await rightDragOpensNothing();
    await addStickyHere();
  },
};
