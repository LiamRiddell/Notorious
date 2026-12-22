/**
 * @module
 * The style popover's slider step dots under the More contrast setting (#3291, follow-up of
 * #2964), in both themes: the dots not yet reached rest in `border-more`, read from their computed
 * colors against the card. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { StepDotsPopoverStory } from "../../../storybook/harness/contrastPartsStory.tsx";
import { holdsPopoverStepDotsContrast } from "../../../storybook/harness/moreContrastPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The popover with its Thickness and Opacity sliders.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "App/More contrast popover",
  render: () => <StepDotsPopoverStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The step dots with the setting on: reached dots in the fill, the rest in `border-more`.
 */
export const StepDots: Story<Record<string, never>> = {
  name: "Style popover step dots",
  play: (context: PlayContext<Record<string, never>>) =>
    holdsPopoverStepDotsContrast(context.canvasElement.ownerDocument),
};
