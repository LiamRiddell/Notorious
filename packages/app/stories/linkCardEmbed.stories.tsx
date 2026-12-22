/**
 * @module
 * The video link card shown as an embed (#182, ADR-0270), run in both themes: a 16:9 still with a
 * play glyph and the card's name, with and without a thumbnail, at the smallest and a large size,
 * and beside the cards that are not embeds. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { LinkCardEmbedStory } from "../../../storybook/harness/linkCardEmbedStory.tsx";
import {
  embedsAreSixteenByNine,
  embedsShowAsText,
  notVideosArePlainCards,
} from "../../../storybook/harness/linkCardEmbedPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The cards over a stand-in canvas.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Link card shown as an embed",
  render: () => <LinkCardEmbedStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every embed is 16:9 with one play glyph, and takes no pointer.
 */
export const SixteenByNine: Story<Record<string, never>> = {
  name: "Sixteen by nine",
  play: embedsAreSixteenByNine,
};

/**
 * Thumbnails and titles show as text and data-address pictures.
 */
export const Titles: Story<Record<string, never>> = {
  name: "Titles and thumbnails",
  play: embedsShowAsText,
};

/**
 * A stored embed on a page address, and a video stored as a card, are plain cards.
 */
export const PlainCards: Story<Record<string, never>> = {
  name: "Not a video is a plain card",
  play: notVideosArePlainCards,
};
