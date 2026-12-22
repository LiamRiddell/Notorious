/**
 * @module
 * The board's keys on each kind (#1815, ADR-0417), in both themes: an arrow, Shift and an arrow, and
 * Delete mean the same on every kind, each one change and one Ctrl Z (`kindKeyPlays.ts`). The
 * command each key runs is held by `keyMapEveryKind.test.ts`.
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { keysDoTheSameOnTheKind } from "../../../storybook/harness/kindKeyPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Keys by kind",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 0 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story on `fixture` that plays the keys on block `id`.
 */
function on(
  fixture: BoardStoryArgs["fixture"],
  id: string,
  extra: Partial<BoardStoryArgs> = {},
): Story<BoardStoryArgs> {
  return { args: { fixture, ...extra }, play: () => keysDoTheSameOnTheKind(id) };
}

// A link card and a board link, each on the link board by the state it is made in.
const PAGE = { link: "page" } as const;
const BOARD = { link: "ok" } as const;

// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const Note: Story<BoardStoryArgs> = {
  ...on("per-kind", "kind-note"),
  tags: ["unsteady-picture"],
};
// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const Sticky: Story<BoardStoryArgs> = {
  ...on("per-kind", "kind-sticky"),
  tags: ["unsteady-picture"],
};
export const Frame = on("per-kind", "kind-frame");
// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const Text: Story<BoardStoryArgs> = {
  ...on("text", "text-auto"),
  tags: ["unsteady-picture"],
};
// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const Shape: Story<BoardStoryArgs> = {
  ...on("shape-flow", "shape-plan"),
  tags: ["unsteady-picture"],
};
// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const Diagram: Story<BoardStoryArgs> = {
  ...on("diagrams", "diagram-flow"),
  tags: ["unsteady-picture"],
};
// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const LinkCard: Story<BoardStoryArgs> = {
  ...on("link", "link-page", PAGE),
  tags: ["unsteady-picture"],
};
// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const BoardLink: Story<BoardStoryArgs> = {
  ...on("link", "link-card", BOARD),
  tags: ["unsteady-picture"],
};
export const Image = on("pictures", "image-alt");
// Two solo captures of one build differed by 0.2 to 4 percent (29 November 2026); the cause is not found.
export const Drawing: Story<BoardStoryArgs> = {
  ...on("drawings", "stroke-wave"),
  tags: ["unsteady-picture"],
};
export const MindMap = on("mind-map-root", "map-root");
