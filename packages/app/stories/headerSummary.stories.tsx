/**
 * @module
 * The block header's summary slot (design specification §3.4, #1742), in both themes: a note's Total
 * after its title in `text-mono-small` and `muted-foreground`, gone with its gap when Solve worked
 * none out, held to half the title's room with an ellipsis of its own, and absent from the chip.
 */
import {
  chipShowsNoSummary,
  longTotalEndsInItsOwnEllipsis,
  noteHeaderShowsItsTotal,
} from "../../../storybook/harness/headerSummaryPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Header summary",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const NoteTotal: Story<BoardStoryArgs> = {
  name: "A note's Total after its title",
  play: noteHeaderShowsItsTotal,
};

export const LongTotal: Story<BoardStoryArgs> = {
  name: "A long Total ends in its own ellipsis",
  play: longTotalEndsInItsOwnEllipsis,
};

export const ChipNoSummary: Story<BoardStoryArgs> = {
  name: "The chip shows no summary",
  play: chipShowsNoSummary,
};
