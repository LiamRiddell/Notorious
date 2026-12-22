/**
 * @module
 * The 35% swap for the body of a sticky and of a shape, measured (#1838): the first line of the words
 * the board draws at 34% sits where and as large as the card's at 36%, within one board unit, for a
 * plain word, ten thousand characters, right to left words, an emoji only text, script shaped text
 * and none; and a sticky's shadow is the same on both sides, the card's `box-shadow` held to the
 * layers the board draws, and the board's picture of it held to the opacity those layers give, by the
 * pixel. A shape casts no shadow at either level.
 */
import {
  castsNoShadowAcrossTheSwap,
  fittedBodyHoldsAcrossTheSwap,
  liftHoldsAcrossTheSwap,
} from "../../../storybook/harness/bodyPairPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Kind states, bodies",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "bodies", count: 0, zoom: 0.35 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story that holds the first line of the words of sticky `body-sticky-<name>` across the swap. Each
 * export adds the pixel ratio tag itself, because Storybook reads a story's tags from the file's own
 * text.
 */
function sticky(name: string, label: string): Story<BoardStoryArgs> {
  const id = `body-sticky-${name}`;
  return {
    name: `Sticky, ${label}, body measured`,
    args: { focus: id },
    play: () => fittedBodyHoldsAcrossTheSwap(id, "[data-sticky-text]"),
  };
}

/**
 * A story that holds the first line of the words of shape `body-shape-<name>` across the swap.
 */
function shape(name: string, label: string): Story<BoardStoryArgs> {
  const id = `body-shape-${name}`;
  return {
    name: `Shape, ${label}, body measured`,
    args: { focus: id },
    play: () => fittedBodyHoldsAcrossTheSwap(id, "[data-shape-text]"),
  };
}

export const StickyPlain: Story<BoardStoryArgs> = {
  ...sticky("plain", "plain"),
  tags: ["pixel-ratios"],
};
export const StickyLong: Story<BoardStoryArgs> = {
  ...sticky("long", "10,000 characters"),
  tags: ["pixel-ratios"],
};
export const StickyRtl: Story<BoardStoryArgs> = {
  ...sticky("rtl", "right to left"),
  tags: ["pixel-ratios"],
};
export const StickyEmoji: Story<BoardStoryArgs> = {
  ...sticky("emoji", "emoji only"),
  tags: ["pixel-ratios"],
};
export const StickyScript: Story<BoardStoryArgs> = {
  ...sticky("script", "script shaped"),
  tags: ["pixel-ratios"],
};
export const StickyEmpty: Story<BoardStoryArgs> = {
  ...sticky("empty", "no words"),
  tags: ["pixel-ratios"],
};
export const ShapePlain: Story<BoardStoryArgs> = {
  ...shape("plain", "plain"),
  tags: ["pixel-ratios"],
};
export const ShapeLong: Story<BoardStoryArgs> = {
  ...shape("long", "10,000 characters"),
  tags: ["pixel-ratios"],
};
export const ShapeRtl: Story<BoardStoryArgs> = {
  ...shape("rtl", "right to left"),
  tags: ["pixel-ratios"],
};
export const ShapeEmoji: Story<BoardStoryArgs> = {
  ...shape("emoji", "emoji only"),
  tags: ["pixel-ratios"],
};
export const ShapeScript: Story<BoardStoryArgs> = {
  ...shape("script", "script shaped"),
  tags: ["pixel-ratios"],
};
export const ShapeEmpty: Story<BoardStoryArgs> = {
  ...shape("empty", "no words"),
  tags: ["pixel-ratios"],
};

// The paper's lift: the card's shadow against the board's layers, and the board's picture against
// the opacity of those layers, below and beside the edge.
export const StickyShadow: Story<BoardStoryArgs> = {
  name: "Sticky, shadow measured",
  args: { focus: "body-sticky-plain" },
  play: () => liftHoldsAcrossTheSwap("body-sticky-plain", ".nui-sticky"),
  tags: ["pixel-ratios", "drawn-pixels"],
};
export const StickyEmptyShadow: Story<BoardStoryArgs> = {
  name: "Sticky, no words, shadow measured",
  args: { focus: "body-sticky-empty" },
  play: () => liftHoldsAcrossTheSwap("body-sticky-empty", ".nui-sticky"),
  tags: ["pixel-ratios", "drawn-pixels"],
};
export const ShapeNoShadow: Story<BoardStoryArgs> = {
  name: "Shape, no shadow at either level",
  args: { focus: "body-shape-plain" },
  play: () => castsNoShadowAcrossTheSwap("body-shape-plain"),
  tags: ["pixel-ratios"],
};
