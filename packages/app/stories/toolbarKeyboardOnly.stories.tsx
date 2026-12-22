/**
 * @module
 * The selection toolbar shown only from the keyboard (#101), in both themes: the device setting
 * off, a click selects with no toolbar, Ctrl+Enter shows it with the keyboard on it, and another
 * selection sends it away. Every story runs in the light and the dark theme
 * (storybook/scripts/interactionTests.ts). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { toolbarOnlyFromTheKeyboard } from "../../../storybook/harness/toolbarKeyboardOnlyPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames, the first holding three stickies, with the toolbar kept for the keyboard.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/From the keyboard only",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", zoom: 0.8, contextUi: true, toolbarKeyboardOnly: true },
};

export default meta;

/**
 * Ctrl+Enter shows the toolbar a click did not.
 */
export const KeyboardOnly: Story<BoardStoryArgs> = {
  name: "Ctrl+Enter shows the toolbar",
  play: toolbarOnlyFromTheKeyboard,
};
