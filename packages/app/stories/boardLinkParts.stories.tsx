/**
 * @module
 * The board link card's parts that need no board around them (board-link.md section 5), in both
 * themes, with Reduced motion as an interaction story: the preview being painted, a card the page
 * has told nothing about, a new sub board's name typed over the card's top, and a preview that
 * arrives without moving anything. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardLinkPartsStory } from "../../../storybook/harness/boardLinkPartsStory.tsx";
import {
  namingIsAFieldOverTheTop,
  previewArrivesAtOnceWhenReduced,
  previewArrivesWithoutShift,
  skeletonHoldsThePlace,
  tileColorsMatchTheBoard,
  unknownSaysSo,
} from "../../../storybook/harness/boardLinkPartsPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The cards over a stand-in canvas.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Blocks/Board link parts",
  render: () => <BoardLinkPartsStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The preview being painted is a skeleton in its final size, with no spinner.
 */
export const PreviewPainting: Story<Record<string, never>> = {
  name: "Preview painting",
  play: skeletonHoldsThePlace,
};

/**
 * A card the page has told nothing about says "A link to another board" and offers nothing.
 */
export const Unknown: Story<Record<string, never>> = {
  name: "Unknown",
  play: unknownSaysSo,
};

/**
 * A new sub board's name is typed in a field over the card's top.
 */
export const Naming: Story<Record<string, never>> = {
  name: "Naming a new sub board",
  play: namingIsAFieldOverTheTop,
};

/**
 * The preview fades in over the skeleton in `duration-swap`, and nothing moves.
 */
export const PreviewArrives: Story<Record<string, never>> = {
  name: "Preview arrives",
  play: previewArrivesWithoutShift,
};

/**
 * Reduced motion: the preview takes its place in one frame.
 */
export const ReducedMotion: Story<Record<string, never>> = {
  name: "Reduced motion",
  play: previewArrivesAtOnceWhenReduced,
};

/**
 * The tiles of the preview are the colors the board draws them in at 34%, in both themes (#1838).
 */
export const TileColors: Story<Record<string, never>> = {
  name: "Tile colors match the board",
  play: tileColorsMatchTheBoard,
};
