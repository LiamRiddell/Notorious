/**
 * @module
 * Pasting text from other apps (#193), in both themes, with a clipboard of the story's own in
 * place of the system's: Markdown pasted at the pointer as one note titled by its heading, an
 * address as a note titled with its host, and HTML read as text with nothing in it run. Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { pasteTextFromAnotherApp } from "../../../storybook/harness/clipboardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The copies board at 50%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/PasteText",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "copies", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Markdown, an address and HTML pasted from another app.
 */
export const PasteText: Story<BoardStoryArgs> = {
  name: "Markdown, an address and HTML",
  // Its context toolbar settles above the selection in some runs and below it in others, so its
  // picture is not compared (#1413, #1386, ADR-0020).
  tags: ["unsteady-picture"],
  play: pasteTextFromAnotherApp,
};
