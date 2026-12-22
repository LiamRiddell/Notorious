/**
 * @module
 * The context toolbar and the menu against what people and other writers do to them, run in
 * both themes: someone else taking the selected note dims the bar at once; the bar from the
 * keyboard (one Tab stop, the arrows, Home, End and Escape); More saying its menu is open; a
 * press on the bar keeping an edit's caret and the board's arrows; the menu closing when its
 * blocks are removed; and a toggle that is on drawn in the selection blue. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  barMovesByArrows,
  lockDimsTheBarAtOnce,
  menuClosesWhenItsBlocksGo,
  moreSaysItsMenuIsOpen,
  onToggleIsSelectionBlue,
  pressOnBarKeepsTheKeyboard,
} from "../../../storybook/harness/toolbarAdversityPlays.ts";

/**
 * One note at 100% with the context toolbar and the menu drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Adversity",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Someone else takes the selected note, then lets go.
 */
export const TakenBySomeoneElse: Story<BoardStoryArgs> = {
  name: "Note taken by someone else",
  play: () => lockDimsTheBarAtOnce("kind-note"),
};

/**
 * The bar from the keyboard alone.
 */
export const Keyboard: Story<BoardStoryArgs> = {
  name: "Keyboard only",
  play: () => barMovesByArrows("kind-note"),
};

/**
 * More, open and closed, as assistive technology hears it.
 */
export const MoreExpanded: Story<BoardStoryArgs> = {
  name: "More says its menu is open",
  play: () => moreSaysItsMenuIsOpen("kind-note"),
};

/**
 * A press on the bar mid edit and after it.
 */
export const PressKeepsKeyboard: Story<BoardStoryArgs> = {
  name: "A press keeps the keyboard",
  play: () => pressOnBarKeepsTheKeyboard("kind-note"),
};

/**
 * The menu open while someone else removes its note.
 */
export const MenuLosesItsBlocks: Story<BoardStoryArgs> = {
  name: "Menu on a note someone removes",
  play: () => menuClosesWhenItsBlocksGo("kind-note"),
};

/**
 * Two notes, one folded: its toggle on, in the selection blue.
 */
export const OnToggleBlue: Story<BoardStoryArgs> = {
  name: "A toggle that is on",
  args: { fixture: "two-notes" },
  play: onToggleIsSelectionBlue,
};
