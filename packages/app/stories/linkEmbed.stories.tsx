/**
 * @module
 * A link card shown as an embed on a board (#182, ADR-0270), run in both themes: a video address
 * pasted is an embed only while Link previews is on, View as on the card's bar shows a video as an
 * embed or a card, a press on the play glyph plays it, and resizing it keeps it 16:9. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  glyphPlaysTheEmbed,
  pasteIsAnEmbedWhenPreviewsAreOn,
  resizeKeepsSixteenByNine,
  viewAsFromTheBar,
} from "../../../storybook/harness/linkEmbedPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/LinkCard embed",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Paste a video address with Link previews on and off.
 */
export const PasteEmbeds: Story<BoardStoryArgs> = {
  name: "Paste is an embed with previews on",
  // Zoomed out so there is room on the board for the cards, clear of what is there (#1114).
  args: { zoom: 0.6 },
  // Its context toolbar settles above the selection in some runs and below it in others, so its
  // picture is not compared (#1413, #1386, ADR-0020).
  tags: ["unsteady-picture"],
  play: pasteIsAnEmbedWhenPreviewsAreOn,
};

/**
 * View as on the card's bar.
 */
export const ViewAs: Story<BoardStoryArgs> = {
  name: "View as",
  // Zoomed out so the pasted card has room clear of the others (#1114).
  args: { zoom: 0.6 },
  play: viewAsFromTheBar,
};

/**
 * The play glyph plays the embed; the rest of the card selects it.
 */
export const PlayGlyph: Story<BoardStoryArgs> = {
  name: "Play glyph",
  play: glyphPlaysTheEmbed,
};

/**
 * Resizing an embed keeps it 16:9.
 */
export const ResizeKeepsRatio: Story<BoardStoryArgs> = {
  name: "Resizing keeps 16:9",
  play: resizeKeepsSixteenByNine,
};
