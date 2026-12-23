/**
 * @module
 * Blocks added from the keyboard (#4086), in both themes: eight stickies one after the other,
 * each in a free place wholly in view and clear of the tool rail and the floating parts, right of
 * the last where that fits. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { eightStickiesStayInTheClear } from "../../../storybook/harness/keyboardPlacePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * A board with one empty frame, the rail and the board's floating chrome, at 93%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Keyboard add",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", count: 0, zoom: 0.93, rail: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Eight stickies from the rail's Enter at 93%: the first ones in the free room beside the rail
 * and the minimap, the rest with the view following them, never under the rail.
 */
export const EightStickies: Story<BoardStoryArgs> = {
  name: "Eight stickies stay clear of the chrome",
  play: eightStickiesStayInTheClear,
};

/**
 * The same eight at 50%, where all of them have room in view.
 */
export const EightStickiesZoomedOut: Story<BoardStoryArgs> = {
  name: "Eight stickies with room to spare",
  args: { fixture: "frames", count: 0, zoom: 0.5, rail: true, chrome: true },
  play: eightStickiesStayInTheClear,
};
