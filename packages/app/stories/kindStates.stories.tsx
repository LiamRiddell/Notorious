/**
 * @module
 * The shared block states and the 35% swap for each kind (#1741 K9, #1838 C10), one story each in
 * both themes, played by the id of the kind's block on its board (`kindStatePlays.ts`): locked in
 * place, held by an agent, far out, at 25%, and at 34% and 36% either side of the swap. The note's
 * own states keep their stories in `note.stories.tsx`.
 */
import { titleHoldsAcrossTheSwap } from "../../../storybook/harness/bodyPairPlays.ts";
import {
  heldKindDrawsNoEdge,
  kindAtTheSwap,
  kindDrawnByTheBoard,
  lockedKindHasNoHandles,
  pairHoldsWithinAPixel,
} from "../../../storybook/harness/kindStatePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Kind states",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story on `fixture` at `zoom` that plays `play` on block `id`.
 */
function on(
  fixture: BoardStoryArgs["fixture"],
  id: string,
  zoom: number,
  name: string,
  play: (id: string) => Promise<void>,
  extra: Partial<BoardStoryArgs> = {},
): Story<BoardStoryArgs> {
  return { name, args: { fixture, zoom, ...extra }, play: () => play(id) };
}

export const StickyLocked = on(
  "per-kind",
  "kind-sticky",
  1,
  "Sticky, locked",
  lockedKindHasNoHandles,
);
export const StickyHeld = on(
  "per-kind",
  "kind-sticky",
  1,
  "Sticky, held by an agent",
  heldKindDrawsNoEdge,
);
export const StickyFar = on("per-kind", "kind-sticky", 0.1, "Sticky, far out", kindDrawnByTheBoard);
export const StickyMiddle = on("per-kind", "kind-sticky", 0.25, "Sticky, 25%", kindDrawnByTheBoard);
export const StickyUnder = on(
  "per-kind",
  "kind-sticky",
  0.34,
  "Sticky, 34%",
  (id) => kindAtTheSwap(id, false),
);
export const StickyOver = on(
  "per-kind",
  "kind-sticky",
  0.36,
  "Sticky, 36%",
  (id) => kindAtTheSwap(id, true),
);

export const FrameLocked = on("per-kind", "kind-frame", 1, "Frame, locked", lockedKindHasNoHandles);
export const FrameHeld = on(
  "per-kind",
  "kind-frame",
  1,
  "Frame, held by an agent",
  heldKindDrawsNoEdge,
);
export const FrameFar = on(
  "per-kind",
  "kind-frame",
  0.1,
  "Frame, far out",
  (id) => kindDrawnByTheBoard(id, false),
);
export const FrameMiddle = on("per-kind", "kind-frame", 0.25, "Frame, 25%", kindDrawnByTheBoard);
export const FrameUnder = on(
  "per-kind",
  "kind-frame",
  0.34,
  "Frame, 34%",
  (id) => kindAtTheSwap(id, false),
);
export const FrameOver = on(
  "per-kind",
  "kind-frame",
  0.36,
  "Frame, 36%",
  (id) => kindAtTheSwap(id, true),
);

export const TextLocked = on("text", "text-auto", 1, "Text, locked", lockedKindHasNoHandles);
export const TextHeld = on("text", "text-auto", 1, "Text, held by an agent", heldKindDrawsNoEdge);

/**
 * The kinds that draw no fill at their middle (a diagram, a picture, a stroke): far out and at 25%
 * the board draws them and no kit card is mounted, and the swap holds as for every kind.
 */
export const ShapeLocked = on(
  "shape-flow",
  "shape-plan",
  1,
  "Shape, locked",
  lockedKindHasNoHandles,
);
export const ShapeHeld = on(
  "shape-flow",
  "shape-plan",
  1,
  "Shape, held by an agent",
  heldKindDrawsNoEdge,
);
export const ShapeFar = on("shape-flow", "shape-plan", 0.1, "Shape, far out", kindDrawnByTheBoard);
export const ShapeMiddle = on("shape-flow", "shape-plan", 0.25, "Shape, 25%", kindDrawnByTheBoard);
export const ShapeUnder = on(
  "shape-flow",
  "shape-plan",
  0.34,
  "Shape, 34%",
  (id) => kindAtTheSwap(id, false),
);
export const ShapeOver = on(
  "shape-flow",
  "shape-plan",
  0.36,
  "Shape, 36%",
  (id) => kindAtTheSwap(id, true),
);

export const DiagramLocked = on(
  "diagrams",
  "diagram-flow",
  1,
  "Diagram, locked",
  lockedKindHasNoHandles,
);
export const DiagramHeld = on(
  "diagrams",
  "diagram-flow",
  1,
  "Diagram, held by an agent",
  heldKindDrawsNoEdge,
);
export const DiagramFar = on(
  "diagrams",
  "diagram-flow",
  0.1,
  "Diagram, far out",
  (id) => kindDrawnByTheBoard(id, false),
);
export const DiagramMiddle = on(
  "diagrams",
  "diagram-flow",
  0.25,
  "Diagram, 25%",
  (id) => kindDrawnByTheBoard(id, false),
);
export const DiagramUnder = on(
  "diagrams",
  "diagram-flow",
  0.34,
  "Diagram, 34%",
  (id) => kindAtTheSwap(id, false),
);
export const DiagramOver = on(
  "diagrams",
  "diagram-flow",
  0.36,
  "Diagram, 36%",
  (id) => kindAtTheSwap(id, true),
);

export const ImageLocked = on("pictures", "image-alt", 1, "Image, locked", lockedKindHasNoHandles);
export const ImageHeld = on(
  "pictures",
  "image-alt",
  1,
  "Image, held by an agent",
  heldKindDrawsNoEdge,
);
export const ImageFar = on(
  "pictures",
  "image-alt",
  0.1,
  "Image, far out",
  (id) => kindDrawnByTheBoard(id, false),
);
export const ImageMiddle = on(
  "pictures",
  "image-alt",
  0.25,
  "Image, 25%",
  (id) => kindDrawnByTheBoard(id, false),
);

export const ImageUnder = on(
  "pictures",
  "image-alt",
  0.34,
  "Image, 34%",
  (id) => kindAtTheSwap(id, false),
);
export const ImageOver = on(
  "pictures",
  "image-alt",
  0.36,
  "Image, 36%",
  (id) => kindAtTheSwap(id, true),
);

export const DrawingLocked = on(
  "drawings",
  "stroke-wave",
  1,
  "Drawing, locked",
  lockedKindHasNoHandles,
);
export const DrawingHeld = on(
  "drawings",
  "stroke-wave",
  1,
  "Drawing, held by an agent",
  heldKindDrawsNoEdge,
);
export const DrawingFar = on(
  "drawings",
  "stroke-wave",
  0.1,
  "Drawing, far out",
  (id) => kindDrawnByTheBoard(id, false),
);
export const DrawingMiddle = on(
  "drawings",
  "stroke-wave",
  0.25,
  "Drawing, 25%",
  (id) => kindDrawnByTheBoard(id, false),
);

export const DrawingUnder = on(
  "drawings",
  "stroke-wave",
  0.34,
  "Drawing, 34%",
  (id) => kindAtTheSwap(id, false),
);
export const DrawingOver = on(
  "drawings",
  "stroke-wave",
  0.36,
  "Drawing, 36%",
  (id) => kindAtTheSwap(id, true),
);

// A link card and a board link, each on the link board by the state it is made in.
const PAGE = { link: "page" } as const;
const BOARD = { link: "ok" } as const;
export const LinkCardLocked = on(
  "link",
  "link-page",
  1,
  "Link card, locked",
  lockedKindHasNoHandles,
  PAGE,
);
export const LinkCardHeld = on(
  "link",
  "link-page",
  1,
  "Link card, held by an agent",
  heldKindDrawsNoEdge,
  PAGE,
);
export const LinkCardFar = on(
  "link",
  "link-page",
  0.1,
  "Link card, far out",
  (id) => kindDrawnByTheBoard(id, false),
  PAGE,
);
export const LinkCardMiddle = on(
  "link",
  "link-page",
  0.25,
  "Link card, 25%",
  (id) => kindDrawnByTheBoard(id, false),
  PAGE,
);
export const LinkCardUnder = on(
  "link",
  "link-page",
  0.34,
  "Link card, 34%",
  (id) => kindAtTheSwap(id, false),
  PAGE,
);
export const LinkCardOver = on(
  "link",
  "link-page",
  0.36,
  "Link card, 36%",
  (id) => kindAtTheSwap(id, true),
  PAGE,
);
export const BoardLinkLocked = on(
  "link",
  "link-card",
  1,
  "Board link, locked",
  lockedKindHasNoHandles,
  BOARD,
);
export const BoardLinkHeld = on(
  "link",
  "link-card",
  1,
  "Board link, held by an agent",
  heldKindDrawsNoEdge,
  BOARD,
);
export const BoardLinkFar = on(
  "link",
  "link-card",
  0.1,
  "Board link, far out",
  (id) => kindDrawnByTheBoard(id, false),
  BOARD,
);
export const BoardLinkMiddle = on(
  "link",
  "link-card",
  0.25,
  "Board link, 25%",
  (id) => kindDrawnByTheBoard(id, false),
  BOARD,
);
export const BoardLinkUnder = on(
  "link",
  "link-card",
  0.34,
  "Board link, 34%",
  (id) => kindAtTheSwap(id, false),
  BOARD,
);
export const BoardLinkOver = on(
  "link",
  "link-card",
  0.36,
  "Board link, 36%",
  (id) => kindAtTheSwap(id, true),
  BOARD,
);

// The pair either side of the 35% swap, measured: a header, or none, is the same at 34% and 36%.
// Each runs at every pixel ratio too, since a pixel's rounding is where a jump hides; the tag is
// written out on the story because Storybook reads a story's tags from the file's own text.
export const PairNote: Story<BoardStoryArgs> = {
  ...on(
    "per-kind",
    "kind-note",
    0.35,
    "Note, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};
export const PairSticky: Story<BoardStoryArgs> = {
  ...on(
    "per-kind",
    "kind-sticky",
    0.35,
    "Sticky, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};
export const PairFrame: Story<BoardStoryArgs> = {
  ...on(
    "per-kind",
    "kind-frame",
    0.35,
    "Frame, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};
export const PairText: Story<BoardStoryArgs> = {
  ...on("text", "text-auto", 0.35, "Text, pair measured", pairHoldsWithinAPixel),
  tags: ["pixel-ratios"],
};
export const PairShape: Story<BoardStoryArgs> = {
  ...on(
    "shape-flow",
    "shape-plan",
    0.35,
    "Shape, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};
export const PairDiagram: Story<BoardStoryArgs> = {
  ...on(
    "diagrams",
    "diagram-flow",
    0.35,
    "Diagram, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};
export const PairLinkCard: Story<BoardStoryArgs> = {
  ...on(
    "link",
    "link-page",
    0.35,
    "LinkCard, pair measured",
    pairHoldsWithinAPixel,
    { link: "page" },
  ),
  tags: ["pixel-ratios"],
};
export const PairBoardLink: Story<BoardStoryArgs> = {
  ...on(
    "link",
    "link-card",
    0.35,
    "BoardLink, pair measured",
    pairHoldsWithinAPixel,
    { link: "ok" },
  ),
  tags: ["pixel-ratios"],
};
export const PairImage: Story<BoardStoryArgs> = {
  ...on(
    "pictures",
    "image-alt",
    0.35,
    "Image, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};
// The body of the pair, measured: the title the board draws at 34% sits where and as large as the
// title of the kit's card at 36%, within one board unit, in both themes of the picture gate.
export const BodyLinkCard: Story<BoardStoryArgs> = {
  ...on(
    "link",
    "link-page",
    0.35,
    "LinkCard, body measured",
    (id) => titleHoldsAcrossTheSwap(id, { selector: "[data-link-title]", align: "left" }),
    { link: "page-titled" },
  ),
  tags: ["pixel-ratios"],
};
export const BodyLinkCardLong: Story<BoardStoryArgs> = {
  ...on(
    "link",
    "link-page",
    0.35,
    "LinkCard, body measured, long title",
    (id) => titleHoldsAcrossTheSwap(id, { selector: "[data-link-title]", align: "left" }),
    { link: "page-long" },
  ),
  tags: ["pixel-ratios"],
};
export const BodyLinkCardRtl: Story<BoardStoryArgs> = {
  ...on(
    "link",
    "link-page",
    0.35,
    "LinkCard, body measured, right to left title",
    (id) => titleHoldsAcrossTheSwap(id, { selector: "[data-link-title]", align: "right" }),
    { link: "page-rtl" },
  ),
  tags: ["pixel-ratios"],
};
export const BodyLinkCardEmoji: Story<BoardStoryArgs> = {
  ...on(
    "link",
    "link-page",
    0.35,
    "LinkCard, body measured, emoji title",
    (id) => titleHoldsAcrossTheSwap(id, { selector: "[data-link-title]", align: "left" }),
    { link: "page-emoji" },
  ),
  tags: ["pixel-ratios"],
};
export const BodyLinkCardScript: Story<BoardStoryArgs> = {
  ...on(
    "link",
    "link-page",
    0.35,
    "LinkCard, body measured, script-shaped title",
    (id) => titleHoldsAcrossTheSwap(id, { selector: "[data-link-title]", align: "left" }),
    { link: "page-script" },
  ),
  tags: ["pixel-ratios"],
};
export const BodyImagePlaceholder: Story<BoardStoryArgs> = {
  ...on(
    "pictures",
    "image-broken",
    0.35,
    "Image placeholder, body measured",
    (id) =>
      titleHoldsAcrossTheSwap(id, { selector: "[data-image-placeholder] span", align: "center" }),
  ),
  tags: ["pixel-ratios"],
};
export const PairDrawing: Story<BoardStoryArgs> = {
  ...on(
    "drawings",
    "stroke-wave",
    0.35,
    "Drawing, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};
export const PairMindMap: Story<BoardStoryArgs> = {
  ...on(
    "mind-map-root",
    "map-root",
    0.35,
    "MindMap, pair measured",
    pairHoldsWithinAPixel,
  ),
  tags: ["pixel-ratios"],
};

// A mind map's root is a shape, so its states are the shape's, on the mind map board.
export const MindMapLocked = on(
  "mind-map-root",
  "map-root",
  1,
  "Mind map, locked",
  lockedKindHasNoHandles,
);
export const MindMapHeld = on(
  "mind-map-root",
  "map-root",
  1,
  "Mind map, held by an agent",
  heldKindDrawsNoEdge,
);
export const MindMapFar = on(
  "mind-map-root",
  "map-root",
  0.1,
  "Mind map, far out",
  kindDrawnByTheBoard,
);
export const MindMapMiddle = on(
  "mind-map-root",
  "map-root",
  0.25,
  "Mind map, 25%",
  kindDrawnByTheBoard,
);
// The root is under 24 px high on screen here, so by the level of detail rule (ADR-0091, `FAR_HEIGHT` in
// levelOfDetail.ts) the board draws it as a far tile at 34% and the kit's card takes over at 36%: the
// tile's fill and the card's outline are different by design, as for every block that small.
export const MindMapUnder = on(
  "mind-map-root",
  "map-root",
  0.34,
  "Mind map, 34%",
  (id) => kindAtTheSwap(id, false),
);
export const MindMapOver = on(
  "mind-map-root",
  "map-root",
  0.36,
  "Mind map, 36%",
  (id) => kindAtTheSwap(id, true),
);
