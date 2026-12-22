/**
 * @module
 * A read-only board (#237, ADR-0109), in both themes, one story for each reason: Notorious
 * stopped responding, a board updated by a newer Notorious, a vault that can't be reached and a
 * folder Windows won't let Notorious write to. Each shows its banner, offers Select and Hand
 * alone on the rail, and its play drags a sticky, which stays put while the reason is said.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { readOnlyRefusesADrag } from "../../../storybook/harness/readOnlyPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the rail and the menus, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Read-only",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 0, rail: true, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The core stopped answering: the board stays on screen to look at and copy.
 */
export const CoreStopped: Story<BoardStoryArgs> = {
  name: "Notorious stopped responding",
  args: { readOnly: "core_disconnected" },
  play: readOnlyRefusesADrag("core_disconnected"),
};

/**
 * A board a newer version of Notorious updated, at open or while it was open (another device
 * migrated it): the banner says so and to update the app, and the drag says the same line.
 */
export const NewerFormat: Story<BoardStoryArgs> = {
  name: "Updated by a newer version of Notorious",
  args: { readOnly: "newer_format" },
  play: readOnlyRefusesADrag("newer_format"),
};

/**
 * A vault a newer version of Notorious wrote (ADR-0408), or whose tree it updated while it was
 * open (ADR-0308): every board in it is read-only, the banner asks to update Notorious and offers
 * Update, and the drag says the same line.
 */
export const NewerVault: Story<BoardStoryArgs> = {
  name: "Vault updated by a newer version of Notorious",
  args: { readOnly: "newer_vault" },
  play: readOnlyRefusesADrag("newer_vault"),
};

/**
 * The vault can't be reached: the banner offers Locate, Try again and Close vault.
 */
export const VaultMoved: Story<BoardStoryArgs> = {
  name: "Vault can't be reached",
  args: { readOnly: "vault_moved" },
  play: readOnlyRefusesADrag("vault_moved"),
};

/**
 * Windows won't let Notorious write to the vault's folder.
 */
export const FolderReadOnly: Story<BoardStoryArgs> = {
  name: "Folder can't be written",
  args: { readOnly: "folder_read_only" },
  play: readOnlyRefusesADrag("folder_read_only"),
};
