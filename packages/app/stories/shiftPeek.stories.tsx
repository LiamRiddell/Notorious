/**
 * @module
 * Holding Shift hides the context toolbar, as in the reference whiteboard (#101), in both themes:
 * Shift held alone hides it until released; Shift and a click on another sticky adds it and hides
 * nothing. Every story runs in the light and the dark theme
 * (storybook/scripts/interactionTests.ts). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  shiftClickKeepsTheToolbar,
  shiftHidesTheToolbar,
} from "../../../storybook/harness/shiftPeekPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames, the first holding three stickies, with the context toolbar drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Shift hides it",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", zoom: 0.8, contextUi: true },
};

export default meta;

/**
 * Shift held alone hides the toolbar.
 */
export const Held: Story<BoardStoryArgs> = {
  name: "Shift held hides the toolbar",
  play: shiftHidesTheToolbar,
};

/**
 * Shift and a click adds to the selection, the toolbar kept.
 */
export const ShiftClick: Story<BoardStoryArgs> = {
  name: "Shift and a click keeps it",
  play: shiftClickKeepsTheToolbar,
};
