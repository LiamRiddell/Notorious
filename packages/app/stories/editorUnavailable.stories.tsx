/**
 * @module
 * The notice under a card whose editor could not load (ADR-0167), run in both themes: the
 * read-only card stays readable, a danger strip says editing could not start and that the text is
 * safe, and Try again asks for the editor once more. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { EditorUnavailableStory } from "../../../storybook/harness/editorUnavailableStory.tsx";
import { noticeOffersTryAgain } from "../../../storybook/harness/editorUnavailablePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The notice over a stand-in note card.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "Blocks/Editor unavailable",
  render: () => <EditorUnavailableStory />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The notice, with Try again run once.
 */
export const EditingCouldNotStart: Story<Record<string, never>> = {
  name: "Editing could not start",
  play: noticeOffersTryAgain,
};
