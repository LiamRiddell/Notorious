/**
 * @module
 * The block header's states on the real board, run in both themes (design specification 3.3,
 * #1791): the pill at rest, with its block hovered, with its title under the pointer, pressed and
 * let go; a header button under the pointer and pressed; the focus ring while the keyboard is on
 * the board's stop; and the slide of a name that pins, which is a jump under reduced motion. Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  buttonFollowsThePointer,
  pillFollowsThePointer,
  pillTakesTheFocusRing,
  pinSlidesOrJumps,
} from "../../../storybook/harness/headerStatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One note at 100%, with its header above it.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Header states",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, chrome: true, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Rest, the block hovered, the title under the pointer, pressed and let go.
 */
export const PillFollowsThePointer: Story<BoardStoryArgs> = {
  name: "The pill follows the pointer",
  play: () => pillFollowsThePointer("kind-note"),
};

/**
 * The header's More button under the pointer and pressed.
 */
export const ButtonFollowsThePointer: Story<BoardStoryArgs> = {
  name: "A header button follows the pointer",
  play: () => buttonFollowsThePointer("kind-note"),
};

/**
 * The keyboard on the board's stop rings the selected block's pill.
 */
export const PillFocusRing: Story<BoardStoryArgs> = {
  name: "The focused block's pill has the ring",
  play: () => pillTakesTheFocusRing("kind-note"),
};

/**
 * A name that pins to the visible edge in one step slides there.
 */
export const PinSlides: Story<BoardStoryArgs> = {
  name: "A pinned name slides",
  play: () => pinSlidesOrJumps("kind-note", false),
};

/**
 * Under reduced motion the same pin jumps.
 */
export const PinJumpsWhenStill: Story<BoardStoryArgs> = {
  name: "A pinned name jumps under reduced motion",
  play: () => pinSlidesOrJumps("kind-note", true),
};
