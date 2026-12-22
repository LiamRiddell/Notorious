/**
 * @module
 * Align on the context toolbar (#89), run in both themes: three stickies lined up on the left
 * then spaced evenly down, each one change; and Align missing over one sticky, its distribute
 * rows dimmed over two; another menu opened from the keyboard while Align's is open takes the
 * keyboard; and the reference whiteboard's Alt keys align and distribute, their keys shown on the
 * menu's rows (#1307). Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  alignByKeys,
  alignNeedsTwo,
  alignThenDistribute,
  anotherMenuByKeyboard,
} from "../../../storybook/harness/alignPlays.ts";

/**
 * The sticky colors board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Align",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Three stickies aligned left, then distributed down.
 */
export const AlignAndDistribute: Story<BoardStoryArgs> = {
  name: "Align left, then distribute",
  play: alignThenDistribute,
};

/**
 * Align over one and two stickies.
 */
export const NeedsTwo: Story<BoardStoryArgs> = {
  name: "One and two stickies",
  play: alignNeedsTwo,
};

/**
 * With the Align menu open, the sticky shape menu opened from the keyboard takes the keyboard
 * (#1244).
 */
export const AnotherMenuByKeyboard: Story<BoardStoryArgs> = {
  name: "Another menu from the keyboard",
  play: anotherMenuByKeyboard,
};

/**
 * Alt+A and Alt+Shift+V on three stickies, Ctrl+Z, the menu's keys, and Alt+A on one (#1307).
 */
export const ByKeys: Story<BoardStoryArgs> = {
  name: "Alt+A aligns, Alt+Shift+V distributes",
  play: alignByKeys,
};
