/**
 * @module
 * The video link card with its provider's title and thumbnail (#182, ADR-0268), run in both
 * themes beside the plain card. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { LinkCardPreviewStory } from "../../../storybook/harness/linkCardPreviewStory.tsx";
import { previewsShowAsText } from "../../../storybook/harness/linkCardPreviewPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The cards over a stand-in canvas.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Link card with a video preview",
  render: () => <LinkCardPreviewStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Thumbnail and title, a script-shaped title, a title alone, the card's own title and the plain
 * card.
 */
export const Previews: Story<Record<string, never>> = {
  name: "Previews",
  play: previewsShowAsText,
};
