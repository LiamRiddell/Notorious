/**
 * @module
 * Dragging a block kind from the tool rail onto the board (#534, ADR-0214), in both themes. Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { dragStickiesFromTheRail } from "../../../storybook/harness/railDragPlays.ts";
import { enterPlacesAtTheCenter } from "../../../storybook/harness/railKeyboardPlays.ts";
import {
  frameTintsUnderTheGhost,
  viewFollowsTheGhostToTheEdge,
} from "../../../storybook/harness/railDropTargetPlays.ts";
import { ghostLooksRight } from "../../../storybook/harness/railGhostPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * A board with the rail drawn, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Drag from the rail",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, rail: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky dragged from its slot and a pink one from the flyout land where they are let go; one
 * let go over the rail, and one stopped with Escape, add nothing.
 */
export const DragStickies: Story<BoardStoryArgs> = {
  name: "Drag stickies onto the board",
  play: dragStickiesFromTheRail,
};

/**
 * The ghost: the sticky's own size at the board's zoom, dimmed, with the pointer at its middle; the
 * header's chip with a refusing cursor over the rail; flown back and gone after Escape (#1739).
 */
export const GhostLooksRight: Story<BoardStoryArgs> = {
  name: "The ghost under the pointer",
  play: ghostLooksRight,
};

/**
 * A sticky carried over the empty frame tints it; over the rail, or after Escape, the tint is gone
 * and nothing is written (#1739).
 */
export const FrameTintsUnderTheGhost: Story<BoardStoryArgs> = {
  name: "The frame under the ghost is tinted",
  args: { fixture: "frames", count: 0, zoom: 0.5, rail: true },
  play: frameTintsUnderTheGhost,
};

/**
 * A sticky carried within 48 pixels of the board's end edge pans the view toward it; in the middle
 * the view rests (#1739).
 */
export const ViewFollowsTheGhost: Story<BoardStoryArgs> = {
  name: "The view follows the ghost to the edge",
  args: { fixture: "frames", count: 0, zoom: 0.5, rail: true },
  play: viewFollowsTheGhostToTheEdge,
};

/**
 * The keyboard route of the drag: Enter on the sticky's slot adds one selected sticky at the middle
 * of the view in one change, and the first key typed fills it instead of arming a tool (#1739).
 */
export const EnterPlacesAtTheCenter: Story<BoardStoryArgs> = {
  name: "Enter on the rail places at the center",
  args: { fixture: "generated", count: 0, zoom: 1, rail: true },
  play: enterPlacesAtTheCenter,
};
