/**
 * @module
 * The boards the rotation stories open (ADR-0104): a square shape turned 45 degrees so its
 * corners point up, down, left and right, leaving the corners of the upright box around it empty;
 * a text block turned -30 degrees; a sticky, which never turns, joined to the square by a
 * connector that ends on its turned outline; and a rectangle shape left straight, for the rotate
 * handle to turn. The group board, a selection turned together (#103): two shapes, a text block,
 * a sticky, and a frame holding a sticky. And the generated board with every one of its 10,000
 * blocks a turned shape, for the performance probe.
 */
import { NO_STYLE, SHAPE_TYPES } from "@notorious/model/blocks";
import { SHAPE } from "@notorious/plugin-shapes/model";
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * The square turned 45 degrees: 200 by 200 at the origin, so its middle is at 100, 100 and its
 * corners reach 141 units from it, the upright box around it from -41 to 241 each way.
 */
export const TURNED_SQUARE = Object.freeze({
  id: "shape-turned",
  x: 0,
  y: 0,
  w: 200,
  h: 200,
});

/**
 * The straight rectangle the rotate handle turns.
 */
export const STRAIGHT_SHAPE = Object.freeze({
  id: "shape-straight",
  x: 400,
  y: 0,
  w: 240,
  h: 120,
});

/**
 * A block with its defaults filled in.
 */
function block(
  fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "x" | "y" | "kind">,
): SceneBlock {
  return {
    w: 200,
    h: 120,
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
 * The rotation board: the turned square, a turned text block, a sticky joined to the square, and
 * a straight rectangle.
 */
export function rotationBoard(): HarnessBoard {
  return {
    blocks: [
      // The square turned so its corners point up, down, left and right.
      block({
        ...TURNED_SQUARE,
        kind: "shape",
        text: "Turned",
        style: { shape: "rectangle", fill: "light_blue" },
        rotation: 45,
      }),
      block({
        ...STRAIGHT_SHAPE,
        kind: "shape",
        text: "Straight",
        style: { shape: "round_rectangle" },
      }),
      // A text block turned the other way, and a sticky that never turns.
      block({
        id: "text-turned",
        kind: "textBlock",
        x: 0,
        y: 360,
        w: 180,
        h: 42,
        text: "A caption, turned",
        rotation: -30,
      }),
      block({
        id: "sticky-plain",
        kind: "sticky",
        x: 400,
        y: 300,
        w: 220,
        h: 200,
        text: "Plain",
      }),
    ],
    connectors: [{
      id: "line-turned",
      from: "sticky-plain",
      to: TURNED_SQUARE.id,
      label: "",
    }],
    results: [],
  };
}

/**
 * The blocks of the group board that turn (#103): two shapes and a text block.
 */
export const GROUP_TURNING = Object.freeze([
  "group-rectangle",
  "group-circle",
  "group-caption",
]);

/**
 * The blocks of the group board that only move: a sticky and a frame, which stay upright.
 */
export const GROUP_UPRIGHT = Object.freeze(["group-sticky", "group-frame"]);

/**
 * The sticky inside the group board's frame, which moves with the frame.
 */
export const GROUP_FRAMED = "group-framed";

/**
 * The group board (#103): two shapes and a text block that turn, a sticky that only moves, and a
 * frame holding a sticky, in a box 700 by 400 at the origin.
 */
export function rotationGroupBoard(): HarnessBoard {
  return {
    blocks: [...groupTurningBlocks(), ...groupUprightBlocks()],
    connectors: [],
    results: [],
  };
}

/**
 * The group board's two shapes and text block, which turn.
 */
function groupTurningBlocks(): SceneBlock[] {
  // A rectangle, a circle and a caption, laid out in a box 340 wide.
  return [
    block({
      id: "group-rectangle",
      kind: "shape",
      x: 0,
      y: 0,
      w: 160,
      h: 100,
      text: "Turns",
      style: { shape: "rectangle", fill: "light_blue" },
    }),
    block({
      id: "group-circle",
      kind: "shape",
      x: 220,
      y: 0,
      w: 120,
      h: 120,
      text: "Turns",
      style: { shape: "circle" },
    }),
    block({
      id: "group-caption",
      kind: "textBlock",
      x: 0,
      y: 160,
      w: 200,
      h: 42,
      text: "A caption that turns",
    }),
  ];
}

/**
 * The group board's sticky and frame, which stay upright, and the sticky the frame carries.
 */
function groupUprightBlocks(): SceneBlock[] {
  // A sticky, then a frame at the right with a sticky parented to it.
  return [
    block({
      id: "group-sticky",
      kind: "sticky",
      x: 0,
      y: 240,
      w: 160,
      h: 160,
      text: "Upright",
    }),
    block({
      id: "group-frame",
      kind: "frame",
      x: 400,
      y: 0,
      w: 300,
      h: 400,
      title: "Frame",
    }),
    block({
      id: GROUP_FRAMED,
      kind: "sticky",
      x: 440,
      y: 80,
      w: 160,
      h: 160,
      text: "Inside",
      parent: "group-frame",
    }),
  ];
}

/**
 * The generated board with every block a shape turned by its own angle, through each outline in
 * turn and every angle from -179 to 180, for the performance probe: 10,000 turned blocks panned
 * and zoomed against the same frame rate budget.
 */
export function turnedGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const blocks = board.blocks.map((given, index): SceneBlock => ({
    ...given,
    kind: SHAPE.kind,
    title: "",
    text: "Step",
    style: { shape: SHAPE_TYPES[index % SHAPE_TYPES.length] ?? "rectangle" },
    rotation: ((index * 37) % 360) - 179,
  }));
  return { ...board, blocks, results: [] };
}
