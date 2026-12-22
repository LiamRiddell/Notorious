/**
 * @module
 * The sticky's stories: its card drawn by its view, selected with its instance mounted, and
 * edited inside the sticky itself, in each of the kit Sticky's five tones; then its states
 * (sticky.md §5, #1891): hovered, held by a person and by an agent, in the middle form and locked. See
 * inlineEditing.stories.tsx for every way into and out of an edit.
 */
import {
  cardDrawnByItsView,
  selectingMountsItsKind,
} from "../../../storybook/harness/blockPlays.ts";
import {
  doubleClickTypeEscape,
  stickyEditsInTone,
} from "../../../storybook/harness/editingPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  stickyControlFocused,
  stickyControlPressed,
  stickyControlReducedMotion,
} from "../../../storybook/harness/stickyControlPlays.ts";
import { stickyMadeByKeyboardAlone } from "../../../storybook/harness/stickyKeyboardPlays.ts";
import {
  stickyHeldIsOutlined,
  stickyHoverDrawsNothing,
  stickyLockedShowsTheMutedLine,
  stickyMiddleCastsItsLift,
} from "../../../storybook/harness/stickyStatePlays.ts";

/**
 * The sticky's stories: its one block, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Sticky",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "sticky", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The sticky's card: the kit's Sticky with its text.
 */
export const Card: Story<BoardStoryArgs> = {
  name: "Card",
  play: () => cardDrawnByItsView("kind-sticky", ["Pack"]),
};

/**
 * The sticky selected: its instance mounts and its Edit, Color, Shape and Size rows head the menu.
 */
export const Selected: Story<BoardStoryArgs> = {
  name: "Selected",
  play: () => selectingMountsItsKind("kind-sticky", ["Edit", "Color", "Shape", "Size"]),
};

/**
 * The sticky edited where it sits: a double click, typing and Escape send a text insert.
 */
export const Editing: Story<BoardStoryArgs> = {
  name: "Editing",
  play: () => doubleClickTypeEscape("kind-sticky"),
};

/**
 * The sticky edited in amber, the tone every sticky is drawn in until stickies store a color.
 */
export const EditingAmber: Story<BoardStoryArgs> = {
  name: "Editing, amber",
  args: { tone: "amber" },
  play: () => stickyEditsInTone("kind-sticky", "amber"),
};

/**
 * The sticky edited in pink.
 */
export const EditingPink: Story<BoardStoryArgs> = {
  name: "Editing, pink",
  args: { tone: "pink" },
  play: () => stickyEditsInTone("kind-sticky", "pink"),
};

/**
 * The sticky edited in green.
 */
export const EditingGreen: Story<BoardStoryArgs> = {
  name: "Editing, green",
  args: { tone: "green" },
  play: () => stickyEditsInTone("kind-sticky", "green"),
};

/**
 * The sticky edited in blue.
 */
export const EditingBlue: Story<BoardStoryArgs> = {
  name: "Editing, blue",
  args: { tone: "blue" },
  play: () => stickyEditsInTone("kind-sticky", "blue"),
};

/**
 * The sticky edited in violet.
 */
export const EditingViolet: Story<BoardStoryArgs> = {
  name: "Editing, violet",
  args: { tone: "violet" },
  play: () => stickyEditsInTone("kind-sticky", "violet"),
};

/**
 * The pointer over a sticky: no outline and no dots, as the reference whiteboard's (ADR-0442,
 * #1891).
 */
export const Hover: Story<BoardStoryArgs> = {
  name: "Hover",
  play: stickyHoverDrawsNothing,
};

/**
 * A sticky someone holds: the hover outline in their color.
 */
export const HeldByAPerson: Story<BoardStoryArgs> = {
  name: "Held by a person",
  play: () => stickyHeldIsOutlined("person"),
};

/**
 * A sticky an agent holds: the hover outline in the agent's color.
 */
export const HeldByAnAgent: Story<BoardStoryArgs> = {
  name: "Held by an agent",
  play: () => stickyHeldIsOutlined("agent"),
};

/**
 * The middle form at 30%: the GPU's paper, wash and lift.
 */
export const Middle: Story<BoardStoryArgs> = {
  name: "Middle",
  play: stickyMiddleCastsItsLift,
};

/**
 * A sticky locked in place: the muted line and no handles.
 */
export const Locked: Story<BoardStoryArgs> = {
  name: "Locked",
  play: stickyLockedShowsTheMutedLine,
};

/**
 * The sticky's bar with its Size control held down: the pressed fill and scale.
 */
export const Pressed: Story<BoardStoryArgs> = {
  name: "Pressed",
  args: { contextUi: true },
  play: stickyControlPressed,
};

/**
 * The Size control focused from the keyboard: the one outer focus ring.
 */
export const Focus: Story<BoardStoryArgs> = {
  name: "Focus",
  args: { contextUi: true },
  play: stickyControlFocused,
};

/**
 * Less motion asked for: the pressed control starts no animation.
 */
export const ReducedMotion: Story<BoardStoryArgs> = {
  name: "Reduced motion",
  args: { contextUi: true },
  play: stickyControlReducedMotion,
};

/**
 * Made with the keyboard alone: N, Enter, the words and Escape, announced (#1891, R10).
 */
export const KeyboardOnly: Story<BoardStoryArgs> = {
  name: "Keyboard only",
  play: stickyMadeByKeyboardAlone,
};
