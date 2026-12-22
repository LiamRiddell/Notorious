/**
 * @module
 * The scroll wheel's choice (#2664, design specification 4.18.7), in both themes: a mouse notch
 * pans the board by default and zooms it once Zooms is chosen, with Shift panning sideways and a
 * touchpad's scroll panning in both. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  wheelPansByDefault,
  wheelZoomsWhenChosen,
} from "../../../storybook/harness/wheelChoicePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The colored board the wheel turns on.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Scroll wheel",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1 },
};

export default meta;

/**
 * Pans the board: a mouse notch moves the view and never zooms.
 */
export const PansByDefault: Story<BoardStoryArgs> = {
  name: "A mouse wheel pans by default",
  play: wheelPansByDefault,
};

/**
 * Zooms the board: a notch zooms at the pointer, Shift pans sideways, a touchpad pans.
 */
export const ZoomsWhenChosen: Story<BoardStoryArgs> = {
  name: "A mouse wheel zooms when chosen",
  play: wheelZoomsWhenChosen,
};
