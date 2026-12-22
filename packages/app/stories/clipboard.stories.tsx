/**
 * @module
 * Copy, cut and paste on the board (#126), in both themes, with a clipboard of the story's own in
 * place of the system's: two connected stickies copied and pasted where the pointer is, and a cut
 * taken back by Ctrl+Z, and a cut that leaves a locked sticky. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  copyAndPasteAtThePointer,
  cutAndUndo,
  cutLeavesLocked,
} from "../../../storybook/harness/clipboardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The copies board at 50%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Clipboard",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "copies", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Two connected stickies copied, then pasted at the pointer.
 */
export const PasteAtThePointer: Story<BoardStoryArgs> = {
  name: "Copy and paste at the pointer",
  play: copyAndPasteAtThePointer,
};

/**
 * The lone sticky cut, then Ctrl+Z.
 */
export const CutAndUndo: Story<BoardStoryArgs> = {
  name: "Cut, then undo",
  play: cutAndUndo,
};

/**
 * Two stickies cut, one of them locked: both copied, the locked one left.
 */
export const CutLeavesLocked: Story<BoardStoryArgs> = {
  name: "Cut leaves a locked sticky",
  play: cutLeavesLocked,
};
