/**
 * @module
 * Block styles as the board draws them (#213), in both themes: a note for each border style
 * (solid, dashed and dotted; a sticky and a frame take no border, as in the reference whiteboard),
 * notes filled at 0%, 50% and 100%, a note in a custom color, stickies in two of their sixteen
 * colors, frames in a palette color and a custom one, and a note with no style beside them. The
 * plays read the canvas's own pixels against each color's token in the theme shown, apply a style
 * through the board as an agent would, and check the canvas below 35% and the kit's cards above it
 * draw one color. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  CANVAS_ZOOM,
  sameColorsAcrossTheCardZoom,
  styleAppliedThroughTheBoard,
  stylesDrawnAsStored,
} from "../../../storybook/harness/stylePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stories' title and full-screen layout.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Styles",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "styles", count: 0, zoom: CANVAS_ZOOM },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every style drawn as stored, checked pixel by pixel against the theme's tokens.
 */
export const EveryStyle: Story<BoardStoryArgs> = {
  name: "Every style",
  play: stylesDrawnAsStored,
};

/**
 * A style applied through the board and reset again, drawn at once each time.
 */
export const AppliedThroughTheBoard: Story<BoardStoryArgs> = {
  name: "Applied through the board",
  play: styleAppliedThroughTheBoard,
};

/**
 * The same colors at 34%, drawn by the canvas, and at 36%, drawn by the kit's cards.
 */
export const AcrossTheCardZoom: Story<BoardStoryArgs> = {
  name: "Across the card zoom",
  args: { zoom: 1 },
  play: sameColorsAcrossTheCardZoom,
};

/**
 * The styles board at 100%, the kit's cards in their styles.
 */
export const AsCards: Story<BoardStoryArgs> = {
  name: "As cards",
  args: { zoom: 1 },
};
