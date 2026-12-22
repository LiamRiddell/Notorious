/**
 * @module
 * The kit's switch, slider and step dots under the More contrast setting (#2964), in both themes:
 * each pair that marks two states keeps them apart. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { ContrastPartsStory } from "../../../storybook/harness/contrastPartsStory.tsx";
import {
  holdsFocusedPartContrast,
  holdsPartsContrast,
} from "../../../storybook/harness/moreContrastPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The parts on a card.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "App/More contrast parts",
  render: () => <ContrastPartsStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * An off and an on switch, a slider and step dots, each pair of states apart.
 */
export const SwitchSliderAndDots: Story<Record<string, never>> = {
  name: "Switch, slider and step dots",
  play: (context: PlayContext<Record<string, never>>) =>
    holdsPartsContrast(context.canvasElement.ownerDocument),
};

/**
 * The off switch under keyboard focus: its ring is the stepped ring color.
 */
export const SwitchFocused: Story<Record<string, never>> = {
  name: "Switch, focused",
  play: (context: PlayContext<Record<string, never>>) =>
    holdsFocusedPartContrast(context.canvasElement.ownerDocument, ".nui-switch", "the switch"),
};

/**
 * The slider under keyboard focus: its ring is the stepped ring color.
 */
export const SliderFocused: Story<Record<string, never>> = {
  name: "Slider, focused",
  play: (context: PlayContext<Record<string, never>>) =>
    holdsFocusedPartContrast(context.canvasElement.ownerDocument, ".nui-slider", "the slider"),
};
