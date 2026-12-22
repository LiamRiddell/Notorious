/**
 * @module
 * Reactions to a block (#232, ADR-0184), in both themes: a sticky with several reactions drawn as
 * pills under it, the person's own marked and the pointer naming who reacted; the toolbar's Add
 * reaction button adding and taking back a thumbs up as one change, a press on a pill doing the
 * same, and a search finding an emoji by name; a locked sticky taking a reaction; and the
 * right-click menu, locked or not, offering no React row (ADR-0417 addendum, rule N1). Every story
 * runs in the light and the dark theme (storybook/scripts/interactionTests.ts). Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  addAndRemoveAThumbsUp,
  contextMenuHasNoReactRow,
  lockedMenuHasNoReactRow,
  lockedStickyTakesAReaction,
  reactionsUnderASticky,
} from "../../../storybook/harness/reactionPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board with the context toolbar and the menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Reactions",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Ava, Bo and the person react to a sticky; the pills count them, and the pointer names them.
 */
export const SeveralReactions: Story<BoardStoryArgs> = {
  name: "A sticky with several reactions",
  play: reactionsUnderASticky,
};

/**
 * The toolbar's button adds a thumbs up and takes it back; a press on the pill does the same.
 */
export const AddAndRemove: Story<BoardStoryArgs> = {
  name: "Add and remove a thumbs up",
  play: addAndRemoveAThumbsUp,
};

/**
 * A sticky locked in place still takes a reaction.
 */
export const OnALockedSticky: Story<BoardStoryArgs> = {
  name: "A locked sticky takes a reaction",
  play: lockedStickyTakesAReaction,
};

/**
 * The right-click menu has no React row: its rows are the reference whiteboard's (ADR-0417
 * addendum, rule N1).
 */
export const FromTheContextMenu: Story<BoardStoryArgs> = {
  name: "The right-click menu has no React row",
  play: contextMenuHasNoReactRow,
};

/**
 * A locked sticky's menu has no React row either.
 */
export const FromTheMenuOnALockedSticky: Story<BoardStoryArgs> = {
  name: "A locked sticky's menu has no React row",
  play: lockedMenuHasNoReactRow,
};
