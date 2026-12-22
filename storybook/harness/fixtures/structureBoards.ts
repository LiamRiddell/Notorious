/**
 * @module
 *
 * The boards of shapes, flows, frames, layers, copies, lines, arranging, spacing and locks.
 */
import type { Point, Rect, SceneBlock } from "@notorious/canvas";
import type { Layer } from "@notorious/model/blocks";
import { SHAPE_TYPES } from "@notorious/model/blocks";
import { shapeLabel } from "@notorious/plugin-shapes/model";
import { type HarnessBoard, note, perKindBoard } from "./baseBoards.ts";

/**
 * The star's text on the shapes board: longer than its text box holds, so a story shows it cut
 * at the outline.
 */
export const LONG_SHAPE_TEXT = "A star with far more to say than fits inside its five points, " +
  "so the text is cut where the outline's text box ends.";

/**
 * How many shapes a row of the shapes board holds.
 */
const SHAPES_PER_ROW = 7;

/**
 * How many of the outlines are the reference whiteboard's basic shapes; the flowchart set follows
 * them.
 */
const BASIC_SHAPES = 21;

/**
 * The shapes board (#49, #131, #994): one shape of each outline, the reference whiteboard's 21
 * basic ones and its 24 flowchart ones, or only the basic ones when `basic` is set, 160 by 120
 * board units, in rows of seven with room between them, each holding its outline's name, but the
 * star, which holds a long text, and the cross, which holds none; the first two take a fill and a
 * dashed border from the palette, so a story shows a styled shape beside the defaults.
 */
export function shapesBoard(basic = false): HarnessBoard {
  const outlines = basic ? SHAPE_TYPES.slice(0, BASIC_SHAPES) : SHAPE_TYPES;
  const blocks = outlines.map((shape, index) =>
    note({
      id: `shape-${shape}`,
      kind: "shape",
      x: (index % SHAPES_PER_ROW) * 220,
      y: Math.floor(index / SHAPES_PER_ROW) * 180,
      w: 160,
      h: 120,
      text: shape === "star" ? LONG_SHAPE_TEXT : shape === "cross" ? "" : shapeLabel(shape),
      style: index === 0
        ? { shape, fill: "light_yellow", borderStyle: "dashed" }
        : index === 1
        ? { shape, fill: "light_blue", border: "blue" }
        : { shape },
    })
  );
  return { blocks, connectors: [], results: [] };
}

/**
 * A small flow for the shape switch story (#114): a rectangle "Plan" joined to a sticky "Ship"
 * below and to its right, so the line leaves the rectangle near its corner and moves onto an
 * oval when the rectangle becomes one.
 */
export function shapeFlowBoard(): HarnessBoard {
  // A rectangle at the origin and a sticky offset down and right, joined by one connector.
  return {
    blocks: [
      note({
        id: "shape-plan",
        kind: "shape",
        x: 0,
        y: 0,
        w: 240,
        h: 140,
        text: "Plan",
      }),
      note({
        id: "sticky-ship",
        kind: "sticky",
        x: 520,
        y: 300,
        w: 200,
        h: 160,
        text: "Ship",
      }),
    ],
    connectors: [{
      id: "line-ship",
      from: "shape-plan",
      to: "sticky-ship",
      label: "",
    }],
    results: [],
  };
}

/**
 * The mind map board (#166): one rounded shape, "Launch", the root a tree is typed from.
 */
export function mindMapBoard(): HarnessBoard {
  return {
    blocks: [
      note({
        id: "map-root",
        kind: "shape",
        x: 0,
        y: 0,
        w: 200,
        h: 100,
        text: "Launch",
        style: { shape: "round_rectangle", fill: "light_blue" },
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * Two frames side by side for the frame selection stories (#174): "Sprint" holding three
 * stickies with empty room between them, and "Parking lot" holding nothing.
 */
export function framesBoard(): HarnessBoard {
  const sticky = (id: string, x: number, y: number, text: string) =>
    note({
      id,
      kind: "sticky",
      x,
      y,
      w: 200,
      h: 160,
      text,
      parent: "frame-sprint",
    });
  // Sprint holds three spaced-out stickies; Parking lot sits to its right, empty.
  return {
    blocks: [
      note({
        id: "frame-sprint",
        kind: "frame",
        x: 0,
        y: 0,
        w: 900,
        h: 560,
        title: "Sprint",
      }),
      sticky("sticky-one", 80, 80, "Plan"),
      sticky("sticky-two", 340, 80, "Build"),
      sticky("sticky-three", 600, 320, "Ship"),
      note({
        id: "frame-empty",
        kind: "frame",
        x: 1000,
        y: 0,
        w: 500,
        h: 400,
        title: "Parking lot",
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * A sub flow (#545, ADR-0216): the frame Checkout holding Cart and Pay, joined, and a frame of
 * its own, Card steps, holding Card, joined from Pay; Browse outside, joined to Cart.
 */
export function subFlowBoard(): HarnessBoard {
  const sticky = (
    id: string,
    x: number,
    y: number,
    text: string,
    parent: string,
  ) => note({ id, kind: "sticky", x, y, w: 200, h: 160, text, parent });
  // Checkout holds Cart, Pay and the frame Card steps, which holds Card; Browse is outside.
  return {
    blocks: [
      note({
        id: "frame-checkout",
        kind: "frame",
        x: 0,
        y: 0,
        w: 1200,
        h: 700,
        title: "Checkout",
      }),
      sticky("sticky-cart", 80, 120, "Cart", "frame-checkout"),
      sticky("sticky-pay", 340, 120, "Pay", "frame-checkout"),
      note({
        id: "frame-card",
        kind: "frame",
        x: 620,
        y: 260,
        w: 500,
        h: 360,
        title: "Card steps",
        parent: "frame-checkout",
      }),
      sticky("sticky-card", 700, 360, "Card", "frame-card"),
      note({
        id: "sticky-browse",
        kind: "sticky",
        x: -500,
        y: 120,
        w: 200,
        h: 160,
        text: "Browse",
      }),
    ],
    connectors: [
      { id: "line-cart-pay", from: "sticky-cart", to: "sticky-pay", label: "" },
      { id: "line-pay-card", from: "sticky-pay", to: "sticky-card", label: "" },
      {
        id: "line-browse-cart",
        from: "sticky-browse",
        to: "sticky-cart",
        label: "",
      },
    ],
    results: [],
  };
}

/**
 * The layers of the layers story (ADR-0134), from the bottom up: Default and "Review" above it.
 */
export const LAYERS_STORY_LAYERS: readonly Layer[] = Object.freeze([
  Object.freeze({
    id: "default",
    name: "Default",
    z: "",
    hidden: false,
    locked: false,
  }),
  Object.freeze({
    id: "layer-review",
    name: "Review",
    z: "V",
    hidden: false,
    locked: false,
  }),
]);

/**
 * The board the layers story starts from (#135, ADR-0134): a sticky on Default keyed above
 * everything, a sticky on "Review" overlapping it keyed below everything, and a frame on "Review"
 * holding a sticky that names no layer, so it is on the frame's.
 */
export function layersBoard(): HarnessBoard {
  const sticky = (
    id: string,
    at: Point,
    text: string,
    fields: Partial<SceneBlock>,
  ) =>
    note({
      id,
      kind: "sticky",
      x: at.x,
      y: at.y,
      w: 200,
      h: 160,
      text,
      ...fields,
    });
  // The Default sticky's key is the highest on the board, the Review sticky's the lowest, so only
  // the layers can put Review's over Default's.
  return {
    blocks: [
      sticky("sticky-default", { x: 0, y: 0 }, "Default", {
        z: "z",
        style: { fill: "light_yellow" },
      }),
      sticky("sticky-review", { x: 120, y: 80 }, "Review", {
        z: "1",
        layer: "layer-review",
        style: { fill: "light_blue" },
      }),
      note({
        id: "frame-review",
        kind: "frame",
        x: 420,
        y: 0,
        w: 400,
        h: 320,
        title: "Notes",
        z: "0",
        layer: "layer-review",
      }),
      // Named no layer, it is on its frame's.
      sticky("sticky-framed", { x: 480, y: 80 }, "Framed", {
        parent: "frame-review",
        z: "2",
      }),
    ],
    connectors: [],
    results: [],
    layers: LAYERS_STORY_LAYERS,
  };
}

/**
 * The board the copying stories start from (#192, #126): a frame "Plan" holding two stickies
 * joined by a connector, and a lone sticky below it with room to its right.
 */
export function copiesBoard(): HarnessBoard {
  const sticky = (
    id: string,
    x: number,
    y: number,
    text: string,
    parent?: string,
  ) =>
    note({
      id,
      kind: "sticky",
      x,
      y,
      w: 200,
      h: 160,
      text,
      ...(parent ? { parent } : {}),
    });
  // The frame holds Flights and Hotels, joined; the lone Budget sticky sits below it.
  return {
    blocks: [
      note({
        id: "frame-plan",
        kind: "frame",
        x: 0,
        y: 0,
        w: 640,
        h: 320,
        title: "Plan",
      }),
      sticky("sticky-flights", 60, 80, "Flights", "frame-plan"),
      sticky("sticky-hotels", 380, 80, "Hotels", "frame-plan"),
      sticky("sticky-lone", 0, 420, "Budget"),
    ],
    connectors: [{
      id: "line-plan",
      from: "sticky-flights",
      to: "sticky-hotels",
      label: "",
    }],
    results: [],
  };
}

/**
 * The board the buried line story starts from (#187, ADR-0125): two stickies joined by a straight
 * line, and a third sticky stacked above the line, over its middle, so it covers the line there.
 */
export function buriedLineBoard(): HarnessBoard {
  // Each sticky with its own key: the line's key, V3, sits between the two it joins and the cover.
  const sticky = (
    id: string,
    x: number,
    text: string,
    z: string,
    fill: string,
  ) =>
    note({
      id,
      kind: "sticky",
      x,
      y: 0,
      w: 200,
      h: 160,
      text,
      z,
      style: { fill },
    });
  return {
    blocks: [
      sticky("sticky-from", 0, "From", "V1", "light_yellow"),
      sticky("sticky-to", 700, "To", "V2", "light_yellow"),
      sticky("sticky-cover", 330, "Cover", "V4", "light_blue"),
    ],
    connectors: [{
      id: "line-under",
      from: "sticky-from",
      to: "sticky-to",
      label: "",
      z: "V3",
    }],
    results: [],
  };
}

/**
 * The board the Arrange story starts from (#191): three stickies overlapping down to the right,
 * listed from the bottom up, so they stack back, middle, front, with a corner all three cover.
 */
export function arrangeBoard(): HarnessBoard {
  const sticky = (id: string, at: number, text: string, fill: string) =>
    note({
      id,
      kind: "sticky",
      x: at,
      y: at,
      w: 220,
      h: 200,
      text,
      style: { fill },
    });
  return {
    blocks: [
      sticky("sticky-back", 0, "Back", "light_yellow"),
      sticky("sticky-middle", 80, "Middle", "pink"),
      sticky("sticky-front", 160, "Front", "light_blue"),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The board the Spacing story starts from (#986): two stickies 600 apart in a row and a third
 * below them, which a play drags up into the gap between them.
 */
export function spacingBoard(): HarnessBoard {
  const sticky = (id: string, x: number, y: number, text: string) =>
    note({ id, kind: "sticky", x, y, w: 200, h: 200, text });
  return {
    blocks: [
      sticky("sticky-left", 0, 0, "Left"),
      sticky("sticky-right", 800, 0, "Right"),
      sticky("sticky-drag", 300, 400, "Drag me"),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The board the Locked story starts from (#136): a locked yellow sticky with a free note beside
 * it; a locked frame holding a free sticky; and a free frame holding a locked sticky, which goes
 * with it when it moves. Who locked each is a person, Ana.
 */
export function lockedBoard(): HarnessBoard {
  // Locked by a person, Ana.
  const locked = {
    locked: true,
    lockedBy: { kind: "person", name: "Ana" },
  } as const;
  const frame = (id: string, x: number, title: string) =>
    note({ id, kind: "frame", x, y: 300, w: 500, h: 400, title });
  const sticky = (
    id: string,
    place: Rect,
    text: string,
    parent: string | null,
  ) => note({ id, kind: "sticky", ...place, text, parent });
  return {
    blocks: [
      { ...frame("frame-locked", 0, "Locked frame"), ...locked },
      frame("frame-free", 600, "Free frame"),
      {
        ...sticky("sticky-locked", rect(0, 0, 220, 200), "Locked", null),
        ...locked,
      },
      note({
        id: "note-free",
        x: 300,
        y: 0,
        title: "Free note",
        text: "Move me",
      }),
      sticky(
        "sticky-inside",
        rect(60, 400, 220, 200),
        "In the locked frame",
        "frame-locked",
      ),
      {
        ...sticky(
          "sticky-carried",
          rect(660, 400, 220, 200),
          "Locked, carried",
          "frame-free",
        ),
        ...locked,
      },
    ],
    connectors: [],
    results: [],
  };
}

/**
 * A rectangle at x, y, `w` wide and `h` high.
 */
export function rect(x: number, y: number, w: number, h: number): Rect {
  return { x, y, w, h };
}

/**
 * The block of one kind from the per kind board, alone: `kind-note`, `kind-sticky` or
 * `kind-frame`. A kind the board has no block of gives an empty board.
 */
export function singleBlockBoard(kind: string): HarnessBoard {
  const board = perKindBoard();
  const blocks = board.blocks.filter((block) => block.kind === kind);
  const ids = new Set(blocks.map((block) => block.id));
  return {
    blocks,
    connectors: [],
    results: board.results.filter((result) => ids.has(result.block)),
  };
}
