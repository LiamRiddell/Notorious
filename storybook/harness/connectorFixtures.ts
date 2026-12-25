/**
 * @module
 * The connectors board for their stories (#41, ADR-0083): a sticky in the middle joined to four
 * blocks around it, one connector for each kind of end: two `auto` ends meeting center to center,
 * a side's middle to another side's middle, a side to an exact point, an `auto` end aiming at a
 * side of a note, and a side to a free end on the empty board (ADR-0089).
 */
import { CONNECTOR_CAPS, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * A sticky with its defaults filled in.
 */
function sticky(id: string, x: number, y: number, text: string): SceneBlock {
  return {
    id,
    kind: "sticky",
    x,
    y,
    w: 220,
    h: 220,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The connectors board: "Plan" in the middle, "Book" to its right, "Ask" above it, "Pack" below
 * and to the left, and a note "Budget" below and to the right.
 */
export function connectorsBoard(): HarnessBoard {
  // The blocks sit well apart, so every line is long enough to show its arrowhead.
  const budget: SceneBlock = {
    ...sticky("note-budget", 520, 460, "Flights 840"),
    kind: "note",
    w: 300,
    h: 160,
    title: "Budget",
  };
  return {
    blocks: [
      sticky("sticky-plan", 0, 0, "Plan"),
      sticky("sticky-book", 560, 0, "Book"),
      sticky("sticky-ask", 0, -520, "Ask"),
      sticky("sticky-pack", -560, 460, "Pack"),
      budget,
    ],
    connectors: [
      { id: "line-auto", from: "sticky-plan", to: "sticky-book", label: "" },
      {
        id: "line-sides",
        from: "sticky-plan",
        to: "sticky-ask",
        label: "",
        fromAnchor: "top",
        toAnchor: "bottom",
      },
      {
        id: "line-point",
        from: "sticky-plan",
        to: "sticky-pack",
        label: "",
        fromAnchor: "left",
        toAnchor: { x: 1, y: 0.25 },
      },
      {
        id: "line-aimed",
        from: "sticky-plan",
        to: "note-budget",
        label: "",
        toAnchor: "left",
      },
      // A free end (ADR-0089), on the empty board below Plan.
      {
        id: "line-free",
        from: "sticky-plan",
        to: { x: 110, y: 400 },
        label: "",
        fromAnchor: "bottom",
      },
    ],
    results: [],
  };
}

/**
 * The connectors board with the line from Plan to Book locked in place by Ana (#1099), and the
 * others free: the locked line shows a padlock, offers no end or bend handles and refuses every
 * change until it is unlocked.
 */
export function lockedLinesBoard(): HarnessBoard {
  const board = connectorsBoard();
  return {
    ...board,
    connectors: board.connectors.map((line) =>
      line.id === "line-auto"
        ? { ...line, locked: true, lockedBy: { kind: "person", name: "Ana" } }
        : line
    ),
  };
}

/**
 * How many times larger the far group of the line marks board is than the near one.
 */
const FAR_SCALE = 8;

/**
 * The line marks board (#1831): a labeled line from a sticky "Ask" that bends once and ends free,
 * with a sticky "Book" for a play to hold its end over. It is there twice: a near group small
 * enough to show whole at 400%, its ids starting with `near-`, and a far group eight times as
 * large to show at 25%, its ids starting with `far-`.
 */
export function lineMarksBoard(): HarnessBoard {
  // Both groups are the same drawing, so a play finds its way in either by the ids alone.
  const groups = [
    { name: "near", left: 0, scale: 1 },
    { name: "far", left: 4000, scale: FAR_SCALE },
  ];
  return {
    blocks: groups.flatMap(({ name, left, scale }) => {
      const size = { w: 70 * scale, h: 50 * scale };
      return [
        { ...sticky(`${name}-ask`, left, 0, "Ask"), ...size },
        { ...sticky(`${name}-book`, left + 200 * scale, 0, "Book"), ...size },
      ];
    }),
    connectors: groups.map(({ name, left, scale }) => ({
      id: `${name}-line`,
      from: `${name}-ask`,
      to: { x: left + 200 * scale, y: 120 * scale },
      label: "",
      labels: [{ id: "l1", text: "Approved", position: 0.3 }],
      waypoints: [{ x: left + 120 * scale, y: 100 * scale }],
      fromAnchor: "bottom" as const,
      style: { shape: "straight" as const },
    })),
    results: [],
  };
}

/**
 * The widths the arrowheads sheet draws every cap at, in board units.
 */
export const SHEET_WIDTHS = Object.freeze([1, 4, 12]);

/**
 * The arrowheads sheet (#90): every cap at both ends of a free line, a row a cap and a column a
 * width, and two stickies joined by a plain line for the toolbar to set a cap on.
 */
export function arrowheadsBoard(): HarnessBoard {
  const lines = CONNECTOR_CAPS.flatMap((cap, row) =>
    SHEET_WIDTHS.map((width, column) => ({
      id: `cap-${cap}-${width}`,
      from: { x: column * 360, y: row * 90 },
      to: { x: column * 360 + 280, y: row * 90 },
      label: "",
      style: { startCap: cap, endCap: cap, width },
    }))
  );
  // A frame behind the sheet, so fitting the board shows every line; the stickies beside it.
  const sheet: SceneBlock = {
    ...sticky("frame-sheet", -60, -60, ""),
    kind: "frame",
    w: 1160,
    h: 1540,
    title: "Arrowheads",
  };
  return {
    blocks: [
      sheet,
      sticky("sticky-from", -560, 200, "From"),
      sticky("sticky-to", -560, 900, "To"),
    ],
    connectors: [
      ...lines,
      { id: "line-joined", from: "sticky-from", to: "sticky-to", label: "" },
    ],
    results: [],
  };
}

/**
 * The widths the line styles sheet draws each style at (#96).
 */
export const STYLE_SHEET_WIDTHS = Object.freeze([1, 4, 24]);

/**
 * The colors it draws each style in: the theme's own, two palette colors and a custom one.
 */
export const STYLE_SHEET_COLORS = Object.freeze([
  "auto",
  "blue",
  "red",
  "#2f855a",
]);

/**
 * The line styles sheet (#96): solid, dashed and dotted in four colors, a row each, at widths 1, 4
 * and 24, a column each; and two stickies joined by a plain line for the toolbar to style.
 */
export function lineStylesBoard(): HarnessBoard {
  // A row a style in a color, a column a width.
  const strokes = ["solid", "dashed", "dotted"] as const;
  const rows = strokes.flatMap((stroke) => STYLE_SHEET_COLORS.map((color) => ({ stroke, color })));
  const lines = rows.flatMap(({ stroke, color }, row) =>
    STYLE_SHEET_WIDTHS.map((width, column) => ({
      id: `style-${stroke}-${row}-${width}`,
      from: { x: column * 420, y: row * 90 },
      to: { x: column * 420 + 340, y: row * 90 },
      label: "",
      style: { stroke, color, width, endCap: "none" as const },
    }))
  );
  // A frame behind the sheet, so fitting the board shows every line; the stickies beside it.
  const sheet: SceneBlock = {
    ...sticky("frame-styles", -60, -60, ""),
    kind: "frame",
    w: 1340,
    h: rows.length * 90 + 60,
    title: "Line styles",
  };
  return {
    blocks: [
      sheet,
      sticky("sticky-from", -560, 100, "From"),
      sticky("sticky-to", -560, 700, "To"),
    ],
    connectors: [...lines, {
      id: "line-joined",
      from: "sticky-from",
      to: "sticky-to",
      label: "",
    }],
    results: [],
  };
}

/**
 * The flowing lines board (#514): four pairs of stickies, joined by a line that flows forward,
 * one that flows backward, a dashed one that flows, and one that sets no flow and stays still.
 */
export function flowingLinesBoard(): HarnessBoard {
  const flows = [
    { id: "flow-forward", style: { flow: "forward" as const } },
    {
      id: "flow-backward",
      style: { flow: "backward" as const, color: "blue" },
    },
    {
      id: "flow-dashed",
      style: { flow: "forward" as const, stroke: "dashed" as const, width: 4 },
    },
    { id: "flow-still", style: { width: 4 } },
  ];
  const blocks: SceneBlock[] = [];
  const connectors: HarnessBoard["connectors"][number][] = [];
  flows.forEach(({ id, style }, row) => {
    blocks.push(
      sticky(`${id}-a`, 0, row * 320, "From"),
      sticky(`${id}-b`, 700, row * 320, "To"),
    );
    connectors.push({ id, from: `${id}-a`, to: `${id}-b`, label: "", style });
  });
  return { blocks, connectors, results: [] };
}

/**
 * The line jumps board (#165): two elbowed lines that cross once, the upper one with jumps on, so
 * it hops over the lower one in a small arc; a second pair crosses with jumps off and stays plain.
 */
export function lineJumpsBoard(): HarnessBoard {
  const blocks: SceneBlock[] = [
    sticky("jump-a", 0, 0, "From"),
    sticky("jump-b", 700, 600, "To"),
    sticky("jump-c", 0, 400, "From"),
    sticky("jump-d", 900, 0, "To"),
    sticky("plain-a", 0, 1400, "From"),
    sticky("plain-b", 700, 2000, "To"),
    sticky("plain-c", 0, 1800, "From"),
    sticky("plain-d", 900, 1400, "To"),
  ];
  // Each pair crosses once; only the upper line of the first pair sets jumps.
  const elbow = { shape: "elbowed" as const, width: 4 };
  const connectors: HarnessBoard["connectors"][number][] = [
    { id: "jump-lower", from: "jump-a", to: "jump-b", label: "", style: elbow },
    {
      id: "jump-upper",
      from: "jump-c",
      to: "jump-d",
      label: "",
      style: { ...elbow, jumps: "on" as const },
    },
    {
      id: "plain-lower",
      from: "plain-a",
      to: "plain-b",
      label: "",
      style: elbow,
    },
    {
      id: "plain-upper",
      from: "plain-c",
      to: "plain-d",
      label: "",
      style: elbow,
    },
  ];
  return { blocks, connectors, results: [] };
}

/**
 * The go-around board (#522): two elbowed lines between the same pair of stickies with a third
 * sticky between them; the upper line sets avoid and bends round the third sticky, the lower one
 * leaves it as the elbow router chose and runs through it.
 */
export function lineAvoidBoard(): HarnessBoard {
  // The upper pair sets avoid; the lower pair is the same layout left to the router.
  const box = { w: 160, h: 160 };
  const blocks: SceneBlock[] = [
    { ...sticky("avoid-from", 0, 0, "From"), ...box },
    { ...sticky("avoid-wall", 500, 0, "In the way"), ...box },
    { ...sticky("avoid-to", 1000, 0, "To"), ...box },
    { ...sticky("plain-from", 0, 800, "From"), ...box },
    { ...sticky("plain-wall", 500, 800, "In the way"), ...box },
    { ...sticky("plain-to", 1000, 800, "To"), ...box },
  ];
  const elbow = { shape: "elbowed" as const, width: 4 };
  const connectors: HarnessBoard["connectors"][number][] = [
    {
      id: "avoid-line",
      from: "avoid-from",
      to: "avoid-to",
      label: "",
      style: { ...elbow, avoid: "on" as const },
    },
    {
      id: "plain-line",
      from: "plain-from",
      to: "plain-to",
      label: "",
      style: elbow,
    },
  ];
  return { blocks, connectors, results: [] };
}

/**
 * The sides of a block, in the order the elbowed sheet lays them out.
 */
export const ELBOW_SIDES = Object.freeze(
  ["top", "right", "bottom", "left"] as const,
);

/**
 * The elbowed connectors sheet (#57): for every pair of sides, a cell of two stickies, the second
 * below and to the right of the first, joined from the first's side to the second's by an elbowed
 * line; and below the sheet "Hub" and "Mover", joined by an elbowed line with `auto` ends, for a
 * play to drag Mover around Hub.
 */
export function elbowedBoard(
  shape: "elbowed" | "curved" = "elbowed",
): HarnessBoard {
  const cell = { w: 760, h: 620 };
  const blocks: SceneBlock[] = [];
  const connectors: HarnessBoard["connectors"][number][] = [];
  // A row for each side of the first sticky, a column for each side of the second.
  ELBOW_SIDES.forEach((fromSide, row) => {
    ELBOW_SIDES.forEach((toSide, column) => {
      const x = column * cell.w;
      const y = row * cell.h;
      const from = `elbow-${fromSide}-${toSide}-a`;
      const to = `elbow-${fromSide}-${toSide}-b`;
      blocks.push(
        { ...sticky(from, x, y, fromSide), w: 160, h: 160 },
        { ...sticky(to, x + 380, y + 300, toSide), w: 160, h: 160 },
      );
      connectors.push({
        id: `line-${fromSide}-${toSide}`,
        from,
        to,
        label: "",
        fromAnchor: fromSide,
        toAnchor: toSide,
        style: { shape },
      });
    });
  });
  // Hub and Mover below the sheet, their line's ends left to choose their sides.
  const below = ELBOW_SIDES.length * cell.h + 200;
  blocks.push(
    sticky("sticky-hub", 1200, below, "Hub"),
    sticky("sticky-mover", 1800, below + 400, "Mover"),
  );
  connectors.push({
    id: "line-moving",
    from: "sticky-hub",
    to: "sticky-mover",
    label: "",
    style: { shape },
  });
  return { blocks, connectors, results: [] };
}

/**
 * The curved connectors board (#85): the sheet of every side pair with curved lines, Hub and Mover
 * joined by a curved line, and "Left" and "Right" below them joined by a straight line a play
 * switches to curved from the toolbar and then clicks at its middle.
 */
export function curvedBoard(): HarnessBoard {
  const sheet = elbowedBoard("curved");
  const below = ELBOW_SIDES.length * 620 + 200;
  return {
    blocks: [
      ...sheet.blocks,
      sticky("sticky-straight-a", 200, below, "Left"),
      sticky("sticky-straight-b", 700, below + 500, "Right"),
    ],
    connectors: [
      ...sheet.connectors,
      {
        id: "line-switch",
        from: "sticky-straight-a",
        to: "sticky-straight-b",
        label: "",
        fromAnchor: "right",
        toAnchor: "top",
      },
    ],
    results: [],
  };
}

/**
 * The connector labels board (#67): "Plan" joined to four stickies by lines with labels: a
 * short one at the middle, a long one that wraps and keeps its line break, two on one elbowed
 * line, one turned with a slanting line, and one written right to left; and a line from before
 * labels had places with its one label string.
 */
export function lineLabelsBoard(): HarnessBoard {
  // Plan in the middle, a sticky for each line around it.
  return {
    blocks: [
      sticky("sticky-plan", 0, 0, "Plan"),
      sticky("sticky-book", 700, 0, "Book"),
      sticky("sticky-pack", 450, 650, "Pack"),
      sticky("sticky-ask", -700, 500, "Ask"),
      sticky("sticky-go", -700, -500, "Go"),
      sticky("sticky-old", 0, -600, "Old"),
      sticky("sticky-new", -700, 0, "New"),
      sticky("sticky-big", 700, -500, "Big"),
    ],
    connectors: labelLines(),
    results: [],
  };
}

/**
 * A line out of "Plan" to the sticky `to`, with `fields` laid over the defaults.
 */
function line(
  id: string,
  to: string,
  fields: Partial<HarnessBoard["connectors"][number]>,
): HarnessBoard["connectors"][number] {
  return {
    id,
    from: "sticky-plan",
    to,
    label: "",
    ...fields,
  };
}

/**
 * The lines of the connector labels board: a line for each kind of label, then one from before
 * labels had places.
 */
function labelLines(): HarnessBoard["connectors"] {
  return [
    line("line-short", "sticky-book", {
      style: { shape: "straight" },
      labels: [{ id: "l1", text: "yes", position: 0.5 }],
    }),
    line("line-long", "sticky-pack", {
      fromAnchor: "bottom",
      style: { shape: "elbowed" },
      labels: [
        {
          id: "l1",
          text: "after the budget is signed off\nand the dates are fixed",
          position: 0.3,
        },
        { id: "l2", text: "then", position: 0.85 },
      ],
    }),
    line("line-aligned", "sticky-ask", {
      style: { shape: "straight" },
      labels: [{
        id: "l1",
        text: "turned with the line",
        position: 0.5,
        orientation: "aligned",
      }],
    }),
    line("line-rtl", "sticky-go", {
      style: { shape: "straight" },
      labels: [{ id: "l1", text: "שלום עולם", position: 0.5 }],
    }),
    line("line-big", "sticky-big", {
      style: { shape: "straight" },
      labels: [{
        id: "l1",
        text: "big and red",
        position: 0.5,
        size: 24,
        color: "red",
      }],
    }),
    line("line-old", "sticky-old", { label: "from before" }),
    // A line with no label, for a play to give it one.
    line("line-plain", "sticky-new", { style: { shape: "straight" } }),
  ];
}

/**
 * The board of the connect-a-frame story (#47): a sticky "Source" on the left and a frame
 * "Review" on the right holding a sticky "Inside", so a line can end on the frame's border, its
 * name band, or the card inside it.
 */
export function connectFrameBoard(): HarnessBoard {
  const frame: SceneBlock = {
    ...sticky("frame-review", 600, 0, ""),
    kind: "frame",
    w: 700,
    h: 500,
    title: "Review",
  };
  return {
    blocks: [
      sticky("sticky-source", 0, 140, "Source"),
      frame,
      {
        ...sticky("sticky-inside", 800, 140, "Inside"),
        parent: "frame-review",
      },
    ],
    connectors: [],
    results: [],
  };
}
