/**
 * @module
 * The context toolbar and its style popover as the reference whiteboard draws them (ADR-0076), on
 * the real board in both themes, each story leaving what it shows on screen for its picture: a
 * sticky's bar, a note's bar (the board's shape-like card) with its border as a colored ring and
 * its fill as a filled circle, a frame's bar, the border's style popover open, a fill's preview
 * taken back with Escape, the type size's steppers and a press outside, and the typeface chosen
 * from the keyboard. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  borderPopoverAsReference,
  fillPreviewAndEscape,
  fontByKeyboard,
  frameBarAsReference,
  noteBarAsReference,
  sizeSteppersAndOutside,
  stickyBarAsReference,
} from "../../../storybook/harness/referenceToolbarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block at 100% with the context toolbar and the menu drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Reference",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky's bar: font and size, alignment, its color as a filled circle, More.
 */
export const StickyBar: Story<BoardStoryArgs> = {
  name: "Sticky's bar",
  args: { kind: "sticky" },
  play: () => stickyBarAsReference("kind-sticky"),
};

/**
 * A note's bar, the board's shape-like card: its border a colored ring and its fill a filled
 * circle, each chosen from them.
 */
export const NoteBar: Story<BoardStoryArgs> = {
  name: "Note's bar, border and fill",
  play: () => noteBarAsReference("kind-note"),
};

/**
 * A frame's bar: Rename, then its fill.
 */
export const FrameBar: Story<BoardStoryArgs> = {
  name: "Frame's bar",
  args: { kind: "frame" },
  play: () => frameBarAsReference("kind-frame"),
};

/**
 * The border's style popover open, in the reference whiteboard's shape.
 */
export const BorderPopover: Story<BoardStoryArgs> = {
  name: "Border popover open",
  play: () => borderPopoverAsReference("kind-note"),
};

/**
 * A fill previewed under the pointer, then Escape: nothing sent.
 */
export const FillPreview: Story<BoardStoryArgs> = {
  name: "Fill previewed, then Escape",
  play: () => fillPreviewAndEscape("kind-note"),
};

/**
 * The type size's steppers, and a press outside closing the menu of sizes.
 */
export const SizeSteppers: Story<BoardStoryArgs> = {
  name: "Size steppers",
  play: () => sizeSteppersAndOutside("kind-note"),
};

/**
 * The typeface from the keyboard alone.
 */
export const FontByKeyboard: Story<BoardStoryArgs> = {
  name: "Font from the keyboard",
  play: () => fontByKeyboard("kind-note"),
};
