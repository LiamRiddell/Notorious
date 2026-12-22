/**
 * @module
 * Style presets (#223, ADR-0233), in both themes on the board of two frames with a red-bordered
 * note under them: Save style as preset from the note's menu, applied to both frames from their
 * Apply preset and taken back with Ctrl+Z; the name dialog refusing a name another preset reads
 * as; and the frames' Apply preset submenu listing presets by name. Story files import only the
 * harness (ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  applyPresetMenu,
  presetDialogOpen,
  saveAndApplyPreset,
} from "../../../storybook/harness/stylePresetPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames and a note at 50%, with the page's keys, menus and dialogs.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Style presets",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Save the note's style as Alert, apply it to both frames, then Ctrl+Z.
 */
export const SaveAndApply: Story<BoardStoryArgs> = {
  name: "Save and apply a preset",
  play: saveAndApplyPreset,
};

/**
 * The name dialog, refusing a name another preset reads as, left open.
 */
export const NameDialog: Story<BoardStoryArgs> = {
  name: "Name a preset",
  play: presetDialogOpen,
};

/**
 * The frames' Apply preset submenu, left open.
 */
export const ApplyMenu: Story<BoardStoryArgs> = {
  name: "Apply preset menu",
  play: applyPresetMenu,
};
