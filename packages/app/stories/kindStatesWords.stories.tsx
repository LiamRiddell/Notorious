/**
 * @module
 * The 35% swap for the words of a text block, a note and a mind map's root, measured (#1838): the
 * first line the board draws at 34% sits where and as large as the card's at 36%, within one board
 * unit, for a plain word, ten thousand characters, right to left words, an emoji only text, script
 * shaped text, and for a note none. A text block with no words is left out: its card shows the prompt
 * "Type something" at 36% and the board draws nothing at 34% (open question 87). A sticky's and a shape's words are `Blocks/Kind states, bodies`.
 */
import { fittedBodyHoldsAcrossTheSwap } from "../../../storybook/harness/bodyPairPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Kind states, words",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "words", count: 0, zoom: 0.35 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story that holds the first line of the words of text block `word-text-<name>` across the swap.
 * Each export adds the pixel ratio tag itself, because Storybook reads a story's tags from the
 * file's own text.
 */
function text(name: string, label: string): Story<BoardStoryArgs> {
  const id = `word-text-${name}`;
  return {
    name: `Text, ${label}, words measured`,
    args: { focus: id },
    play: () => fittedBodyHoldsAcrossTheSwap(id, ".nui-text-block"),
  };
}

/**
 * A story that holds the first line of the words of note `word-note-<name>` across the swap.
 */
function note(name: string, label: string): Story<BoardStoryArgs> {
  const id = `word-note-${name}`;
  return {
    name: `Note, ${label}, words measured`,
    args: { focus: id },
    play: () => fittedBodyHoldsAcrossTheSwap(id, ".nui-note"),
  };
}

export const TextPlain: Story<BoardStoryArgs> = {
  ...text("plain", "plain"),
  tags: ["pixel-ratios"],
};
export const TextLong: Story<BoardStoryArgs> = {
  ...text("long", "10,000 characters"),
  tags: ["pixel-ratios"],
};
export const TextRtl: Story<BoardStoryArgs> = {
  ...text("rtl", "right to left"),
  tags: ["pixel-ratios"],
};
export const TextEmoji: Story<BoardStoryArgs> = {
  ...text("emoji", "emoji only"),
  tags: ["pixel-ratios"],
};
export const TextScript: Story<BoardStoryArgs> = {
  ...text("script", "script shaped"),
  tags: ["pixel-ratios"],
};
export const NotePlain: Story<BoardStoryArgs> = {
  ...note("plain", "plain"),
  tags: ["pixel-ratios"],
};
export const NoteLong: Story<BoardStoryArgs> = {
  ...note("long", "10,000 characters"),
  tags: ["pixel-ratios"],
};
export const NoteRtl: Story<BoardStoryArgs> = {
  ...note("rtl", "right to left"),
  tags: ["pixel-ratios"],
};
export const NoteEmoji: Story<BoardStoryArgs> = {
  ...note("emoji", "emoji only"),
  tags: ["pixel-ratios"],
};
export const NoteScript: Story<BoardStoryArgs> = {
  ...note("script", "script shaped"),
  tags: ["pixel-ratios"],
};
export const NoteEmpty: Story<BoardStoryArgs> = {
  ...note("empty", "no words"),
  tags: ["pixel-ratios"],
};

// A mind map's root is a shape, so its words are held as a shape's are, on the mind map board.
export const MindMapRoot: Story<BoardStoryArgs> = {
  name: "Mind map root, words measured",
  args: { fixture: "mind-map-root", zoom: 0.35 },
  play: () => fittedBodyHoldsAcrossTheSwap("map-root", "[data-shape-text]"),
  tags: ["pixel-ratios"],
};
