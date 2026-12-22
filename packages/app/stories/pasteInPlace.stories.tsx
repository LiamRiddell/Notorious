/**
 * @module
 * Paste in place with Ctrl+Shift+V (#129), in both themes, with a clipboard of the story's own in
 * place of the system's: two stickies copied, the view panned far away, and the copies pasted
 * where the stickies were, in their frame, with the view brought back to them. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { pasteInPlace } from "../../../storybook/harness/clipboardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The copies board at 50%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/PasteInPlace",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "copies", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Copied, panned away, pasted in place.
 */
export const PasteInPlace: Story<BoardStoryArgs> = {
  name: "Copy, pan away, paste in place",
  play: pasteInPlace,
};
