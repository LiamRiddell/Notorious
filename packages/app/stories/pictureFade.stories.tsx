/**
 * @module
 * An image's picture arriving (#160, ADR-0265), run in both themes: the placeholder at the block's
 * size, the picture fading in over 150 ms for a card that waited, and a picture ready from the
 * start shown whole at once. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  PictureFadeStory,
  type PictureFadeStoryArgs,
} from "../../../storybook/harness/pictureFadeStory.tsx";
import {
  pictureFadesInWhenItArrives,
  placeholderHasTheBlocksSize,
  readyPictureShowsAtOnce,
} from "../../../storybook/harness/pictureFadePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The image card over a stand-in canvas.
 */
const meta: StoryMeta<PictureFadeStoryArgs> = {
  title: "Blocks/Image/Picture arriving",
  render: (args) => <PictureFadeStory {...args} />,
  args: { mode: "waiting" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The picture still being read: a placeholder the block's size.
 */
export const Waiting: Story<PictureFadeStoryArgs> = {
  name: "Waiting",
  play: placeholderHasTheBlocksSize,
};

/**
 * The picture arrives: it fades in over the placeholder.
 */
export const Arrives: Story<PictureFadeStoryArgs> = {
  name: "Arrives",
  args: { mode: "arrives" },
  play: pictureFadesInWhenItArrives,
};

/**
 * A card drawn with its picture ready shows it at once.
 */
export const Ready: Story<PictureFadeStoryArgs> = {
  name: "Ready from the start",
  args: { mode: "ready" },
  play: readyPictureShowsAtOnce,
};
