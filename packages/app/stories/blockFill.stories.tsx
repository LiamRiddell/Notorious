/**
 * @module
 * A block's fill from its context toolbar (#215), run in both themes on the fills board: the Fill
 * item's popover left open over a note, a shape and a frame, and a frame holding a sticky set
 * light blue at 50%, loaded again and undone. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { fillPopoverOpen, frameLightBlueAtHalf } from "../../../storybook/harness/fillPlays.ts";

/**
 * The fills board at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Fill",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "fills", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A note's Fill popover: No color, the palette and the Opacity slider at 100%.
 */
export const NoteFill: Story<BoardStoryArgs> = {
  name: "Note's fill",
  play: fillPopoverOpen("fill-note"),
};

/**
 * A shape's Fill popover, the same item as the note's.
 */
export const ShapeFill: Story<BoardStoryArgs> = {
  name: "Shape's fill",
  play: fillPopoverOpen("fill-shape"),
};

/**
 * A frame's Fill popover, now with its Opacity slider.
 */
export const FrameFill: Story<BoardStoryArgs> = {
  name: "Frame's fill",
  play: fillPopoverOpen("fill-frame"),
};

/**
 * A frame holding a sticky set light blue at 50%: two changes, drawn under the sticky, kept when
 * the board loads again, and undone.
 */
export const FrameLightBlueAtHalf: Story<BoardStoryArgs> = {
  name: "Frame light blue at 50%",
  play: frameLightBlueAtHalf,
};
