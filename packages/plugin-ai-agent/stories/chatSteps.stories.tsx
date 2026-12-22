/**
 * @module
 * The agent's steps in the chat (agent chat step 9, docs/features/agent-chat.md sections 5.11, 5.27
 * and 7.5) in the window as the app lays it out, in both themes (storybook/scripts/
 * interactionTests.ts runs every story in each) and the mirrored language: rows that appear as the
 * agent works and fold into "3 steps" when the turn ends, Show with its selection, framing and ring,
 * Show on blocks that were removed, the ring a hovered row puts on its blocks, a row with a key
 * inside it, what a stopped turn keeps, the caret and the shimmer, and reduced motion. Every story
 * plays the check that belongs to it, against the story's stand-in core and board. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  caretAndShimmer,
  focusInsideTheGroup,
  pressedRowRings,
  reducedMotionStill,
  rowRingsItsBlocks,
  showOnRemovedBlocks,
  showSelectsAndRings,
  stepsWhileItWorks,
  stoppedKeepsTheWork,
} from "../../../storybook/harness/chatStepPlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import { THREE } from "../../../storybook/harness/composerPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat steps",
  render: (args) => <ChatStory {...args} />,
  args: {
    screen: "board",
    start: "floating",
    selection: THREE,
    script: "steps",
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const StepsWhileItWorks: Story<ChatStoryArgs> = {
  name: "Rows appear as the agent works and fold into one line",
  play: stepsWhileItWorks,
};

export const ShowSelectsAndRings: Story<ChatStoryArgs> = {
  name: "Show selects, frames and rings the blocks",
  play: showSelectsAndRings,
};

export const ShowOnRemovedBlocks: Story<ChatStoryArgs> = {
  name: "Show on blocks that were removed says so",
  play: showOnRemovedBlocks,
};

export const RowRingsItsBlocks: Story<ChatStoryArgs> = {
  name: "A hovered, focused or pressed row rings its blocks",
  play: rowRingsItsBlocks,
};

export const Focus: Story<ChatStoryArgs> = {
  name: "Focus: a key inside a row, the ring inside the group",
  play: focusInsideTheGroup,
};

export const Pressed: Story<ChatStoryArgs> = {
  name: "Pressed: a press on a row rings its blocks while it is held",
  play: pressedRowRings,
};

export const StoppedKeepsTheWork: Story<ChatStoryArgs> = {
  name: "A stopped turn keeps its words and steps under the notice",
  args: { script: "stepsSlow" },
  play: stoppedKeepsTheWork,
};

export const CaretAndShimmer: Story<ChatStoryArgs> = {
  name: "The caret breathes at the end of the words and Thinking shimmers",
  play: caretAndShimmer,
};

export const ReducedMotion: Story<ChatStoryArgs> = {
  name: "Reduced motion: the caret and the shimmer stand still",
  play: reducedMotionStill,
};

export const Docked: Story<ChatStoryArgs> = {
  name: "Steps in the docked column",
  args: { start: "docked" },
  play: stepsWhileItWorks,
};
