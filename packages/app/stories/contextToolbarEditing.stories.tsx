/**
 * @module
 * The context toolbar while text is edited (#203), run in both themes: a sticky's, a text block's
 * and a note's text sections in place of their block sections; Bold pressed on the bar over a
 * selected word, the edit staying open with its selection; a list, a size and a note's Markdown
 * set from the bar; and Bold over two selected stickies taken back by one Ctrl+Z. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  boldFromTheToolbarWhileEditing,
  boldTwoStickiesFromTheToolbar,
  listsFromTheToolbarWhileEditing,
  markdownFromTheToolbarWhileEditing,
  sizeFromTheToolbarWhileEditing,
} from "../../../storybook/harness/textToolbarPlays.ts";

/**
 * The rich text board at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Editing",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "rich-text", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * An open sticky: "world" selected, Bold pressed on the bar, then Escape.
 */
export const StickyBold: Story<BoardStoryArgs> = {
  name: "A sticky: Bold on a selected word",
  play: boldFromTheToolbarWhileEditing,
};

/**
 * An open text block: the caret in a bulleted line, then Numbered list.
 */
export const TextBlockLists: Story<BoardStoryArgs> = {
  name: "A text block: its lists",
  play: listsFromTheToolbarWhileEditing,
};

/**
 * An open sticky: size 36 chosen from the bar's menu.
 */
export const StickySize: Story<BoardStoryArgs> = {
  name: "A sticky: a size from the menu",
  play: sizeFromTheToolbarWhileEditing,
};

/**
 * An open note: "bread" selected, Bold pressed on its Markdown row.
 */
export const NoteMarkdown: Story<BoardStoryArgs> = {
  name: "A note: its Markdown row",
  play: markdownFromTheToolbarWhileEditing,
};

/**
 * Two stickies selected: Bold on the bar, then Ctrl+Z.
 */
export const TwoStickies: Story<BoardStoryArgs> = {
  name: "Two stickies: Bold over their whole text",
  play: boldTwoStickiesFromTheToolbar,
};
