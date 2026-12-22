/**
 * @module
 * The kit's disabled parts under the More contrast setting (#3071), in both themes: a checkbox and
 * a radio choice's label, a slider's captions, and a tool flyout's tile and row and a context
 * toolbar's step are dimmed to `opacity-disabled` and not told from an enabled one by color alone.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { DisabledPartsStory } from "../../../storybook/harness/disabledPartsStory.tsx";
import {
  dimsDisabledParts,
  labeledCheckboxReachesTarget,
} from "../../../storybook/harness/moreContrastPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Each part enabled and disabled on a card.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "App/More contrast disabled parts",
  render: () => <DisabledPartsStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A disabled and an enabled part of each kind: the disabled ones are dimmed. WCAG exempts a disabled
 * component from its contrast minimum and the dimming is the cue under test, so the check of color
 * contrast stands aside for this one story, as it does for the inactive title bar.
 */
export const Dimmed: Story<Record<string, never>> = {
  name: "Disabled parts, dimmed",
  parameters: {
    layout: "fullscreen",
    a11y: { config: { rules: [{ id: "color-contrast", enabled: false }] } },
  },
  play: async (context: PlayContext<Record<string, never>>) => {
    await dimsDisabledParts(context.canvasElement.ownerDocument);
    await labeledCheckboxReachesTarget(context.canvasElement.ownerDocument);
  },
};
