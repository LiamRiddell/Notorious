/**
 * @module
 * Switch type (#173, ADR-0225), run in both themes on a board of a sticky, a text block, a note and
 * a frame: a sticky turned into a text block from its bar, the menu left open, three blocks turned
 * into notes in one change and taken back in one undo step, and a frame that has no Switch type.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  frameHasNoSwitchType,
  stickyBecomesText,
  switchTypeMenuOpen,
  threeBlocksOneChange,
} from "../../../storybook/harness/switchTypePlays.ts";

/**
 * The switch type board at 100% with the context toolbar and its menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Switch type",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "convertible", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky, a text block, a note and a frame side by side.
 */
export const Board: Story<BoardStoryArgs> = {
  name: "Sticky, text, note and frame",
};

/**
 * The sticky turned into a text block from its bar, its text and connector kept.
 */
export const StickyToText: Story<BoardStoryArgs> = {
  name: "Sticky to text",
  args: { focus: "convert-sticky" },
  play: stickyBecomesText,
};

/**
 * The menu left open over the note, the three kinds drawn.
 */
export const MenuOpen: Story<BoardStoryArgs> = {
  name: "Menu open",
  args: { focus: "convert-sticky" },
  play: switchTypeMenuOpen,
};

/**
 * Three blocks turned into notes as one change, and back with one undo.
 */
export const ThreeBlocks: Story<BoardStoryArgs> = {
  name: "Three blocks, one undo step",
  play: threeBlocksOneChange,
};

/**
 * A frame, alone and with a sticky: no Switch type.
 */
export const FrameHasNone: Story<BoardStoryArgs> = {
  name: "A frame does not convert",
  play: frameHasNoSwitchType,
};
