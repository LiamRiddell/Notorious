/**
 * @module
 * The rich text board for its stories (#170, ADR-0121): a sticky, a text block and a shape, each
 * with mixed marks (bold, italic, underline, strikethrough, a link on the sticky and the text
 * block, a color and a highlight on the text block and the shape), and a plain sticky beside them
 * to mark from the keyboard.
 */
import { NO_STYLE, type TextMark } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * The sticky holding marks.
 */
export const MARKED_STICKY = "sticky-marked";

/**
 * The text block holding marks.
 */
export const MARKED_TEXT = "text-marked";

/**
 * The shape holding marks.
 */
export const MARKED_SHAPE = "shape-marked";

/**
 * The plain sticky the plays mark.
 */
export const PLAIN_STICKY = "sticky-plain";

/**
 * A second plain sticky, selected with the first.
 */
export const PLAIN_STICKY_TWO = "sticky-plain-two";

/**
 * The text block holding a bulleted and a numbered list.
 */
export const LISTED_TEXT = "text-listed";

/**
 * An empty text block the list plays type into.
 */
export const EMPTY_TEXT = "text-empty";

/**
 * The note holding Markdown lists, one of them sums.
 */
export const LISTED_NOTE = "note-listed";

/**
 * The text block holding a checklist: two open items and a done one, one indented (#1740).
 */
export const CHECK_TEXT = "text-checklist";

/**
 * The note holding task lines, open and done (#1740).
 */
export const CHECK_NOTE = "note-checklist";

/**
 * A block with its defaults filled in.
 */
function block(
  fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "kind" | "x" | "y">,
): SceneBlock {
  return {
    w: 220,
    h: 220,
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
 * Runs of one mark, each `[from, to]`.
 */
function runs(
  mark: TextMark["mark"],
  ...spans: readonly [number, number][]
): TextMark[] {
  return spans.map(([from, to]) => ({ from, to, mark }));
}

/**
 * The marked blocks: a sticky, a text block and a shape in a row, each with mixed marks.
 */
function markedBlocks(): SceneBlock[] {
  // Each marked block's text, its marks counted in it.
  const sticky = "Bold, italic, underlined, struck and a link";
  const text = "A heading in bold with a red word and a highlight";
  const shape = "Strong and quiet";
  return [
    block({
      id: MARKED_STICKY,
      kind: "sticky",
      x: 0,
      y: 0,
      text: sticky,
      marks: [
        ...runs("bold", [0, 4]),
        ...runs("italic", [6, 12]),
        ...runs("underline", [14, 24]),
        ...runs("strike", [26, 32]),
        { from: 39, to: 43, mark: "link", value: "https://notorious.app" },
      ],
    }),
    block({
      id: MARKED_TEXT,
      kind: "textBlock",
      x: 280,
      y: 0,
      w: 300,
      h: 90,
      text,
      style: Object.freeze({ widthMode: "fixed", fontSize: 20 }),
      marks: [
        ...runs("bold", [2, 9], [13, 17]),
        { from: 25, to: 28, mark: "color", value: "red" },
        { from: 40, to: 49, mark: "highlight", value: "light_yellow" },
      ],
    }),
    block({
      id: MARKED_SHAPE,
      kind: "shape",
      x: 640,
      y: 0,
      w: 200,
      h: 140,
      text: shape,
      marks: [...runs("bold", [0, 6]), ...runs("italic", [11, 16])],
    }),
  ];
}

/**
 * The list blocks: a text block's bullets and numbers, an empty text block to type a list into, and
 * a note's Markdown lists, one of them sums.
 */
function listBlocks(): SceneBlock[] {
  return [
    // Bullets, an indented bullet, then two numbered items.
    block({
      id: LISTED_TEXT,
      kind: "textBlock",
      x: 0,
      y: 580,
      w: 260,
      h: 150,
      text: "Packing\nPassport\nTickets\nCharger\nBook the taxi\nCheck in",
      style: Object.freeze({ widthMode: "fixed", fontSize: 18 }),
      lines: [
        { line: 1, list: "bullet" },
        { line: 2, list: "bullet" },
        { line: 3, list: "bullet", indent: 1 },
        { line: 4, list: "ordered" },
        { line: 5, list: "ordered" },
      ],
    }),
    // An empty text block beside it, and the note's Markdown lists beyond.
    block({
      id: EMPTY_TEXT,
      kind: "textBlock",
      x: 320,
      y: 580,
      w: 260,
      h: 150,
      style: Object.freeze({ widthMode: "fixed", fontSize: 18 }),
    }),
    block({
      id: LISTED_NOTE,
      kind: "note",
      x: 640,
      y: 580,
      w: 300,
      h: 220,
      title: "Shopping",
      text: "- milk\n  - oat\n- eggs\n1. 2 * 3\n2. bread",
    }),
  ];
}

/**
 * The checklist blocks (#1740): a text block's checklist and a note's task lines, under the lists.
 */
function checklistBlocks(): SceneBlock[] {
  return [
    // A text block with an open, a done and an indented open item.
    block({
      id: CHECK_TEXT,
      kind: "textBlock",
      x: 0,
      y: 840,
      w: 260,
      h: 150,
      text: "Trip\nBook seats\nPay the deposit\nPack",
      style: Object.freeze({ widthMode: "fixed", fontSize: 18 }),
      lines: [
        { line: 1, list: "check" },
        { line: 2, list: "checked" },
        { line: 3, list: "check", indent: 1 },
      ],
    }),
    // A note with the same three as task lines.
    block({
      id: CHECK_NOTE,
      kind: "note",
      x: 640,
      y: 840,
      w: 300,
      h: 220,
      title: "Trip",
      text: "- [ ] Book seats\n- [x] Pay the deposit\n  - [ ] Pack",
    }),
  ];
}

/**
 * The rich text board: three marked blocks in a row and two plain stickies under them.
 */
export function richTextBoard(): HarnessBoard {
  return {
    blocks: [
      ...markedBlocks(),
      // The plain stickies the keys mark, under the marked blocks.
      block({
        id: PLAIN_STICKY,
        kind: "sticky",
        x: 0,
        y: 300,
        text: "hello world",
      }),
      block({
        id: PLAIN_STICKY_TWO,
        kind: "sticky",
        x: 280,
        y: 300,
        text: "second sticky",
      }),
      ...listBlocks(),
      ...checklistBlocks(),
    ],
    connectors: [],
    results: [],
  };
}
