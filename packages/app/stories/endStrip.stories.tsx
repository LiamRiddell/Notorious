/**
 * @module
 * The canvas end strip (agent chat step 3, docs/features/agent-chat.md section 7.6) around the
 * board, in both themes: the strip held beside the board's card, the card as it looks mid dock with
 * its end edge clipped, both in the mirrored language, and the 10,000 block board docked and
 * undocked, each resizing the renderer exactly once, as `deno task storybook:perf --dock` does
 * while the board pans. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  cardBesideTheStrip,
  cardClipped,
  dockAndUndockResizeOnce,
  toolbarBesideTheStrip,
} from "../../../storybook/harness/endStripPlays.ts";
import {
  EndStripStory,
  type EndStripStoryArgs,
  STORY_STRIP_WIDTH,
} from "../../../storybook/harness/endStripStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<EndStripStoryArgs> = {
  title: "App/End strip",
  render: (args) => <EndStripStory {...args} />,
  args: { mode: "docked", width: STORY_STRIP_WIDTH },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The strip held: the card is narrower by the strip, nothing is clipped, and the board is drawn in
 * the room that is left.
 */
export const Docked: Story<EndStripStoryArgs> = {
  name: "Strip held beside the board's card",
  play: () => cardBesideTheStrip(STORY_STRIP_WIDTH),
};

/**
 * The card mid dock: its end edge clipped, the renderer still its full width under the clip.
 */
export const Clipped: Story<EndStripStoryArgs> = {
  name: "Card clipped at its end edge",
  args: { mode: "clipped" },
  play: () => cardClipped(STORY_STRIP_WIDTH),
};

/**
 * The context toolbar on the 10,000 block board with the strip held: a pan or a zoom draws it in
 * React not once, and `deno task storybook:perf --dock` reads its placement here.
 */
export const ToolbarWithTheStripHeld: Story<EndStripStoryArgs> = {
  name: "Toolbar with the strip held",
  args: { mode: "toolbar-open" },
  play: () => toolbarBesideTheStrip(STORY_STRIP_WIDTH),
};

/**
 * The same board and toolbar in the same dock with no strip held, so the toolbar's placement is
 * read apart from the strip: what the dock around the board costs it, and what the strip adds.
 */
export const ToolbarInTheDock: Story<EndStripStoryArgs> = {
  name: "Toolbar in the dock, strip closed",
  args: { mode: "toolbar-open", width: 0 },
  play: () => toolbarBesideTheStrip(0),
};

/**
 * Around the 10,000 block board: docked and undocked, the renderer resized once each. `deno task
 * storybook:perf --dock` pans the board while it does this and holds the frames to
 * `chat.dock.fps`.
 */
export const OverTheBoard: Story<EndStripStoryArgs> = {
  name: "Over the 10,000 block board",
  args: { mode: "over-board" },
  play: dockAndUndockResizeOnce,
};
