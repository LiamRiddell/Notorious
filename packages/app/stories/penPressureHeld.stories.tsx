/**
 * @module
 * The pen's Pressure row the MVP holds back (ADR-0421), run in both themes: the preset editor has
 * the colors, the thicknesses and Done, and no Pressure row. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { pressureHeld } from "../../../storybook/harness/penPresetPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { HeldFeatures } from "./heldFeatures.tsx";

/**
 * The pen board with the rail, drawn with every held feature held back.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Pen Pressure, held back",
  render: (args) => (
    <HeldFeatures publicBuild>
      <BoardStory {...args} />
    </HeldFeatures>
  ),
  args: { fixture: "drawings", count: 0, zoom: 1, rail: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The preset editor without the Pressure row.
 */
export const PressureHeld: Story<BoardStoryArgs> = {
  name: "The Pressure row held back",
  play: pressureHeld,
};
