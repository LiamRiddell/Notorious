/**
 * @module
 * Copy style and Paste style (#127, ADR-0183), in both themes on the board of two frames with a
 * red-bordered note under them: the menu's rows with Paste style dimmed before a copy, a copy from
 * the menu pasted onto both frames with Ctrl+Alt+V and taken back with Ctrl+Z, and the frames'
 * menu with Paste style enabled after Ctrl+Alt+C. Story files import only the harness (ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  copyAndPasteStyle,
  pasteStyleRowEnabled,
} from "../../../storybook/harness/styleCopyPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames and a note at 50%, with the page's keys and menus.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Copy style",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Copy style from the note's menu, Ctrl+Alt+V onto both frames, then Ctrl+Z.
 */
export const CopyAndPaste: Story<BoardStoryArgs> = {
  name: "Copy and paste a style",
  play: copyAndPasteStyle,
};

/**
 * Paste style enabled on the frames' menu after Ctrl+Alt+C, left open.
 */
export const PasteEnabled: Story<BoardStoryArgs> = {
  name: "Paste style enabled",
  play: pasteStyleRowEnabled,
};
