/**
 * @module
 * The context toolbar's popovers (#70), run in both themes: a sticky's palette with the pointer
 * and from the keyboard, a note's size menu, its border's Thickness slider (one change when let
 * go, Escape takes it back), and the palette above a bar that sits below its sticky. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  paletteWithKeyboard,
  paletteWithPointer,
  popoverAboveWhenBarBelow,
  sizeMenuChoice,
  sliderCommitsOnRelease,
} from "../../../storybook/harness/popoverPlays.ts";

/**
 * One block of each kind at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Popover",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky's palette opened with the pointer.
 */
export const PaletteWithPointer: Story<BoardStoryArgs> = {
  name: "Palette, pointer",
  play: paletteWithPointer,
};

/**
 * A sticky's palette opened from the keyboard.
 */
export const PaletteWithKeyboard: Story<BoardStoryArgs> = {
  name: "Palette, keyboard",
  play: paletteWithKeyboard,
};

/**
 * A note's size menu.
 */
export const SizeMenu: Story<BoardStoryArgs> = {
  name: "Size menu",
  play: sizeMenuChoice,
};

/**
 * A note's border Thickness slider.
 */
export const Slider: Story<BoardStoryArgs> = {
  name: "Slider",
  play: sliderCommitsOnRelease,
};

/**
 * The palette above a bar below its sticky.
 */
export const AboveTheBar: Story<BoardStoryArgs> = {
  name: "Above a bar below the selection",
  play: popoverAboveWhenBarBelow,
};
