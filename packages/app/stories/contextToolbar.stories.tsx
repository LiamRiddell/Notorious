/**
 * @module
 * The context toolbar on the real board (#178), run in both themes: a click on a note, a sticky
 * or a frame shows it 16 pixels above the block, centered; a drag hides it at once and it comes
 * back 150 to 300 ms after the release; Escape mid-drag keeps it hidden until the cancel lands;
 * a click on the empty board takes it away; and on the 10,000 block board a pan or a zoom never
 * draws it in React. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { MAX_GENERATED_BLOCKS } from "../../../storybook/harness/fixtures/baseBoards.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { panDrawsNoToolbar, toolbarLifecycle } from "../../../storybook/harness/toolbarPlays.ts";

/**
 * One block at 100% with the context toolbar and the menu drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Lifecycle",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A note: its toolbar above it, hidden while it is dragged, back after.
 */
export const Note: Story<BoardStoryArgs> = {
  name: "Note",
  play: () => toolbarLifecycle("kind-note"),
};

/**
 * A sticky: the same life, with only More on its toolbar until its style commands land.
 */
export const Sticky: Story<BoardStoryArgs> = {
  name: "Sticky",
  args: { kind: "sticky" },
  play: () => toolbarLifecycle("kind-sticky"),
};

/**
 * A frame: its toolbar above its name.
 */
export const Frame: Story<BoardStoryArgs> = {
  name: "Frame",
  args: { kind: "frame" },
  play: () => toolbarLifecycle("kind-frame"),
};

/**
 * The 10,000 block board: a pan or a zoom with one block selected draws the toolbar in React not
 * once.
 */
export const LargestBoard: Story<BoardStoryArgs> = {
  name: "Large board, 10,000 blocks",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, zoom: 0 },
  play: panDrawsNoToolbar,
};
