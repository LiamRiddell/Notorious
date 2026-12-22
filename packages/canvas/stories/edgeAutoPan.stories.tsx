/**
 * @module
 * Edge auto-pan on the real board in both themes (#1308, #1377): a block's drag, a marquee, a
 * lasso's loop, the text tool's width box, a line's bend handle and a label slid along its line,
 * each held at the right edge of the canvas, scroll the board while the pointer rests there, and
 * what each draws follows the board point under the pointer; a press there that has not traveled
 * scrolls nothing. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  bendScrollsAtEdge,
  labelScrollsAtEdge,
  lassoScrollsAtEdge,
  textWidthScrollsAtEdge,
} from "../../../storybook/harness/edgePanPlays.ts";
import {
  dragHeldAtTheEdgeScrolls,
  marqueeHeldAtTheEdgeScrolls,
  pressNearTheEdgeScrollsNothing,
  resizeHeldAtTheEdgeScrolls,
} from "../../../storybook/harness/edgeDragPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board, which the lasso and the text tool draw over.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Edge auto-pan",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A lasso's loop held at the right edge scrolls the board and grows with it.
 */
export const LassoAtEdge: Story<BoardStoryArgs> = {
  name: "Lasso held at the edge",
  play: () => lassoScrollsAtEdge(),
};

/**
 * The text tool's width box held at the right edge widens as the board scrolls, and follows a zoom.
 */
export const TextWidthAtEdge: Story<BoardStoryArgs> = {
  name: "Text width held at the edge",
  play: () => textWidthScrollsAtEdge(),
};

/**
 * The curved sheet: the middle handle of the line between Hub and Mover held at the right edge
 * scrolls the board, and the waypoint lands past where the view first ended.
 */
export const BendAtEdge: Story<BoardStoryArgs> = {
  name: "Bend handle held at the edge",
  args: { fixture: "curved", count: 0 },
  play: () => bendScrollsAtEdge(),
};

/**
 * The connector labels board: the short line's label held at the right edge scrolls the board.
 */
export const LabelAtEdge: Story<BoardStoryArgs> = {
  name: "Label held at the edge",
  args: { fixture: "line-labels", count: 0 },
  play: () => labelScrollsAtEdge(),
};

/**
 * One block of each kind: the sticky dragged to the right edge and held scrolls the board and
 * lands under the pointer (#1377).
 */
export const DragAtEdge: Story<BoardStoryArgs> = {
  name: "A drag held at the edge",
  args: { fixture: "per-kind", count: 0 },
  play: dragHeldAtTheEdgeScrolls,
};

/**
 * One block of each kind: the frame's resize handle dragged to the right edge and held scrolls the
 * board and the frame grows with it (#1308).
 */
export const ResizeAtEdge: Story<BoardStoryArgs> = {
  name: "A resize held at the edge",
  args: { fixture: "per-kind", count: 0 },
  play: resizeHeldAtTheEdgeScrolls,
};

/**
 * One block of each kind: a marquee held at the right edge scrolls the board and takes what it
 * reaches (#1377).
 */
export const MarqueeAtEdge: Story<BoardStoryArgs> = {
  name: "A marquee held at the edge",
  args: { fixture: "per-kind", count: 0 },
  play: marqueeHeldAtTheEdgeScrolls,
};

/**
 * One block of each kind: a press near the edge that has not traveled scrolls nothing (#1377).
 */
export const PressAtEdge: Story<BoardStoryArgs> = {
  name: "A press near the edge",
  args: { fixture: "per-kind", count: 0 },
  play: pressNearTheEdgeScrollsNothing,
};
