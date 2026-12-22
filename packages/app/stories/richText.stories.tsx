/**
 * @module
 * Rich text's stories (#170, ADR-0121): a sticky, a text block and a shape drawing mixed marks on
 * their cards, Ctrl+B and Ctrl+Shift+X in an open sticky, Ctrl+B over two selected stickies
 * taken back by one Ctrl+Z, Ctrl+click opening a card's link, the Ctrl+K link field setting,
 * refusing and showing a link, a typed address linking itself, lists in a text block and a note,
 * all of them zoomed out to 30%, where the canvas draws them, and paste and copy in an open
 * sticky (#204): HTML keeping its bold and link and losing its script, Ctrl+Shift+V pasting
 * plain text, hidden characters shown, a copy with its marks and the field's own menu, and five
 * megabytes of HTML converted quickly, in both themes.
 */
import {
  boldAndStrikeWhileEditing,
  boldSelectedStickies,
  ctrlClickOpensLink,
  listsOnTheCards,
  marksOnTheCards,
  typingAListInANote,
  typingAListInATextBlock,
} from "../../../storybook/harness/richTextPlays.ts";
import {
  ctrlKLinksSelection,
  ctrlKOnALink,
  ctrlKRefusesScripts,
  typedAddressLinksItself,
} from "../../../storybook/harness/textLinkPlays.ts";
import {
  copyAndRightClick,
  fiveMegabytesConvertQuickly,
  hiddenCharactersShow,
  pasteHtmlIntoASticky,
  pastePlainWithCtrlShiftV,
} from "../../../storybook/harness/pastePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  CHECK_NOTE,
  CHECK_TEXT,
  EMPTY_TEXT,
  LISTED_NOTE,
  LISTED_TEXT,
  MARKED_SHAPE,
  MARKED_STICKY,
  MARKED_TEXT,
  PLAIN_STICKY,
  PLAIN_STICKY_TWO,
} from "../../../storybook/harness/richTextFixtures.ts";
import { richTextDrawnByTheScene } from "../../../storybook/harness/farTextPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The rich text stories: three marked blocks and two plain stickies, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Rich text",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "rich-text", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/** The view of the marked cards and the plain stickies under them, whole in the window. */
const MARKS_FRAME: BoardStoryArgs = {
  fixture: "rich-text",
  count: 0,
  zoom: 1,
  focus: [MARKED_STICKY, MARKED_TEXT, MARKED_SHAPE, PLAIN_STICKY, PLAIN_STICKY_TWO],
};

/** The view of the listed blocks and the checklist blocks under them, whole in the window. */
const LISTS_FRAME: BoardStoryArgs = {
  fixture: "rich-text",
  count: 0,
  zoom: 1,
  focus: [LISTED_TEXT, EMPTY_TEXT, LISTED_NOTE, CHECK_TEXT, CHECK_NOTE],
};

/**
 * Bold, italic, underline, strikethrough, a link, a color and a highlight on the cards.
 */
export const MarksOnCards: Story<BoardStoryArgs> = {
  name: "Marks on the cards",
  args: { ...MARKS_FRAME },
  play: () => marksOnTheCards(),
};

/**
 * Ctrl+B over a word and Ctrl+Shift+X over another in an open sticky.
 */
export const KeysWhileEditing: Story<BoardStoryArgs> = {
  name: "Ctrl+B and Ctrl+Shift+X while editing",
  play: () => boldAndStrikeWhileEditing(),
};

/**
 * Ctrl+B with two stickies selected, then Ctrl+Z.
 */
export const BoldTheSelection: Story<BoardStoryArgs> = {
  name: "Ctrl+B on selected stickies",
  play: () => boldSelectedStickies(),
};

/**
 * Ctrl+click on the sticky's link, then a plain click on it.
 */
export const OpenLink: Story<BoardStoryArgs> = {
  name: "Ctrl+click opens a link",
  play: () => ctrlClickOpensLink(),
};

/**
 * Ctrl+K over "world", "example.com" and Enter.
 */
export const LinkTheSelection: Story<BoardStoryArgs> = {
  name: "Ctrl+K links the selection",
  play: () => ctrlKLinksSelection(),
};

/**
 * Ctrl+K, `javascript:alert(1)` and Enter, then Escape.
 */
export const RefuseAScript: Story<BoardStoryArgs> = {
  name: "Ctrl+K refuses a script address",
  play: () => ctrlKRefusesScripts(),
};

/**
 * The link field open on a link, with its address and Remove.
 */
export const LinkField: Story<BoardStoryArgs> = {
  name: "The link field on a link",
  play: () => ctrlKOnALink(),
};

/**
 * A web address typed and followed by a space.
 */
export const TypedAddress: Story<BoardStoryArgs> = {
  name: "A typed address links itself",
  play: () => typedAddressLinksItself(),
};

/**
 * A text block's bullets and numbers and a note's Markdown bullets on their cards.
 */
export const ListsOnCards: Story<BoardStoryArgs> = {
  name: "Lists on the cards",
  args: { ...LISTS_FRAME },
  play: () => listsOnTheCards(),
};

/**
 * "- " and Ctrl+Z, then Ctrl+Shift+8, Enter and Tab in a text block.
 */
export const TypeAList: Story<BoardStoryArgs> = {
  name: "Typing a list in a text block",
  args: { ...LISTS_FRAME },
  play: () => typingAListInATextBlock(),
};

/**
 * Enter continuing and ending a note's Markdown list.
 */
export const NoteList: Story<BoardStoryArgs> = {
  name: "Typing a list in a note",
  play: () => typingAListInANote(),
};

/**
 * HTML with a bold word, a link, a script, a picture's `onerror` and a `javascript:` link pasted
 * into an open sticky (#204).
 */
export const PasteHtml: Story<BoardStoryArgs> = {
  name: "Paste HTML into a sticky",
  play: () => pasteHtmlIntoASticky(),
};

/**
 * Ctrl+Shift+V, then the same HTML, pasted as plain text.
 */
export const PastePlain: Story<BoardStoryArgs> = {
  name: "Ctrl+Shift+V pastes plain text",
  play: () => pastePlainWithCtrlShiftV(),
};

/**
 * A right-to-left override and a zero-width space pasted in, each drawn as a named dot.
 */
export const HiddenCharacters: Story<BoardStoryArgs> = {
  name: "Hidden characters show",
  play: () => hiddenCharactersShow(),
};

/**
 * Copying bold text writes HTML with the mark; a right click is the browser's menu.
 */
export const CopyAndMenu: Story<BoardStoryArgs> = {
  name: "Copy with marks and the field's own menu",
  play: () => copyAndRightClick(),
};

/**
 * Five megabytes of a web page parsed and converted quickly.
 */
export const LargePaste: Story<BoardStoryArgs> = {
  name: "Five megabytes of HTML convert quickly",
  args: { ...MARKS_FRAME },
  play: () => fiveMegabytesConvertQuickly(),
};

/**
 * The marked and listed blocks at 30%, drawn by the canvas rather than the cards.
 */
export const ZoomedOut: Story<BoardStoryArgs> = {
  name: "Marks and lists zoomed out",
  args: { fixture: "rich-text", count: 0, zoom: 0.3 },
  play: richTextDrawnByTheScene,
};
