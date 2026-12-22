/**
 * @module
 * Content landing in a skeleton moves nothing (#3450, design specification 4.11.4), in both themes
 * like every story and again with motion reduced: a board link card's picture, a link card's
 * picture, a Home card's picture and a panel's rows, each read before and after. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { LayoutShiftStory } from "../../../storybook/harness/layoutShiftStory.tsx";
import {
  contentLandsWithoutMoving,
  contentLandsWithoutMovingReduced,
} from "../../../storybook/harness/layoutShiftPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<Record<string, never>> = {
  title: "App/Layout shift",
  render: () => <LayoutShiftStory />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The rectangle of every card and of the box its skeleton holds is the same once the picture or the
 * rows have landed.
 */
export const ContentLandsInPlace: Story<Record<string, never>> = {
  name: "Content lands in its skeleton's box",
  play: contentLandsWithoutMoving,
};

/**
 * The same with motion reduced: the content lands in one frame.
 */
export const ContentLandsInPlaceReduced: Story<Record<string, never>> = {
  name: "Content lands in its skeleton's box, motion reduced",
  play: contentLandsWithoutMovingReduced,
};
