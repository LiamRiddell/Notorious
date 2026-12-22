/**
 * @module
 * The board's shortcuts and tool rail on the real board (#156, #145), run in both themes: the
 * reference whiteboard's tool letters; a sticky placed with N; Undo and Redo under the rail
 * following the history; an undo off screen offering Show; "Single-key shortcuts" off; the Escape
 * order; keys paused in a menu; other keyboard layouts; and letters left to the editor while a note
 * is edited. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  editingKeepsLetters,
  escapeOrder,
  keysPausedInMenus,
  lettersPickTools,
  otherLayouts,
  singleKeysOff,
  stickyPlacedOnce,
  undoFollowsHistory,
  undoOffScreenGlidesThere,
} from "../../../storybook/harness/shortcutPlays.ts";
import {
  escapeDisarmsTheFrame,
  lettersOpenNoFlyout,
  undoWhileTheToolIsLocked,
} from "../../../storybook/harness/keyArmPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  undoFlashesNothingUnderReducedMotion,
  undoFlashesTheChangedBlock,
} from "../../../storybook/harness/undoFlashPlays.ts";

/**
 * One block of each kind at 100%, with the rail, the context toolbar and the menu, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Shortcuts",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, rail: true, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * D, N, L, F, H and V pick their tools; the letters of tools not built do nothing.
 */
export const ToolLetters: Story<BoardStoryArgs> = {
  name: "Tool letters",
  play: lettersPickTools,
};

/**
 * N and a click place one sticky, open for typing, and Select is back.
 */
export const PlaceASticky: Story<BoardStoryArgs> = {
  name: "Place a sticky",
  play: stickyPlacedOnce,
};

/**
 * Undo and Redo under the rail follow the person's history.
 */
export const UndoAndRedo: Story<BoardStoryArgs> = {
  name: "Undo and Redo",
  play: undoFollowsHistory,
};

/**
 * A sticky moved, the view panned away, Ctrl+Z: the sticky goes back selected, and the camera
 * glides to it at its zoom (#196, #1715).
 */
export const UndoOffScreen: Story<BoardStoryArgs> = {
  name: "Undo off screen glides there",
  play: undoOffScreenGlidesThere,
};

/**
 * "Single-key shortcuts" off: N does nothing, Ctrl+Z still undoes.
 */
export const SingleKeysOff: Story<BoardStoryArgs> = {
  name: "Single-key shortcuts off",
  play: singleKeysOff,
};

/**
 * The line tool and a note selected: Escape returns to Select, then clears the selection.
 */
export const EscapeOrder: Story<BoardStoryArgs> = {
  name: "Escape order",
  play: () => escapeOrder("kind-note"),
};

/**
 * Keys paused while the menu has the keyboard.
 */
export const KeysInMenus: Story<BoardStoryArgs> = {
  name: "Keys paused in a menu",
  play: keysPausedInMenus,
};

/**
 * AZERTY and Polish keys.
 */
export const OtherLayouts: Story<BoardStoryArgs> = {
  name: "Other keyboard layouts",
  play: otherLayouts,
};

/**
 * Letters while editing a note are the editor's; Ctrl+= zooms the board.
 */
export const WhileEditing: Story<BoardStoryArgs> = {
  name: "While editing",
  play: () => editingKeepsLetters("kind-note"),
};

/**
 * A sticky moved and Ctrl+Z pressed with it on screen: the sticky the undo put back rings once in
 * the selection color and the ring fades (#1715, design specification 4.11.1).
 */
export const UndoFlashes: Story<BoardStoryArgs> = {
  name: "Undo flashes the changed block",
  play: undoFlashesTheChangedBlock,
};

/**
 * The same undo with Reduce motion on draws no ring (ADR-0412).
 */
export const UndoFlashesNothingStill: Story<BoardStoryArgs> = {
  name: "Undo flashes nothing under reduced motion",
  play: undoFlashesNothingUnderReducedMotion,
};

/**
 * Every tool's letter arms its tool and opens no flyout (#1859).
 */
export const LettersOpenNoFlyout: Story<BoardStoryArgs> = {
  name: "Letters open no flyout",
  play: lettersOpenNoFlyout,
};

/**
 * Escape disarms the frame tool to Select with no ghost, at once from its key, and after the
 * flyout a press on its slot opened (#1859).
 */
export const EscapeDisarmsTheFrame: Story<BoardStoryArgs> = {
  name: "Escape disarms the frame",
  play: escapeDisarmsTheFrame,
};

/**
 * A frame placed with the tool locked is taken back by Ctrl+Z (#1859).
 */
export const UndoWhileLocked: Story<BoardStoryArgs> = {
  name: "Undo while the tool is locked",
  play: undoWhileTheToolIsLocked,
};
