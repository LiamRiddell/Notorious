/**
 * @module
 * The chat's progress line for a Code Mode run (#3561) in the window as the app lays it out, in
 * both themes (storybook/scripts/interactionTests.ts runs every story in each): a running script's
 * line with its count and last line, and the line gone when the run leaves the feed. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  lineGoesWithTheRun,
  lineShowsTheRun,
} from "../../../storybook/harness/chatCodeRunPlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat code run",
  render: (args) => <ChatStory {...args} />,
  args: { screen: "board", start: "floating" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A running script: its sentence, the count of its output and its last line.
 */
export const RunningScript: Story<ChatStoryArgs> = {
  name: "A running script shows its progress",
  play: lineShowsTheRun,
};

/**
 * The run leaves the feed: the line goes.
 */
export const RunEnds: Story<ChatStoryArgs> = {
  name: "The line goes when the run ends",
  play: lineGoesWithTheRun,
};
