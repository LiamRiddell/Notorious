/**
 * @module
 * Presenting the frames as slides (#235), run in both themes: the second of three slides on
 * screen with its counter and progress bar; the keys stepping through three frames, the hidden
 * one skipped until it is shown, F picking no tool, and Escape leaving; and a frame removed by
 * someone else mid-presentation. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  presentationSurvivesRemovedFrames,
  presentsFrames,
  presentsSecondSlide,
} from "../../../storybook/harness/presentPlays.ts";

/**
 * The board with its chrome, as in the app, on the Frames panel's three frames.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Presenting frames",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames-panel", count: 0, zoom: 0, contextUi: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Presenting, left on the second slide of three.
 */
export const SecondSlide: Story<BoardStoryArgs> = {
  name: "Second of three slides",
  play: presentsSecondSlide,
};

/**
 * Steps through three frames with the keys and a click, then leaves with Escape.
 */
export const StepThroughFrames: Story<BoardStoryArgs> = {
  name: "Step through three frames",
  play: presentsFrames,
};

/**
 * A frame removed by someone else gives way to the next slide.
 */
export const FrameRemovedMidway: Story<BoardStoryArgs> = {
  name: "A frame removed mid-presentation",
  play: presentationSurvivesRemovedFrames,
};
