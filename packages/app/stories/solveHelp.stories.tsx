/**
 * @module
 * Solve's Help on a selected note's toolbar, in both themes: with no documentation address the bar
 * offers no Help, and once `solve.help.open` is registered it ends with the quiet question mark
 * button named Solve help. Every story runs in the light and the dark theme
 * (storybook/scripts/interactionTests.ts). Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  helpOnTheNoteBar,
  noHelpWithoutAnAddress,
} from "../../../storybook/harness/solveHelpPlays.ts";

/**
 * One note at 100% with the context toolbar drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Solve help",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The shipped page: no address, no Help.
 */
export const NoAddress: Story<BoardStoryArgs> = {
  name: "No documentation address, no Help",
  play: noHelpWithoutAnAddress,
};

/**
 * The Help command registered: the bar ends with Solve help.
 */
export const WithHelp: Story<BoardStoryArgs> = {
  name: "Solve help on a note's bar",
  play: helpOnTheNoteBar,
};
