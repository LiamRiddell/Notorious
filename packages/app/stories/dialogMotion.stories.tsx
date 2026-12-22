/**
 * @module
 * Dialogs and sheets enter and leave (design specification §4.9, #1713), in both themes.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  DialogExitStory,
  type DialogExitStoryArgs,
} from "../../../storybook/harness/dialogExitStory.tsx";
import {
  dialogEntersAndLeaves,
  sheetEntersAndLeaves,
} from "../../../storybook/harness/dialogExitPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * A button that opens a dialog or a sheet.
 */
const meta: StoryMeta<DialogExitStoryArgs> = {
  title: "Overlays/Dialog motion",
  render: (args) => <DialogExitStory {...args} />,
  args: { surface: "dialog" },
};

export default meta;

/**
 * A dialog rises in, and leaves by opacity over one beat.
 */
export const Dialog: Story<DialogExitStoryArgs> = {
  name: "A dialog enters and leaves",
  tags: ["unsteady-picture"],
  play: dialogEntersAndLeaves,
};

/**
 * A sheet comes from its edge and goes back to it.
 */
export const Sheet: Story<DialogExitStoryArgs> = {
  name: "A sheet enters and leaves",
  args: { surface: "sheet" },
  tags: ["unsteady-picture"],
  play: sheetEntersAndLeaves,
};
