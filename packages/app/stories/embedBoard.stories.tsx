/**
 * @module
 * The embed layer on a board (#182, ADR-0259, ADR-0270), run in both themes in a real browser:
 * the app's own layer plays a video link card in one sandboxed frame and puts it away when the
 * card is panned off the screen or zoomed too small, however the camera moves. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { EmbedBoardStory } from "../../../storybook/harness/embedBoardStory.tsx";
import {
  hostileCameraRemovesFrame,
  panOffRemovesFrame,
  partlyOnScreenKeepsFrame,
  zoomOutRemovesFrame,
} from "../../../storybook/harness/embedBoardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The real embed layer over a stand-in board.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Embed on a board",
  render: () => <EmbedBoardStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Panning the active embed wholly off the screen removes its frame.
 */
export const PanOffRemovesFrame: Story<Record<string, never>> = {
  name: "Panning off screen removes the frame",
  play: panOffRemovesFrame,
};

/**
 * A card still partly on the screen keeps its frame; the last of it going removes it.
 */
export const PartlyOnScreenKeepsFrame: Story<Record<string, never>> = {
  name: "Partly on screen keeps the frame",
  play: partlyOnScreenKeepsFrame,
};

/**
 * Zooming out until the card is under 200 pixels wide removes its frame.
 */
export const ZoomOutRemovesFrame: Story<Record<string, never>> = {
  name: "Zooming out removes the frame",
  play: zoomOutRemovesFrame,
};

/**
 * A camera that is not a camera removes the frame.
 */
export const HostileCameraRemovesFrame: Story<Record<string, never>> = {
  name: "A camera that is not a camera removes the frame",
  play: hostileCameraRemovesFrame,
};
