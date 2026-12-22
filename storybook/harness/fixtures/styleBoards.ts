/**
 * @module
 *
 * The boards of contrast, sizes, fonts, borders, fills and generated styles.
 */
import type { Point, SceneBlock } from "@notorious/canvas";
import {
  blockDefinition,
  BOARD_COLORS,
  BORDER_WIDTHS,
  FONT_FAMILIES,
  FRAME,
  NO_STYLE,
  SHAPE_TYPES,
} from "@notorious/model/blocks";
import { SHAPE } from "@notorious/plugin-shapes/model";
import { generatedBoard, type HarnessBoard, note } from "./baseBoards.ts";

/**
 * The contrast board (#130): a note in each of the 23 palette fills (`fill-<name>`) and three
 * custom ones (`fill-custom-<hex>`), each with its text at Auto, six to a row; under them a white
 * note whose text is light gray (`low-text`), which reads under 4.5:1.
 */
export function contrastBoard(): HarnessBoard {
  const fills = [...BOARD_COLORS, "#1a2b3c", "#f0e6d2", "#777777"];
  const notes = fills.map((fill, index) =>
    note({
      id: fill.startsWith("#") ? `fill-custom-${fill.slice(1)}` : `fill-${fill}`,
      x: (index % 6) * 240,
      y: Math.floor(index / 6) * 160,
      w: 200,
      h: 120,
      title: fill,
      text: "Reads in both themes",
      style: { fill },
    })
  );
  // Under them, a note whose light gray text reads under 4.5:1 on its white.
  const low = note({
    id: "low-text",
    x: 0,
    y: 800,
    w: 300,
    h: 160,
    title: "Light gray text",
    text: "Hard to read",
    style: { fill: "white", textColor: "light_gray" },
  });
  return { blocks: [...notes, low], connectors: [], results: [] };
}

/**
 * The sizes board (#217): three stickies at Auto with short, middling and long text
 * (`size-short`, `size-mid`, `size-long`), two at a fixed 18 and 36 (`size-18`, `size-36`), and a
 * note at its own 14 (`size-note`).
 */
export function sizesBoard(): HarnessBoard {
  const sticky = (
    id: string,
    at: Point,
    text: string,
    style: SceneBlock["style"] = NO_STYLE,
  ) => note({ id, kind: "sticky", ...at, w: 220, h: 200, text, style });
  // Top row: three stickies at Auto size; second row: two fixed sizes and a note.
  return {
    blocks: [
      sticky("size-short", { x: 0, y: 0 }, "Go"),
      sticky("size-mid", { x: 260, y: 0 }, "Pack the bags tonight"),
      sticky(
        "size-long",
        { x: 520, y: 0 },
        "Book the train, pack the bags, water the plants and lock up",
      ),
      sticky("size-18", { x: 0, y: 260 }, "Eighteen", { fontSize: 18 }),
      sticky("size-36", { x: 260, y: 260 }, "Thirty six", { fontSize: 36 }),
      note({
        id: "size-note",
        x: 520,
        y: 260,
        w: 300,
        h: 200,
        title: "Budget",
        text: "a = 1",
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The fonts board (#125): a sticky in each typeface of the closed list (`font-<id>`), each reading
 * its own name in Latin and in Cyrillic, a sticky in a face this build does not list
 * (`font-unknown`, drawn in the default), and a note (`font-note`) and a sticky (`font-sticky`)
 * with no face set for the plays that pick one.
 */
export function fontsBoard(): HarnessBoard {
  const sticky = (
    id: string,
    at: Point,
    text: string,
    style: SceneBlock["style"] = NO_STYLE,
  ) => note({ id, kind: "sticky", ...at, w: 220, h: 200, text, style });
  // One sticky per listed typeface, five to a row, each reading its name in two scripts.
  const faces = FONT_FAMILIES.map((family, index) =>
    sticky(
      `font-${family}`,
      { x: (index % 5) * 260, y: Math.floor(index / 5) * 260 },
      `${family}\nПривет, мир`,
      { fontFamily: family },
    )
  );
  // The row below the faces holds the unknown face, a plain sticky and a plain note.
  const row = Math.ceil(FONT_FAMILIES.length / 5) * 260;
  // Parsed from JSON so the face is one the closed list does not type.
  const unknown: SceneBlock["style"] = JSON.parse(
    '{"fontFamily":"from-the-future"}',
  );
  return {
    blocks: [
      ...faces,
      sticky(
        "font-unknown",
        { x: 0, y: row },
        "A face this build does not list",
        unknown,
      ),
      sticky("font-sticky", { x: 260, y: row }, "Regular"),
      note({
        id: "font-note",
        x: 520,
        y: row,
        w: 300,
        h: 200,
        title: "Budget",
        text: "a = 1",
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The borders board (#216): a row of notes for each border style, solid, dashed and dotted, each
 * row through every border width stop (`border-<style>-<width>`), all in red; under them a frame
 * and a shape with a dotted 4 unit border, and a plain note (`border-target`) for the play that
 * styles one.
 */
export function bordersBoard(): HarnessBoard {
  const rows = (["solid", "dashed", "dotted"] as const).flatMap((
    borderStyle,
    row,
  ) =>
    BORDER_WIDTHS.map((borderWidth, column) =>
      note({
        id: `border-${borderStyle}-${borderWidth}`,
        x: column * 280,
        y: row * 200,
        w: 240,
        h: 160,
        title: `${borderStyle} ${borderWidth}`,
        style: { border: "red", borderStyle, borderWidth },
      })
    )
  );
  // Under the rows, a frame and a shape with the border the play sets, and the note it sets it on.
  const dotted = {
    border: "red",
    borderStyle: "dotted",
    borderWidth: 4,
  } as const;
  return {
    blocks: [
      ...rows,
      note({
        id: "border-frame",
        kind: FRAME.kind,
        x: 0,
        y: 640,
        w: 520,
        h: 320,
        style: dotted,
      }),
      note({
        id: "border-shape",
        kind: "shape",
        x: 600,
        y: 640,
        w: 240,
        h: 160,
        style: dotted,
      }),
      note({
        id: "border-target",
        x: 920,
        y: 640,
        w: 300,
        h: 200,
        title: "Plain",
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The swept borders board (#558): a note with a still gradient border (`sweep-gradient`), one
 * with a turning border (`sweep-turbo`), one with a thick turbo border in its own color on a
 * fill (`sweep-colored`), a plain note (`sweep-plain`) and a shape given a turbo border, which a
 * shape does not take (`sweep-shape`).
 */
export function sweptBordersBoard(): HarnessBoard {
  return {
    blocks: [
      // Each note takes one border look, spaced apart so the sweeps do not overlap.
      note({
        id: "sweep-gradient",
        x: 0,
        y: 0,
        title: "Gradient",
        text: "a = 1",
        style: { borderStyle: "gradient", borderWidth: 3 },
      }),
      note({
        id: "sweep-turbo",
        x: 400,
        y: 0,
        title: "Turbo",
        text: "b = 2",
        style: { borderStyle: "turbo", borderWidth: 3 },
      }),
      note({
        id: "sweep-colored",
        x: 800,
        y: 0,
        title: "Own color",
        text: "c = 3",
        style: {
          borderStyle: "turbo",
          border: "red",
          borderWidth: 6,
          fill: "light_yellow",
        },
      }),
      note({ id: "sweep-plain", x: 0, y: 300, title: "Plain", text: "d = 4" }),
      note({
        id: "sweep-shape",
        kind: "shape",
        x: 400,
        y: 300,
        w: 240,
        h: 160,
        text: "Shape",
        style: { borderStyle: "turbo", borderWidth: 3 },
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The fills board (#215): a note, a shape and a frame side by side, and under them a frame
 * holding a sticky in its top left corner, clear of its middle where a click takes the frame, and
 * a frame with No color, for the stories of the Fill item.
 */
export function fillsBoard(): HarnessBoard {
  return {
    blocks: [...fillsTopRow(), ...fillsLowerRow()],
    connectors: [],
    results: [],
  };
}

/**
 * The top row of the fills board: a note, a shape and a frame side by side.
 */
function fillsTopRow(): SceneBlock[] {
  // Each block takes the default fill of its kind.
  return [
    note({
      id: "fill-note",
      x: 0,
      y: 0,
      w: 300,
      h: 200,
      title: "Budget",
      text: "a = 1",
    }),
    note({
      id: "fill-shape",
      kind: "shape",
      x: 400,
      y: 0,
      w: 200,
      h: 200,
      text: "Step",
    }),
    note({
      id: "fill-frame",
      kind: "frame",
      x: 700,
      y: 0,
      w: 420,
      h: 300,
      title: "Week one",
    }),
  ];
}

/**
 * The lower row of the fills board: a frame holding a sticky, and a frame with No color.
 */
function fillsLowerRow(): SceneBlock[] {
  return [
    // A frame holding a sticky, which is drawn over the frame's fill.
    note({
      id: "fill-held",
      kind: "frame",
      x: 0,
      y: 400,
      w: 520,
      h: 320,
      title: "Holding",
    }),
    note({
      id: "fill-child",
      kind: "sticky",
      x: 20,
      y: 440,
      w: 160,
      h: 140,
      text: "Pack",
      parent: "fill-held",
    }),
    note({
      id: "fill-none",
      kind: "frame",
      x: 620,
      y: 400,
      w: 500,
      h: 320,
      title: "No color",
      style: { fill: "none" },
    }),
  ];
}

/**
 * The fills and borders a styled generated board cycles through, so every block of the
 * performance story carries a style and the scene draws them all.
 */
const GENERATED_STYLES: readonly SceneBlock["style"][] = Object.freeze([
  Object.freeze({
    fill: "light_blue",
    border: "blue",
    borderStyle: "dashed",
    borderWidth: 2,
  }),
  Object.freeze({ fill: "light_green", fillOpacity: 0.8 }),
  Object.freeze({
    fill: "#f0e6d2",
    border: "dark_gray",
    borderStyle: "dotted",
    borderWidth: 3,
  }),
  Object.freeze({ textColor: "dark_blue", textAlign: "center" }),
]);

/**
 * The fills a styled board's frames cycle through (#215): a palette color at half and at a
 * fifth, a custom color, and No color.
 */
const FRAME_FILLS: readonly SceneBlock["style"][] = Object.freeze([
  Object.freeze({ fill: "light_blue", fillOpacity: 0.5 }),
  Object.freeze({ fill: "light_green", fillOpacity: 0.2 }),
  Object.freeze({ fill: "#f0e6d2" }),
  Object.freeze({ fill: "none" }),
]);

/**
 * A generated board of `count` blocks, each with a style: every tenth a frame in one of the
 * frame fills (1,000 of 10,000, #215), notes cycling through fills and border styles, stickies
 * through their colors. What the styled performance story pans and zooms.
 */
export function styledGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const stickyColors = [
    "pink",
    "light_blue",
    "light_green",
    "orange",
    "violet",
  ];
  const blocks = board.blocks.map((block, index): SceneBlock => {
    // Every tenth block a frame in the next of the frame fills.
    if (index % 10 === 7) {
      const style = FRAME_FILLS[(index / 10 | 0) % FRAME_FILLS.length] ??
        NO_STYLE;
      return {
        ...block,
        kind: FRAME.kind,
        title: `Frame ${index + 1}`,
        text: "",
        style,
      };
    }
    return {
      ...block,
      // A kind whose fill takes no custom color (the sticky) gets one of its own palette.
      style: blockDefinition(block.kind)?.style.fill?.custom === false
        ? { fill: stickyColors[index % stickyColors.length] ?? "pink" }
        : GENERATED_STYLES[index % GENERATED_STYLES.length] ?? NO_STYLE,
    };
  });
  // A frame works nothing out, so the notes' results it took the place of go.
  const frames = new Set(
    blocks.flatMap((block) => block.kind === FRAME.kind ? [block.id] : []),
  );
  return {
    ...board,
    blocks,
    results: board.results.filter((result) => !frames.has(result.block)),
  };
}

/**
 * The generated board with every fifth block a shape (#53): 2,000 of 10,000, through each of the
 * 21 outlines in turn, each holding a word, so the performance probe pans and zooms a board where
 * a fifth of the blocks draw their own outline.
 */
export function shapesGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const blocks = board.blocks.map((block, index): SceneBlock =>
    index % 5 === 2
      ? {
        ...block,
        kind: SHAPE.kind,
        title: "",
        text: "Step",
        style: {
          shape: SHAPE_TYPES[(index / 5 | 0) % SHAPE_TYPES.length] ??
            "rectangle",
        },
      }
      : block
  );
  const shapes = new Set(
    blocks.flatMap((block) => block.kind === SHAPE.kind ? [block.id] : []),
  );
  return {
    ...board,
    blocks,
    results: board.results.filter((result) => !shapes.has(result.block)),
  };
}
