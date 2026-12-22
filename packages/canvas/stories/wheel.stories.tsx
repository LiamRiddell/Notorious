/**
 * @module
 * The wheel and the touchpad as the reference whiteboard audit asks (#21,
 * docs/features/canvas-interactions.md, Touchpad and mouse wheel), on the real board in both themes
 * (#1377): a mouse notch, Shift and a notch, a touchpad's scroll, line and page deltas, the zoom
 * step, the Mouse and Trackpad modes and wheel values no device sends. Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  hostileWheelKeepsTheView,
  lineAndPageDeltas,
  modesReadEveryWheel,
  mouseWheelScrolls,
  touchpadScrollsBothWays,
  zoomStepIsCapped,
} from "../../../storybook/harness/wheelPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Wheel",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A notch scrolls up and down, and with Shift sideways.
 */
export const MouseWheel: Story<BoardStoryArgs> = {
  name: "A mouse notch scrolls, Shift sideways",
  play: mouseWheelScrolls,
};

/**
 * Two fingers scroll both ways at once.
 */
export const TouchpadScroll: Story<BoardStoryArgs> = {
  name: "A touchpad scrolls both ways",
  play: touchpadScrollsBothWays,
};

/**
 * Lines count 16 pixels and pages 800.
 */
export const LineAndPage: Story<BoardStoryArgs> = {
  name: "Line and page deltas",
  play: lineAndPageDeltas,
};

/**
 * A notch zooms by one step and a pinch event by at most 1.25.
 */
export const ZoomStep: Story<BoardStoryArgs> = {
  name: "Ctrl and the wheel zoom by a step",
  play: zoomStepIsCapped,
};

/**
 * Mouse and Trackpad read every wheel as that device.
 */
export const Modes: Story<BoardStoryArgs> = {
  name: "Mouse, Trackpad and Auto",
  play: modesReadEveryWheel,
};

/**
 * Values too big to be real keep the view finite and in range.
 */
export const HostileValues: Story<BoardStoryArgs> = {
  name: "Wheel values no device sends",
  play: hostileWheelKeepsTheView,
};
