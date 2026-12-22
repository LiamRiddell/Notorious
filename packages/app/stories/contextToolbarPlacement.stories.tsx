/**
 * @module
 * Where the context toolbar sits (#178), run in both themes with the tool rail drawn: a block
 * panned across every edge and corner of the canvas keeps its toolbar inside the canvas and off
 * the rail, near the top the toolbar goes below, and over a frame taller than the canvas it is
 * pinned 8 pixels down; after a zoom comes to rest, a move by someone else carries the toolbar
 * without hiding it. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  toolbarStaysOnTheCanvas,
  zoomAtRestKeepsToolbar,
} from "../../../storybook/harness/toolbarPlays.ts";

/**
 * One block at 100% with the rail, the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Placement",
  render: (args) => <BoardStory {...args} />,
  args: {
    fixture: "single",
    kind: "sticky",
    count: 0,
    zoom: 1,
    contextUi: true,
    rail: true,
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky panned across each edge and corner.
 */
export const StickyAtTheEdges: Story<BoardStoryArgs> = {
  name: "Sticky at the edges",
  play: () => toolbarStaysOnTheCanvas("kind-sticky", false),
};

/**
 * A frame panned across each edge and corner, its name inside the selection, and pinned over
 * the canvas at 400%, where it is taller than the canvas.
 */
export const FrameAtTheEdges: Story<BoardStoryArgs> = {
  name: "Frame at the edges",
  args: { kind: "frame" },
  play: () => toolbarStaysOnTheCanvas("kind-frame", true),
};

/**
 * A note zoomed out and left at rest: a move by someone else carries the toolbar along without
 * hiding it, as the zoom's last frame was drawn and told when it happened.
 */
export const AfterAZoom: Story<BoardStoryArgs> = {
  name: "Note after a zoom",
  args: { kind: "note" },
  play: () => zoomAtRestKeepsToolbar("kind-note"),
};
