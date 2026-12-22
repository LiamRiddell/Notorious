/**
 * @module
 * Parts of the cards the canvas draws or answers for, on the real board in both themes (#1377):
 * a note's header chevron, the activity dot on a folded note someone else edited, a note painted
 * into a picture with its icon, and a link card drawn by the scene far out. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  activityDotOnAFoldedNote,
  chevronFoldsAndOpens,
  linkCardDrawnFarOut,
  noteCopiedAsPicture,
} from "../../../storybook/harness/cardPartPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two notes at 100%, one folded.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Card parts",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "two-notes", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The header chevron folds a selected note and opens a folded one.
 */
export const Chevron: Story<BoardStoryArgs> = {
  name: "The header chevron",
  play: chevronFoldsAndOpens,
};

/**
 * Someone else's edit marks a folded note until it is looked at.
 */
export const ActivityDot: Story<BoardStoryArgs> = {
  name: "The activity dot on a folded note",
  play: activityDotOnAFoldedNote,
};

/**
 * A note copied as a picture, painted with its icon.
 */
export const NoteAsPicture: Story<BoardStoryArgs> = {
  name: "A note copied as a picture",
  args: { fixture: "per-kind" },
  play: noteCopiedAsPicture,
};

/**
 * A link card far out, drawn by the scene.
 */
export const LinkCardFarOut: Story<BoardStoryArgs> = {
  name: "A link card far out",
  args: { fixture: "per-kind" },
  play: linkCardDrawnFarOut,
};
