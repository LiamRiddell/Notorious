/**
 * @module
 * The board for the follow-a-link stories (#1253): two slides, "Start" holding a shape that links
 * to a web page and a text block that links to the second slide, and "Budget" far away holding a
 * note, with a plain shape beside the first button that links nowhere.
 */
import { FRAME } from "@notorious/model/blocks";
import { formatBlockLink } from "@notorious/protocol";
import type { SceneBlock } from "@notorious/canvas";
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The board id the harness links by when a story has no vault of its own (boardKinds/harnessMenusAndLinks.tsx).
 */
const STORY_BOARD = "01JHARNESSBARD000000000000";

/**
 * The ids the stories press.
 */
export const LINKED_IDS = Object.freeze({
  start: "frame-start",
  budget: "frame-budget",
  web: "shape-web",
  slide: "text-slide",
  plain: "shape-plain",
  far: "note-far",
});

/**
 * The web page the first button links to.
 */
export const WEB_LINK = "https://example.com/plan";

/**
 * The two slides, "Start" and, far away, "Budget".
 */
function slides(): SceneBlock[] {
  return [
    note({ id: LINKED_IDS.start, kind: FRAME.kind, x: 0, y: 0, w: 900, h: 520, title: "Start" }),
    note({
      id: LINKED_IDS.budget,
      kind: FRAME.kind,
      x: 3000,
      y: 1800,
      w: 900,
      h: 520,
      title: "Budget",
    }),
  ];
}

/**
 * What the first slide holds: a shape that links to a web page, a text block that links to the
 * second slide and a shape that links nowhere, side by side.
 */
function buttons(): SceneBlock[] {
  const slideLink = formatBlockLink(STORY_BOARD, [LINKED_IDS.budget]);
  // Every button sits in the first slide and is as wide as the other.
  const inStart = { parent: LINKED_IDS.start, w: 300 };
  return [
    note({
      id: LINKED_IDS.web,
      kind: "shape",
      x: 80,
      y: 100,
      h: 120,
      text: "Open the plan",
      href: WEB_LINK,
      ...inStart,
    }),
    note({
      id: LINKED_IDS.slide,
      kind: "text",
      x: 80,
      y: 300,
      h: 80,
      text: "Go to the budget",
      ...(slideLink === undefined ? {} : { href: slideLink }),
      ...inStart,
    }),
    note({
      id: LINKED_IDS.plain,
      kind: "shape",
      x: 480,
      y: 100,
      h: 120,
      text: "No link",
      ...inStart,
    }),
  ];
}

/**
 * The linked board: the first slide's two buttons and a plain shape, and a second slide far away
 * holding a note.
 */
export function linkedBoard(): HarnessBoard {
  const far = note({
    id: LINKED_IDS.far,
    kind: "note",
    x: 3100,
    y: 1900,
    title: "Budget",
    text: "Flights: 2 * 420",
    parent: LINKED_IDS.budget,
  });
  return { blocks: [...slides(), ...buttons(), far], connectors: [], results: [] };
}
