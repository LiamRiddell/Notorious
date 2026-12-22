/**
 * @module
 * The mixed board the canvas's level of detail is measured on (#159): 10,000 blocks as a real
 * large board holds them, 100 frames each holding 60 stickies, 30 notes of 5 to 30 lines and 9
 * shapes, and 5,000 connectors between neighbors in each frame. Whole, it is about 37,000
 * units wide and 67,000 tall, so fitting it on a 1280 by 800 screen zooms to about 1.2%, where
 * every block is a few pixels. Plain data, made the same way every time.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import type { LineResult, SceneBlock, SceneConnector } from "@notorious/canvas";
import { FRAME, NO_STYLE, NOTE, SHAPE_TYPES } from "@notorious/model/blocks";
import { SHAPE } from "@notorious/plugin-shapes/model";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * How many blocks each frame holds, the frame not counted.
 */
export const MIXED_FRAME_CHILDREN = 99;

/**
 * How many frames a whole mixed board has, in rows and columns of ten.
 */
export const MIXED_FRAMES = 100;

/**
 * How many connectors each frame's blocks have between them.
 */
export const MIXED_FRAME_CONNECTORS = 50;

/**
 * The columns of blocks inside a frame, and the width of each column's cell.
 */
const COLUMNS = 11;
const CELL_WIDTH = 300;

/**
 * The room inside a frame around its blocks, and between frames.
 */
const PADDING = 40;
const FRAME_GAP = 400;

/**
 * The height of a note's title row and of each of its lines.
 */
const NOTE_HEADER = 60;
const NOTE_LINE = 22;

/**
 * The kinds a frame's children are, by their kind's own name.
 */
type MixedKind = typeof STICKY.kind | typeof NOTE.kind | typeof SHAPE.kind;

/**
 * What a frame's child at `index` (0 to 98) is: every eleventh a shape, and of the rest every
 * third a note, so a frame holds 60 stickies, 30 notes and 9 shapes.
 */
export function mixedKind(index: number): MixedKind {
  if (index % 11 === 10) return SHAPE.kind;
  const others = index - Math.floor(index / 11);
  return others % 3 === 2 ? NOTE.kind : STICKY.kind;
}

/**
 * How many lines the note numbered `serial` across the board has: 5 to 30, spread evenly.
 */
export function mixedNoteLines(serial: number): number {
  const whole = Number.isSafeInteger(Math.floor(serial)) && serial >= 0 ? Math.floor(serial) : 0;
  return 5 + ((whole % 26) * 7) % 26;
}

/**
 * A block with the fields every kind shares filled in.
 */
function block(
  fields:
    & Partial<SceneBlock>
    & Pick<SceneBlock, "id" | "kind" | "x" | "y" | "w" | "h">,
): SceneBlock {
  return {
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A frame's child of `kind` at a place, numbered `serial` across the board.
 */
function child(
  kind: MixedKind,
  serial: number,
  at: { readonly x: number; readonly y: number; readonly parent: string },
): SceneBlock {
  const id = `mixed-${String(serial).padStart(5, "0")}`;
  // A sticky of the default size, a shape through each outline in turn, else a note whose
  // height fits its lines.
  if (kind === STICKY.kind) {
    return block({
      id,
      kind,
      ...at,
      w: 200,
      h: 200,
      title: `Idea ${serial}`,
      text: "Ask",
    });
  }
  if (kind === SHAPE.kind) {
    const shape = SHAPE_TYPES[serial % SHAPE_TYPES.length] ?? "rectangle";
    return block({
      id,
      kind,
      ...at,
      w: 220,
      h: 140,
      text: "Step",
      style: { shape },
    });
  }
  const lines = mixedNoteLines(serial);
  const text = Array.from(
    { length: lines },
    (_, line) => `Item ${line + 1}: ${line + 1} * 3`,
  )
    .join("\n");
  return block({
    id,
    kind,
    ...at,
    w: 260,
    h: NOTE_HEADER + lines * NOTE_LINE,
    title: `Note ${serial}`,
    text,
  });
}

/**
 * One frame's children laid out in rows of COLUMNS from its top left corner, each row as tall
 * as its tallest block, and the frame's inner height.
 */
function frameChildren(
  frame: string,
  first: number,
  count: number,
  origin: { readonly x: number; readonly y: number },
): { readonly blocks: SceneBlock[]; readonly height: number } {
  const blocks: SceneBlock[] = [];
  let y = origin.y + PADDING;
  for (let row = 0; row * COLUMNS < count; row++) {
    let tallest = 0;
    for (
      let column = 0;
      column < COLUMNS && row * COLUMNS + column < count;
      column++
    ) {
      const index = row * COLUMNS + column;
      const x = origin.x + PADDING + column * CELL_WIDTH;
      const made = child(mixedKind(index), first + index, {
        x,
        y,
        parent: frame,
      });
      blocks.push(made);
      tallest = Math.max(tallest, made.h);
    }
    y += tallest + PADDING;
  }
  return { blocks, height: y - origin.y };
}

/**
 * The children of a clipping frame (#134): the first six of its first row moved into an inner
 * clipping frame that cuts the sixth in half, and the frame itself narrowed so its last column
 * hangs half over its right edge. The inner frame comes first, so it draws under what it holds.
 */
function clippedRow(
  frame: string,
  origin: { readonly x: number; readonly y: number },
  children: readonly SceneBlock[],
): SceneBlock[] {
  const row = children.slice(0, 6);
  const tallest = Math.max(0, ...row.map((made) => made.h));
  const inner = block({
    id: `${frame}-inner`,
    kind: FRAME.kind,
    x: origin.x + PADDING / 2,
    y: origin.y + PADDING / 2,
    w: PADDING / 2 + CELL_WIDTH * 5.5,
    h: tallest + PADDING,
    title: "Inner",
    parent: frame,
    clip: true,
  });
  return [
    inner,
    ...children.map((made, index) => index < 6 ? { ...made, parent: inner.id } : made),
  ];
}

/**
 * The connectors between neighboring children of one frame: the first to the second, the third
 * to the fourth, and so on, and the last to the first.
 */
function frameConnectors(
  blocks: readonly SceneBlock[],
  frameIndex: number,
): SceneConnector[] {
  const connectors: SceneConnector[] = [];
  for (let pair = 0; pair < MIXED_FRAME_CONNECTORS; pair++) {
    const from = blocks[pair * 2];
    const to = blocks[pair * 2 + 1] ?? blocks[0];
    if (from === undefined || to === undefined || from === to) continue;
    connectors.push({
      id: `mixed-link-${frameIndex}-${pair}`,
      from: from.id,
      to: to.id,
      label: "",
    });
  }
  return connectors;
}

/**
 * The results a note's first two lines work out to.
 */
const NOTE_RESULTS: readonly LineResult[] = Object.freeze([
  { line: 0, text: "3", error: false },
  { line: 1, text: "6", error: false },
]);

/**
 * The mixed board of up to `count` blocks (0 to 10,000, frames counted): whole frames of 99
 * children, ten to a row, the last cut short when the count runs out. Each note works out its
 * first two lines.
 */
export function mixedGeneratedBoard(
  count: number,
  clipped = false,
): HarnessBoard {
  const total = Number.isFinite(count) && count > 0 ? Math.min(10_000, Math.floor(count)) : 0;
  const blocks: SceneBlock[] = [];
  const connectors: SceneConnector[] = [];
  const frameWidth = PADDING * 2 + COLUMNS * CELL_WIDTH;
  const row = { top: 0, tallest: 0 };
  for (let frame = 0; frame < MIXED_FRAMES && blocks.length < total; frame++) {
    // Ten frames to a row, each row below the tallest frame of the one before.
    const column = frame % 10;
    if (column === 0 && frame > 0) {
      row.top += row.tallest + FRAME_GAP;
      row.tallest = 0;
    }
    const origin = { x: column * (frameWidth + FRAME_GAP), y: row.top };
    const id = `mixed-frame-${String(frame).padStart(3, "0")}`;
    // The frame itself counts, so it holds one fewer child than the room left.
    // Clipping, each frame holds an inner clipping frame in place of one child (#134).
    const room = Math.max(
      0,
      Math.min(
        MIXED_FRAME_CHILDREN - (clipped ? 1 : 0),
        total - blocks.length - (clipped ? 2 : 1),
      ),
    );
    const inside = frameChildren(
      id,
      frame * MIXED_FRAME_CHILDREN,
      room,
      origin,
    );
    const title = `Area ${frame + 1}`;
    blocks.push(
      block({
        id,
        kind: FRAME.kind,
        ...origin,
        w: clipped ? frameWidth - CELL_WIDTH / 2 : frameWidth,
        h: inside.height,
        title,
        ...(clipped ? { clip: true } : {}),
      }),
    );
    blocks.push(
      ...(clipped ? clippedRow(id, origin, inside.blocks) : inside.blocks),
    );
    connectors.push(...frameConnectors(inside.blocks, frame));
    row.tallest = Math.max(row.tallest, inside.height);
  }
  const results = blocks.flatMap((made) =>
    made.kind === NOTE.kind ? [{ block: made.id, lines: [...NOTE_RESULTS] }] : []
  );
  return { blocks, connectors, results };
}
