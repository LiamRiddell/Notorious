/**
 * @module
 * Link cards (#181, ADR-0120), in both themes: a lone web address pasted on the board makes a card
 * showing its site, a double click opens it after the site's question, and the card keeps its
 * address. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { pasteAndOpen } from "../../../storybook/harness/linkCardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/LinkCard",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Paste an address, see its card, and open it.
 */
export const PasteAndOpen: Story<BoardStoryArgs> = {
  name: "Paste and open",
  play: pasteAndOpen,
};
