/**
 * @module
 * Text colors and highlights (#211, ADR-0121), run in both themes: a colored word and highlighted
 * runs on the cards, the highlighted text reading 4.5:1 on its highlight even on a shape filled
 * dark blue; the same zoomed out to 30%, where the canvas draws them; one word highlighted yellow
 * from the editing toolbar and taken back with Ctrl+Z; and a text block and a shape highlighted
 * whole from the block bar, taken back by one Ctrl+Z. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { richTextDrawnByTheScene } from "../../../storybook/harness/farTextPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  colorsOnTheCards,
  highlightAWordAndUndo,
  highlightSelectedBlocks,
} from "../../../storybook/harness/textColorPlays.ts";

/**
 * The rich text board at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Text color",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "rich-text", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A red word and highlights on the cards; a dark blue shape's highlighted words still read.
 */
export const ColorsOnCards: Story<BoardStoryArgs> = {
  name: "Colored and highlighted runs",
  play: colorsOnTheCards,
};

/**
 * The same colors and highlights at 30%, drawn by the canvas rather than the cards.
 */
export const ColorsZoomedOut: Story<BoardStoryArgs> = {
  name: "Colored and highlighted runs zoomed out",
  args: { fixture: "rich-text", count: 0, zoom: 0.3, contextUi: false },
  play: richTextDrawnByTheScene,
};

/**
 * An open text block: "with" selected, Highlight, Yellow, then Ctrl+Z.
 */
export const HighlightAWord: Story<BoardStoryArgs> = {
  name: "Highlight a word yellow, then undo",
  play: highlightAWordAndUndo,
};

/**
 * A text block and a shape selected: Highlight, Light green, then Ctrl+Z.
 */
export const HighlightBlocks: Story<BoardStoryArgs> = {
  name: "Highlight selected blocks' whole text",
  play: highlightSelectedBlocks,
};
