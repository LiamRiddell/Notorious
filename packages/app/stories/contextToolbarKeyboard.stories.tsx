/**
 * @module
 * The context toolbar from the keyboard (#64), in both themes: Ctrl+Enter reaches the selected
 * note's bar, named "Note options"; a letter there runs no board shortcut; the arrows and Enter run
 * Collapse with the keyboard kept on the bar; Escape gives the keyboard back to the board with the
 * note still selected. With nothing selected, Ctrl+Enter moves nothing.
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  ctrlEnterReachesTheBar,
  ctrlEnterWithNothingSelected,
} from "../../../storybook/harness/toolbarKeyboardPlays.ts";

/**
 * One note at 100% with the context toolbar drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Keyboard",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Ctrl+Enter, along the bar to Collapse, Enter, Escape.
 */
export const CtrlEnter: Story<BoardStoryArgs> = {
  name: "Ctrl+Enter reaches the bar",
  play: () => ctrlEnterReachesTheBar("kind-note"),
};

/**
 * Ctrl+Enter with nothing selected.
 */
export const NothingSelected: Story<BoardStoryArgs> = {
  name: "Ctrl+Enter with nothing selected",
  play: ctrlEnterWithNothingSelected,
};
