/**
 * @module
 * The 35% swap with the titles that break a header if the swap treats them differently (#1838):
 * ten thousand characters, right to left words, an emoji only title and no title, each on a frame
 * and on a note. For each, the header drawn at 34% and at 36% has the same height, radius, type
 * size and icon within one pixel, or no header at either, at every pixel ratio.
 */
import { pairHoldsWithinAPixel } from "../../../storybook/harness/kindStatePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Kind states, odd titles",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "titles", count: 0, zoom: 0.35 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story that plays the pair on block `id`. Each export adds the pixel ratio tag itself, because
 * Storybook reads a story's tags from the file's own text.
 */
function pair(id: string, name: string): Story<BoardStoryArgs> {
  return { name, play: () => pairHoldsWithinAPixel(id) };
}

export const FrameLong: Story<BoardStoryArgs> = {
  ...pair("title-frame-long", "Frame, 10,000 characters, pair measured"),
  tags: ["pixel-ratios"],
};
export const FrameRtl: Story<BoardStoryArgs> = {
  ...pair("title-frame-rtl", "Frame, right to left, pair measured"),
  tags: ["pixel-ratios"],
};
export const FrameEmoji: Story<BoardStoryArgs> = {
  ...pair("title-frame-emoji", "Frame, emoji only, pair measured"),
  tags: ["pixel-ratios"],
};
export const FrameEmpty: Story<BoardStoryArgs> = {
  ...pair("title-frame-empty", "Frame, no title, pair measured"),
  tags: ["pixel-ratios"],
};
export const NoteLong: Story<BoardStoryArgs> = {
  ...pair("title-note-long", "Note, 10,000 characters, pair measured"),
  tags: ["pixel-ratios"],
};
export const NoteRtl: Story<BoardStoryArgs> = {
  ...pair("title-note-rtl", "Note, right to left, pair measured"),
  tags: ["pixel-ratios"],
};
export const NoteEmoji: Story<BoardStoryArgs> = {
  ...pair("title-note-emoji", "Note, emoji only, pair measured"),
  tags: ["pixel-ratios"],
};
export const NoteEmpty: Story<BoardStoryArgs> = {
  ...pair("title-note-empty", "Note, no title, pair measured"),
  tags: ["pixel-ratios"],
};
