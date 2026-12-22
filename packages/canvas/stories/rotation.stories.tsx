/**
 * @module
 * Turned blocks' stories, in both themes (ADR-0104): a square shape stored turned 45 degrees, hit
 * and taken by a marquee only inside its turned outline, a connector ending on its turned edge,
 * and a text block turned beside it; the rotate handle, a quarter turn with Shift (#97); and a
 * selection of several blocks turned together by its box's handle (#103). Story files import only
 * the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  groupQuarterTurn,
  quarterTurnWithShift,
  turnedBlockHitsItsOutline,
} from "../../../storybook/harness/rotationPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stories' title and full-screen layout, on the rotation board at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Rotation",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "rotation", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A stored turn: a click just outside the turned square's corner takes nothing, inside takes it.
 */
export const Stored: Story<BoardStoryArgs> = {
  name: "Stored",
  play: turnedBlockHitsItsOutline,
};

/**
 * The rotate handle: a quarter turn dragged with Shift held turns the rectangle to 90 degrees.
 */
export const Handle: Story<BoardStoryArgs> = {
  name: "Handle",
  play: quarterTurnWithShift,
};

/**
 * A selection turned together (#103): two shapes and a text block turn, a sticky and a frame stay
 * upright, the frame's sticky goes with it, as one change one Ctrl+Z takes back.
 */
export const Group: Story<BoardStoryArgs> = {
  name: "Group",
  args: { fixture: "rotation-group" },
  play: groupQuarterTurn,
};
