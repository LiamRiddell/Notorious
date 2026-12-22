/**
 * @module
 * A removed block fading out instead of vanishing (#3031, ADR-0514), on the real board in both
 * themes: a deleted sticky fades and is never hit, an undo during the fade leaves one whole card,
 * and with motion reduced it goes at once. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  convertedDoesNotFade,
  reducedRemovedGoesAtOnce,
  reloadMidFadeLetsGo,
  removedFadesOut,
  removedFrameFadesWithMembers,
  removedWhileEditing,
  removedWhileFading,
  undoDuringRemovedFade,
} from "../../../storybook/harness/removedExitPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Removed block exit",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Delete fades the sticky out over duration-swap, and a press on it selects nothing.
 */
export const FadesOut: Story<BoardStoryArgs> = {
  name: "A deleted block fades out",
  play: removedFadesOut,
};

/**
 * Delete, then undo while it fades: one whole card.
 */
export const UndoDuringTheFade: Story<BoardStoryArgs> = {
  name: "Undone during the fade",
  // Two captures of one build differed: the undo lands mid-fade, so the picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  play: undoDuringRemovedFade,
};

/**
 * With motion reduced the block goes at once.
 */
export const ReducedMotion: Story<BoardStoryArgs> = {
  name: "Deleted, reduced motion",
  play: () => withReducedMotion(reducedRemovedGoesAtOnce),
};

/**
 * Delete a frame: it and its stickies fade out together and no card is left.
 */
export const FrameWithMembers: Story<BoardStoryArgs> = {
  name: "A deleted frame fades with its members",
  args: { fixture: "frames" },
  play: removedFrameFadesWithMembers,
};

/**
 * An agent removes two stickies while their frame is fading them out: the fade goes on, never up.
 */
export const RemovedWhileFading: Story<BoardStoryArgs> = {
  name: "Removed while already fading",
  args: { fixture: "frames", contextUi: true },
  play: removedWhileFading,
};

/**
 * A sticky turned into another kind is not removed, so it does not fade.
 */
export const TypeSwitch: Story<BoardStoryArgs> = {
  name: "A type switch does not fade",
  play: convertedDoesNotFade,
};

/**
 * The board loads again mid-fade: the picture is let go at once.
 */
export const BoardSwitchMidFade: Story<BoardStoryArgs> = {
  name: "The board loads again mid-fade",
  play: reloadMidFadeLetsGo,
};

/**
 * Someone else removes the sticky while it is edited.
 */
export const RemovedWhileEditing: Story<BoardStoryArgs> = {
  name: "Removed while being edited",
  play: removedWhileEditing,
};
