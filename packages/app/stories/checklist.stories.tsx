/**
 * @module
 * The checklist's stories (#1740, ADR-0453), each run in both themes: a text block's boxes at rest,
 * a press on one running `board.text.check`, a note's box doing the same to its task line, the
 * boxes in each editor with a press on them, and the Checklist control on the text bar.
 */
import {
  checkBoxMotion,
  checklistControlOnTheBar,
  ctrlAltKeysInANote,
  pressOnANoteBox,
  pressOnANoteEditorBox,
  pressOnATextBlockBox,
  pressOnATextBlockEditorBox,
  slashRowsInANote,
  textBlockChecklistAtRest,
} from "../../../storybook/harness/checklistPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The checklist stories: the rich text board, whose text block and note hold a checklist, at 100%
 * with the context toolbar on.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Checklist",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "rich-text", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A text block's checklist at rest: an open, a done and a nested box.
 */
export const TextBlockAtRest: Story<BoardStoryArgs> = {
  name: "Text block at rest",
  tags: ["pixel-ratios"],
  play: () => textBlockChecklistAtRest(),
};

/**
 * A press on a text block's box flips its line, and again puts it back.
 */
export const PressTextBlockBox: Story<BoardStoryArgs> = {
  name: "Press on a text block's box",
  tags: ["pixel-ratios"],
  play: () => pressOnATextBlockBox(),
};

/**
 * A press on a note's box writes the `x` into its task line.
 */
export const PressNoteBox: Story<BoardStoryArgs> = {
  name: "Press on a note's box",
  tags: ["pixel-ratios"],
  play: () => pressOnANoteBox(),
};

/**
 * A press on a box in a text block's editor.
 */
export const PressTextBlockEditorBox: Story<BoardStoryArgs> = {
  name: "Press on a box in a text block's editor",
  tags: ["pixel-ratios"],
  play: () => pressOnATextBlockEditorBox(),
};

/**
 * A press on a box in a note's editor, over its `- [ ]`.
 */
export const PressNoteEditorBox: Story<BoardStoryArgs> = {
  name: "Press on a box in a note's editor",
  tags: ["pixel-ratios"],
  play: () => pressOnANoteEditorBox(),
};

/**
 * The Checklist control on the text bar, on and off.
 */
export const ChecklistControl: Story<BoardStoryArgs> = {
  name: "The Checklist control",
  tags: ["pixel-ratios"],
  play: () => checklistControlOnTheBar(),
};

/**
 * Ctrl+Alt+1, 4, 6 and 7 in a note's editor write a heading, a bullet, a task box and a quote, and
 * AltGr's `{` on a French keyboard types.
 */
export const CtrlAltKeys: Story<BoardStoryArgs> = {
  name: "Ctrl+Alt keys in a note",
  tags: ["pixel-ratios"],
  play: () => ctrlAltKeysInANote(),
};

/**
 * `/` in a note offers the Markdown rows, and Enter writes the chosen one on the line.
 */
export const SlashRows: Story<BoardStoryArgs> = {
  name: "Slash rows in a note",
  tags: ["pixel-ratios"],
  play: () => slashRowsInANote(),
};

/**
 * A box's fill and check move over a transition at rest (note.md section 11).
 */
export const BoxMotion: Story<BoardStoryArgs> = {
  name: "Box motion",
  play: () => checkBoxMotion(false),
};

/**
 * With motion reduced a box changes at once: no transition.
 */
export const BoxReducedMotion: Story<BoardStoryArgs> = {
  name: "Box, reduced motion",
  play: () => checkBoxMotion(true),
};
