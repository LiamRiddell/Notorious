/**
 * @module
 * The text block's board for its stories (#171): a heading as wide as its text and a paragraph
 * that wraps at a fixed width, side by side, with room around them to add more.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * A text block with its defaults filled in.
 */
function textBlock(
  fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "x" | "y">,
): SceneBlock {
  return {
    kind: "textBlock",
    w: 180,
    h: 42,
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
 * The text board: "Big idea" in auto width at 36, and a paragraph fixed at 260 wide.
 */
export function textBoard(): HarnessBoard {
  // The heading above the paragraph, far enough apart that no handle of one reaches the other.
  return {
    blocks: [
      textBlock({
        id: "text-auto",
        x: 0,
        y: 0,
        w: 170,
        h: 58,
        text: "Big idea",
        style: Object.freeze({ fontSize: 36 }),
      }),
      textBlock({
        id: "text-fixed",
        x: 0,
        y: 140,
        w: 260,
        h: 110,
        text: "A paragraph that wraps at the width its side handle set.",
        style: Object.freeze({ widthMode: "fixed" }),
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The titles that break a header's drawing if the swap treats them differently: ten thousand
 * characters, right to left words, an emoji only title and none (#1838). Each is on a frame and on
 * a note, in two rows, far enough apart that no handle of one reaches another.
 */
export const ODD_TITLES: readonly (readonly [string, string])[] = Object.freeze([
  ["long", "W".repeat(10_000)],
  ["rtl", "مرحبا بالعالم שלום עולם"],
  ["emoji", String.fromCodePoint(0x1f389, 0x1f680, 0x2728)],
  ["empty", ""],
]);

/**
 * A frame and a note for each of `ODD_TITLES`, ids `title-frame-<name>` and `title-note-<name>`.
 */
export function titlesBoard(): HarnessBoard {
  const blocks: SceneBlock[] = [];
  ODD_TITLES.forEach(([name, title], at) => {
    blocks.push(
      note({ id: `title-frame-${name}`, kind: "frame", x: at * 520, y: 0, w: 420, h: 240, title }),
      note({ id: `title-note-${name}`, x: at * 520, y: 400, w: 420, h: 200, title }),
    );
  });
  return { blocks, connectors: [], results: [] };
}

/**
 * The words that break a fitted body's drawing if the swap treats them differently (#1838): a plain
 * word, ten thousand characters, right to left words, an emoji only text, script shaped text and
 * none.
 */
export const ODD_BODIES: readonly (readonly [string, string])[] = Object.freeze([
  ["plain", "Pack the tents"],
  ["long", "W".repeat(10_000)],
  ["rtl", "مرحبا بالعالم שלום עולם"],
  ["emoji", String.fromCodePoint(0x1f389, 0x1f680, 0x2728)],
  ["script", "<script>alert(1)</script> & <img src=x onerror=alert(1)>"],
  ["empty", ""],
]);

/**
 * A sticky and a shape for each of `ODD_BODIES`, ids `body-sticky-<name>` and `body-shape-<name>`,
 * in two rows, far enough apart that no handle of one reaches another.
 */
export function bodiesBoard(): HarnessBoard {
  const blocks: SceneBlock[] = [];
  ODD_BODIES.forEach(([name, text], at) => {
    blocks.push(
      note({ id: `body-sticky-${name}`, kind: "sticky", x: at * 520, y: 0, w: 220, h: 200, text }),
      note({ id: `body-shape-${name}`, kind: "shape", x: at * 520, y: 400, w: 240, h: 140, text }),
    );
  });
  return { blocks, connectors: [], results: [] };
}

/**
 * A text block and a note for each of `ODD_BODIES`, ids `word-text-<name>` and `word-note-<name>`,
 * in two rows, far enough apart that no handle of one reaches another. The text block wraps at a
 * fixed width.
 */
export function wordsBoard(): HarnessBoard {
  const blocks: SceneBlock[] = [];
  ODD_BODIES.forEach(([name, text], at) => {
    blocks.push(
      textBlock({
        id: `word-text-${name}`,
        x: at * 520,
        y: 0,
        w: 260,
        h: 110,
        text,
        style: Object.freeze({ widthMode: "fixed" }),
      }),
      note({ id: `word-note-${name}`, x: at * 520, y: 1100, w: 320, h: 180, text }),
    );
  });
  return { blocks, connectors: [], results: [] };
}
