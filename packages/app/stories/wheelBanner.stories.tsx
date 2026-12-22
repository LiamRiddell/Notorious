/**
 * @module
 * The scroll wheel's one-time banner (#2664, design specification 4.18.7), in both themes: it
 * offers Pan and Zoom on a sliding control and Done, and asks once; Done, Enter or the close
 * button ends it for good. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { WheelBannerStory } from "../../../storybook/harness/wheelBannerStory.tsx";
import {
  wheelBannerAsksOnce,
  wheelBannerDismisses,
  wheelBannerEnterConfirms,
  wheelBannerWaits,
} from "../../../storybook/harness/wheelChoicePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The banner over the board's ground.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Scroll wheel banner",
  render: () => <WheelBannerStory />,
};

export default meta;

/**
 * The banner, answered with a choice.
 */
export const AsksOnce: Story<Record<string, never>> = {
  name: "The banner asks once",
  play: wheelBannerAsksOnce,
};

/**
 * Enter on the control confirms.
 */
export const EnterConfirms: Story<Record<string, never>> = {
  name: "Enter confirms the choice",
  play: wheelBannerEnterConfirms,
};

/**
 * The close button ends the question.
 */
export const Dismisses: Story<Record<string, never>> = {
  name: "The close button ends the question",
  play: wheelBannerDismisses,
};

/**
 * The banner as it first appears, before any answer.
 */
export const WaitsForAnswer: Story<Record<string, never>> = {
  name: "The banner waits for an answer",
  play: wheelBannerWaits,
};
