/**
 * @module
 * The scroll wheel's choice in Settings (#2664, design specification 4.18.7), in both themes: a
 * segmented control whose thumb slides between Pans the board and Zooms the board, a demo of the
 * chosen side looping on a few blocks and one plain sentence, with the arrow keys and reduced motion.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { WheelPickerStory } from "../../../storybook/harness/wheelPickerStory.tsx";
import {
  pickerArrowKeys,
  pickerPlays,
  pickerPresses,
  pickerReduced,
  pickerRests,
  pickerZooms,
} from "../../../storybook/harness/wheelPickerPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The choice's arguments: the side it starts on.
 */
interface PickerArgs {
  readonly initial: "pans" | "zooms";
}

/**
 * The control on Settings' ground.
 */
const meta: StoryMeta<PickerArgs> = {
  title: "App/Scroll wheel choice",
  render: (args) => <WheelPickerStory initial={args.initial} />,
  args: { initial: "pans" },
};

export default meta;

/**
 * Pans the board chosen, as the device starts.
 */
export const PansChosen: Story<PickerArgs> = { name: "Pans the board chosen", play: pickerRests };

/**
 * Zooms the board chosen.
 */
export const ZoomsChosen: Story<PickerArgs> = {
  name: "Zooms the board chosen",
  args: { initial: "zooms" },
  play: pickerZooms,
};

/**
 * The right arrow moves the choice and the page says what the wheel does now.
 */
export const ArrowKeys: Story<PickerArgs> = {
  name: "The arrow keys move the choice",
  play: pickerArrowKeys,
};

/**
 * A press on each side chooses it, and each change is kept once.
 */
export const Presses: Story<PickerArgs> = { name: "A press chooses a side", play: pickerPresses };

/**
 * The demo of the chosen side loops and the other rests.
 */
export const DemoLoops: Story<PickerArgs> = { name: "The chosen demo loops", play: pickerPlays };

/**
 * Reduced motion: the demo is still and the thumb and the swap jump.
 */
export const ReducedMotion: Story<PickerArgs> = {
  name: "Under reduced motion",
  play: pickerReduced,
};
