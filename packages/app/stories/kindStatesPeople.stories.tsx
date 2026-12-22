/**
 * @module
 * The two shared block states of K9 that the kind states file leaves out (#1741), for each kind
 * that has them, in both themes: held by a person (the holder's outline and name, not an agent's)
 * and a search match (the ring over the block's own box). Played on the real board by the block's
 * id. A drawing, an image, a link card and a board link hold no text the story's stand-in index
 * reads (a link's words come from its page), so they have the first only.
 */
import {
  foundKindRingsItsBlock,
  heldByAPersonNamesTheHolder,
} from "../../../storybook/harness/kindStatePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Kind states, people and search",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story on `fixture` that plays `play` on block `id`.
 */
function on(
  fixture: BoardStoryArgs["fixture"],
  id: string,
  name: string,
  play: (id: string) => Promise<void>,
  extra: Partial<BoardStoryArgs> = {},
): Story<BoardStoryArgs> {
  return { name, args: { fixture, ...extra }, play: () => play(id) };
}

// A link card and a board link, each on the link board by the state it is made in.
const PAGE = { link: "page" } as const;
const BOARD = { link: "ok" } as const;

export const StickyHeldByAPerson = on(
  "per-kind",
  "kind-sticky",
  "Sticky, held by a person",
  heldByAPersonNamesTheHolder,
);
export const StickyFound = on("per-kind", "kind-sticky", "Sticky, a match", foundKindRingsItsBlock);
export const FrameHeldByAPerson = on(
  "per-kind",
  "kind-frame",
  "Frame, held by a person",
  heldByAPersonNamesTheHolder,
);
export const FrameFound = on("per-kind", "kind-frame", "Frame, a match", foundKindRingsItsBlock);
export const TextHeldByAPerson = on(
  "text",
  "text-auto",
  "Text, held by a person",
  heldByAPersonNamesTheHolder,
);
export const TextFound = on("text", "text-auto", "Text, a match", foundKindRingsItsBlock);
export const ShapeHeldByAPerson = on(
  "shape-flow",
  "shape-plan",
  "Shape, held by a person",
  heldByAPersonNamesTheHolder,
);
export const ShapeFound = on("shape-flow", "shape-plan", "Shape, a match", foundKindRingsItsBlock);
export const DiagramHeldByAPerson = on(
  "diagrams",
  "diagram-flow",
  "Diagram, held by a person",
  heldByAPersonNamesTheHolder,
);
export const DiagramFound = on(
  "diagrams",
  "diagram-flow",
  "Diagram, a match",
  foundKindRingsItsBlock,
);
export const LinkCardHeldByAPerson = on(
  "link",
  "link-page",
  "Link card, held by a person",
  heldByAPersonNamesTheHolder,
  PAGE,
);
export const BoardLinkHeldByAPerson = on(
  "link",
  "link-card",
  "Board link, held by a person",
  heldByAPersonNamesTheHolder,
  BOARD,
);
export const MindMapHeldByAPerson = on(
  "mind-map-root",
  "map-root",
  "Mind map, held by a person",
  heldByAPersonNamesTheHolder,
);
export const MindMapFound = on(
  "mind-map-root",
  "map-root",
  "Mind map, a match",
  foundKindRingsItsBlock,
);
export const ImageHeldByAPerson = on(
  "pictures",
  "image-alt",
  "Image, held by a person",
  heldByAPersonNamesTheHolder,
);
export const DrawingHeldByAPerson = on(
  "drawings",
  "stroke-wave",
  "Drawing, held by a person",
  heldByAPersonNamesTheHolder,
);
