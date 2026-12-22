/**
 * @module
 * The context toolbar's controls for each kind (#179), run in both themes: a note's Collapse or
 * expand runs one command per press and shows on, off or mixed; two notes, one folded, show it
 * mixed and fold both in one change; a note moved or typed into (by someone else or in an edit)
 * draws the toolbar in React not once until its toggle changes; a frame's Rename opens its name
 * and runs nothing; a sticky offers its color and its text (#214); a note's and a sticky's Edit
 * open their text, and a frame's Select contents selects what it holds (#54). Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  frameRenameOpensItsName,
  mixedToggleFoldsBoth,
  noteToggleRunsOneCommand,
  quietChangesDrawNoToolbar,
  stickyOffersItsStyle,
} from "../../../storybook/harness/toolbarPlays.ts";
import {
  editOpensText,
  frameSelectsContents,
} from "../../../storybook/harness/kindToolbarPlays.ts";

/**
 * One block at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Items",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A note's toggle, pressed on and off.
 */
export const NoteToggle: Story<BoardStoryArgs> = {
  name: "Note, Collapse or expand",
  play: () => noteToggleRunsOneCommand("kind-note"),
};

/**
 * Two notes, one folded: the toggle mixed, then both folded in one change.
 */
export const MixedNotes: Story<BoardStoryArgs> = {
  name: "Two notes, mixed",
  args: { fixture: "two-notes" },
  play: mixedToggleFoldsBoth,
};

/**
 * A frame's Rename.
 */
export const FrameRename: Story<BoardStoryArgs> = {
  name: "Frame, Rename",
  args: { kind: "frame" },
  play: () => frameRenameOpensItsName("kind-frame"),
};

/**
 * A note changed in ways the toolbar does not show (moved, typed into by someone else or by the
 * person): the toolbar is not drawn again in React until what it shows changes.
 */
export const QuietChanges: Story<BoardStoryArgs> = {
  name: "Note, changes the toolbar does not show",
  play: () => quietChangesDrawNoToolbar("kind-note"),
};

/**
 * A sticky's toolbar: its color and its text, then More.
 */
export const Sticky: Story<BoardStoryArgs> = {
  name: "Sticky",
  args: { kind: "sticky" },
  play: () => stickyOffersItsStyle("kind-sticky"),
};

/**
 * A note's Edit.
 */
export const NoteEdit: Story<BoardStoryArgs> = {
  name: "Note, Edit",
  play: () => editOpensText("kind-note"),
};

/**
 * A sticky's Edit.
 */
export const StickyEdit: Story<BoardStoryArgs> = {
  name: "Sticky, Edit",
  args: { kind: "sticky" },
  play: () => editOpensText("kind-sticky"),
};

/**
 * A frame's Select contents, on a frame holding three stickies and on an empty one.
 */
export const FrameSelectContents: Story<BoardStoryArgs> = {
  name: "Frame, Select contents",
  args: { fixture: "frames" },
  play: frameSelectsContents,
};
