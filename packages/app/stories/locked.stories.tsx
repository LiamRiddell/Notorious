/**
 * @module
 * Blocks locked in place (#136, ADR-0078), in both themes: a locked sticky with its padlock badge
 * and no handles, which a drag, a resize, a double click, Enter and Delete all leave as it is,
 * until Ctrl+Shift+L unlocks it; Select all leaving locked blocks out; a free frame carrying its
 * locked sticky and the sticky inside a locked frame moving while the frame stays; and the menus'
 * Lock, Unlock and Unlock all, and the toolbar's Lock and Unlock. Every story runs in the light
 * and the dark theme (storybook/scripts/interactionTests.ts). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  lockByKeyAndMenus,
  lockedFrameAndSelectAll,
  lockedSelectionLooksLocked,
  lockedStaysPut,
  lockFromTheToolbar,
} from "../../../storybook/harness/lockPlays.ts";
import { lockedFrameMenuLeftOpen } from "../../../storybook/harness/lockedMenuPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The locked board at 60%, with the context toolbar and the menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Locked",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "locked", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Drag, resize, edit and Delete leave the locked sticky; Ctrl+Shift+L unlocks it, and it drags.
 */
export const StaysPut: Story<BoardStoryArgs> = {
  name: "A locked sticky stays put until unlocked",
  play: lockedStaysPut,
};

/**
 * Ctrl+A, a free frame carrying a locked sticky, and the sticky in a locked frame.
 */
export const FramesAndSelectAll: Story<BoardStoryArgs> = {
  name: "Select all, and locked frames",
  play: lockedFrameAndSelectAll,
};

/**
 * Ctrl+Shift+L locks; the menu's Unlock and the board's Unlock all unlock.
 */
export const KeyAndMenus: Story<BoardStoryArgs> = {
  name: "Lock by key, unlock from the menus",
  play: lockByKeyAndMenus,
};

/**
 * The toolbar's Lock locks the note; the bar shows Unlock alone over a selection locked whole.
 */
export const FromTheToolbar: Story<BoardStoryArgs> = {
  name: "Lock from the toolbar",
  play: lockFromTheToolbar,
};

/**
 * A locked sticky and a locked frame, selected, read as locked: the muted line, no handles and the
 * padlock badge (L2).
 */
export const SelectedLooksLocked: Story<BoardStoryArgs> = {
  name: "A selected locked block looks locked",
  play: lockedSelectionLooksLocked,
};

/**
 * A locked frame's menu, left open: the one set of rows, Unlock lit, what would change the frame
 * dimmed "Locked" (#1788, L3).
 */
export const LockedFrameMenu: Story<BoardStoryArgs> = {
  name: "A locked frame's menu",
  play: lockedFrameMenuLeftOpen,
};
