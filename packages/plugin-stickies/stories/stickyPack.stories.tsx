/**
 * @module
 * The sticky tool's pack (#150, ADR-0461), run in both themes: the Sticky note flyout open with the
 * sixteen colors and Bulk mode, Pink picked and a small pink sticky placed with a click, selected;
 * and Bulk mode (#655), open with three ideas typed, then adding five
 * medium pink stickies from five lines, and refusing 5,001. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { pinkSticky, stickyPackOpen } from "../../../storybook/harness/stickyPackPlays.ts";
import { bulkModeAdds, bulkModeOpens } from "../../../storybook/harness/bulkModePlays.ts";

/**
 * The small board with the tool rail, at 50%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Sticky/Pack",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 0.5, rail: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The pack open: every color and each size.
 */
export const PackOpen: Story<BoardStoryArgs> = {
  name: "Pack open",
  play: stickyPackOpen,
};

/**
 * Pink, then a click on the board: a small square pink sticky, selected.
 */
export const PinkPlaced: Story<BoardStoryArgs> = {
  name: "Pink, placed",
  // One block on the board, so the sticky has the middle of the window to itself.
  args: { fixture: "single", kind: "note" },
  play: pinkSticky,
};

/**
 * Bulk mode open beside the rail, three ideas typed (#655).
 */
export const BulkMode: Story<BoardStoryArgs> = {
  name: "Bulk mode",
  play: bulkModeOpens,
};

/**
 * Five lines become five medium pink stickies, all selected; 5,001 are refused (#655).
 */
export const BulkModeAdds: Story<BoardStoryArgs> = {
  name: "Bulk mode adds a sticky a line",
  play: bulkModeAdds,
};
