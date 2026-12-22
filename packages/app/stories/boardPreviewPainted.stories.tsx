/**
 * @module
 * A board's preview picture as the app paints it (#1227, ADR-0264), run in both themes: the
 * Packing board's "To buy" note painted with Solve's results, its syntax colors, its icon and its
 * Total, as its card draws them, and shown as a board opens on it. Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
import { paintedHoldsResults } from "../../../storybook/harness/boardPreviewPlays.ts";
import { PaintedPreviewStory } from "../../../storybook/harness/paintedPreviewStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The painted picture over a stand-in canvas.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Painted preview",
  render: () => <PaintedPreviewStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The note's results are in the picture, at the right of its lines, with its Total under them.
 */
export const WithResults: Story<Record<string, never>> = {
  name: "Notes painted with their results",
  play: paintedHoldsResults,
};
