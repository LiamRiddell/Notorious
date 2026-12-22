/**
 * @module
 * The timer's setup (#1908), run in both themes: empty (5 minutes, the 5 minute chip pressed, the
 * chime on), typed (1 minute 30 seconds), invalid (5 seconds and 6 hours 1 second refused with
 * their reasons in the field) and chime off. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  setupChimeAndEscape,
  setupRefusesTooShortAndTooLong,
  setupStartsFromAChip,
  setupStartsFromTheFields,
} from "../../../storybook/harness/boardTimerSetupPlays.ts";
import {
  type BoardTimerSetupArgs,
  BoardTimerSetupStory,
} from "../../../storybook/harness/boardTimerSetupStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The setup as it opens: 5 minutes, the chime on.
 */
const meta: StoryMeta<BoardTimerSetupArgs> = {
  title: "Board/Timer setup",
  render: (args) => <BoardTimerSetupStory {...args} />,
  args: { minutes: "5", seconds: "0", chime: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Empty: 5 minutes to start with; a chip fills the fields and Start runs its length.
 */
export const Empty: Story<BoardTimerSetupArgs> = {
  name: "Empty",
  play: setupStartsFromAChip,
};

/**
 * The fields typed in: 1 minute 30 seconds starts 90 seconds.
 */
export const Typed: Story<BoardTimerSetupArgs> = {
  name: "Typed",
  play: setupStartsFromTheFields,
};

/**
 * Invalid: 5 seconds and 6 hours 1 second are refused with their reasons, and start nothing.
 */
export const Invalid: Story<BoardTimerSetupArgs> = {
  name: "Invalid",
  args: { minutes: "0", seconds: "5" },
  play: setupRefusesTooShortAndTooLong,
};

/**
 * The chime off: the switch flips, and Escape closes the setup.
 */
export const ChimeOff: Story<BoardTimerSetupArgs> = {
  name: "Chime off",
  args: { chime: false },
  // The switch slides and Escape closes the setup, so the picture depends on the frame it shows.
  tags: ["unsteady-picture"],
  play: setupChimeAndEscape,
};
