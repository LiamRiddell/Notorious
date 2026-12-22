/**
 * @module
 * Bend handles on a connector (#102, #529, ADR-0198) on the real board in both themes: a
 * selected curved line shows a handle at its middle, dragging it adds a waypoint the line bends
 * through, dragging that waypoint moves it, and two quick presses on it straighten the line again.
 * On an elbowed line the middle of an inner piece is a segment handle: dragging it moves the piece
 * sideways (ADR-0198 addendum). Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  bendAndStraighten,
  moveElbowSegment,
  snapElbowSegment,
} from "../../../storybook/harness/bendPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The curved sheet, fitted, where the line between Hub and Mover is the one that is bent.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Bend a connector",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "curved", count: 0 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Select the line, drag its middle handle out, move the waypoint, then press it twice to remove.
 */
export const BendAndStraighten: Story<BoardStoryArgs> = {
  name: "Bend, move and straighten a line",
  play: () => bendAndStraighten(),
};

/**
 * The elbowed sheet, where dragging the middle piece of the line from one sticky's right side to
 * the left side of another moves that piece sideways and the pieces beside it lengthen or shorten.
 * The camera is pinned at half size on the first sticky, so the gesture lands on the same board
 * points whatever the size of the page (#3628); a fitted sheet gave a different zoom at 1200 by 900
 * and at 1280 by 800, and the 20 and 60 pixel drag then crossed other blocks and rerouted the line.
 */
export const MoveElbowSegment: Story<BoardStoryArgs> = {
  name: "Move a piece of an elbowed line",
  args: { fixture: "elbowed", count: 0, zoom: 0.5, focus: "elbow-right-left-a" },
  play: () => moveElbowSegment(),
};

/**
 * The elbowed sheet, where a piece dragged to within a few pixels of the x of the line's own end
 * snaps onto it, and a guide line is drawn while it holds.
 */
export const SnapElbowSegment: Story<BoardStoryArgs> = {
  name: "Snap a piece of an elbowed line",
  args: { fixture: "elbowed", count: 0 },
  play: () => snapElbowSegment(),
};
