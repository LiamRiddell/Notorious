/**
 * @module
 * The board's minimap with a sticky circled by the pen and a block of text (#4115), in both
 * themes: each is drawn as a light outline of its box over the other blocks, so the circled sticky
 * stays in view and text is not a black bar. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { MinimapAnnotatedStory } from "../../../storybook/harness/minimapAnnotatedStory.tsx";
import { minimapCircledSticky } from "../../../storybook/harness/minimapPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The minimap of the annotated board.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Board/Minimap pen and text",
  render: () => <MinimapAnnotatedStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky circled with the pen: its paper is still on the map under the circle's outline.
 */
export const PenAndText: Story<Record<string, never>> = {
  name: "Pen drawing and text",
  play: minimapCircledSticky,
};
