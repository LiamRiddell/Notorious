/**
 * @module
 * What a block header says besides its name, and how its action pill fades, on the real board in
 * both themes (design specification 3.3 and 3.9): a locked frame's lock, the edge and mark of a
 * block someone else holds (a person and an agent), the find bar's match edge, the action pill
 * hidden while a drag runs, and the action pill's fade in, with its travel and without it under
 * reduced motion. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  actionPillFadesIn,
  dragHidesTheActionPill,
  foundHeaderDrawsTheMatch,
  heldHeaderDrawsTheHolder,
  lockedHeaderDrawsTheLock,
} from "../../../storybook/harness/headerMarkPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The locked board: a locked frame beside a free one, and a free note, at 60%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Header marks",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "locked", count: 0, zoom: 0.6, chrome: true, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A locked frame draws a lock after its name; a free frame does not.
 */
export const Locked: Story<BoardStoryArgs> = {
  name: "Locked",
  play: lockedHeaderDrawsTheLock,
};

/**
 * Held by a person, by an agent, and let go.
 */
export const Held: Story<BoardStoryArgs> = {
  name: "Held by someone else",
  play: () => heldHeaderDrawsTheHolder(),
};

/**
 * A frame held by someone else draws the same edge and mark, in its one pill.
 */
export const HeldFrame: Story<BoardStoryArgs> = {
  name: "A held frame",
  play: () => heldHeaderDrawsTheHolder("frame-free"),
};

/**
 * A frame the find bar matched draws the find edge.
 */
export const FoundFrame: Story<BoardStoryArgs> = {
  name: "A found frame",
  play: () => foundHeaderDrawsTheMatch("frame-free", "free frame"),
};

/**
 * The find bar's match and the current match.
 */
export const Found: Story<BoardStoryArgs> = {
  name: "Found by the find bar",
  play: () => foundHeaderDrawsTheMatch(),
};

/**
 * No action pill while the block is dragged.
 */
export const Dragging: Story<BoardStoryArgs> = {
  name: "No action pill while dragging",
  play: dragHidesTheActionPill,
};

/**
 * The action pill fades in with its travel.
 */
export const ActionPillFades: Story<BoardStoryArgs> = {
  name: "The action pill fades in",
  play: () => actionPillFadesIn(false),
};

/**
 * Under reduced motion it fades without the travel.
 */
export const ActionPillFadesStill: Story<BoardStoryArgs> = {
  name: "The action pill fades in, reduced motion",
  play: () => actionPillFadesIn(true),
};
