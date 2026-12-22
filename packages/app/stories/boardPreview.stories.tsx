/**
 * @module
 * The board's cached preview picture while it opens (#160, ADR-0264), run in both themes: shown
 * under the Loading pill, fading out once the blocks are on the canvas, and absent for a board
 * with no preview. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  BoardPreviewStory,
  type BoardPreviewStoryArgs,
} from "../../../storybook/harness/boardPreviewStory.tsx";
import {
  nothingWithoutPreview,
  pictureFades,
  pictureIsInert,
  pillOverPicture,
} from "../../../storybook/harness/boardPreviewPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The preview over a stand-in canvas.
 */
const meta: StoryMeta<BoardPreviewStoryArgs> = {
  title: "Board/Opening preview",
  render: (args) => <BoardPreviewStory {...args} />,
  args: { mode: "shown" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The cached picture, drawn where the board opens.
 */
export const Shown: Story<BoardPreviewStoryArgs> = {
  name: "Cached picture",
  play: pictureIsInert,
};

/**
 * The picture fading out over 150 ms once the board's blocks are on the canvas.
 */
export const Fading: Story<BoardPreviewStoryArgs> = {
  name: "Fading out",
  args: { mode: "fading" },
  play: pictureFades,
};

/**
 * A board with no preview cached: the canvas as before.
 */
export const None: Story<BoardPreviewStoryArgs> = {
  name: "No preview cached",
  args: { mode: "none" },
  play: nothingWithoutPreview,
};

/**
 * A slow load: the picture with the Loading pill over it.
 */
export const WithPill: Story<BoardPreviewStoryArgs> = {
  name: "Under the Loading pill",
  args: { mode: "shown", pill: true },
  play: pillOverPicture,
};
