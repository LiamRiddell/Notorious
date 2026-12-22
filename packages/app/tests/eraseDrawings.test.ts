/**
 * @module
 * The eraser (#201, ADR-0107): the drawings it was let go over are removed as one change, or with
 * precision replaced by the pieces it left; locked drawings and drawings someone else holds are
 * left and named; an id of any other kind is never erased. E picks it, it lights the Pen slot,
 * and picking it keeps the pen's own choice for P.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { STAND_IN_STROKE as STROKE } from "./strokeStandIn.ts";
import { NO_STYLE } from "@notorious/model/blocks";
import { pickTool } from "../src/boardPort.ts";
import { ERASER, erasesPrecisely, PRECISE_ERASER } from "../src/eraserChoices.ts";
import { eraseDrawings, heldDrawingMessage } from "../src/eraseDrawings.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { RAIL_SLOTS, slotOf } from "../src/toolSlots.ts";

/**
 * A block with its defaults.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "kind">): SceneBlock {
  return {
    x: 0,
    y: 0,
    w: 104,
    h: 12,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { pen: "pen", borderWidth: 4 },
    ...fields,
  };
}

/**
 * A level line 100 units long at y = 10 from x = 2, as the pen places one.
 */
const LINE = [2, 6, 0.5, 27, 6, 0.5, 52, 6, 0.5, 77, 6, 0.5, 102, 6, 0.5];

/**
 * Two drawings, one locked, one someone else holds, and a note.
 */
const BOARD: readonly SceneBlock[] = [
  block({ id: "d1", kind: STROKE.kind, y: 4, points: LINE }),
  block({ id: "d2", kind: STROKE.kind, y: 104, points: LINE }),
  block({ id: "locked", kind: STROKE.kind, y: 204, points: LINE, locked: true }),
  block({ id: "held", kind: STROKE.kind, y: 304, points: LINE }),
  block({ id: "n1", kind: "note", w: 320, h: 180, style: NO_STYLE }),
];

/**
 * Who holds each block: someone else holds `held`.
 */
const holders = (id: string) => id === "held" ? "Agent 1" : undefined;

/**
 * The commands the calls run, in order.
 */
function commands(calls: readonly { readonly command: string }[]): string[] {
  return calls.map((call) => call.command);
}

Deno.test("eraser: the drawings marked are removed in one change; locked and held ones stay", () => {
  const swipe = { precise: false, path: [], reach: 8 };
  const erasure = eraseDrawings(["d1", "d2", "locked", "held", "n1"], BOARD, holders, swipe);
  assertEquals(erasure.calls, [
    { command: "board.block.remove", input: { id: "d1" } },
    { command: "board.block.remove", input: { id: "d2" } },
  ]);
  assertEquals([erasure.locked, erasure.heldBy], [1, ["Agent 1"]]);
  assertEquals(heldDrawingMessage("Agent 1"), "Held by Agent 1, so not erased");
});

Deno.test("eraser: with precision a drawing is replaced by the pieces the eraser left", () => {
  let next = 0;
  const swipe = { precise: true, path: [{ x: 52, y: -40 }, { x: 52, y: 40 }], reach: 4 };
  const erasure = eraseDrawings(["d1"], BOARD, holders, swipe, () => `p${next++}`);
  assertEquals(commands(erasure.calls), [
    "board.block.remove",
    "board.block.add",
    "board.block.add",
  ]);
  const pieces = erasure.calls.slice(1).map((call) => Reflect.get(Object(call.input), "block"));
  assertEquals(pieces.map((piece) => Reflect.get(Object(piece), "id")), ["p0", "p1"]);
  for (const piece of pieces) {
    assertEquals(Reflect.get(Object(piece), "kind"), STROKE.kind);
    assertEquals(Reflect.get(Object(piece), "style"), { pen: "pen", borderWidth: 4 });
  }
  // A swipe that never came near the line leaves it as it is.
  const far = { precise: true, path: [{ x: 500, y: 500 }], reach: 4 };
  assertEquals(eraseDrawings(["d1"], BOARD, holders, far).calls, []);
  // One along the whole line removes it, with no piece left.
  const along = { precise: true, path: [{ x: -10, y: 10 }, { x: 120, y: 10 }], reach: 4 };
  assertEquals(commands(eraseDrawings(["d1"], BOARD, holders, along).calls), [
    "board.block.remove",
  ]);
});

Deno.test("hostile: ids that are no drawing, repeated or missing, erase nothing else", () => {
  const swipe = { precise: false, path: [], reach: 8 };
  for (const word of [...PROTOTYPE_WORDS, "n1", "gone", ""]) {
    assertEquals(eraseDrawings([word], BOARD, holders, swipe).calls, [], word);
  }
  assertEquals(eraseDrawings(["d1", "d1", "d1"], BOARD, holders, swipe).calls.length, 1);
  // A path of broken points with precision erases nothing.
  const broken = { precise: true, path: [{ x: Number.NaN, y: 0 }], reach: Number.NaN };
  assertEquals(eraseDrawings(["d1"], BOARD, holders, broken).calls, []);
});

Deno.test("eraser: E picks it, the Pen slot lights for it, and P keeps the pen's own choice", () => {
  const binding = APP_KEY_MAP.find("canvas", "E");
  assertEquals(binding?.command, "app.tool.set");
  assertEquals(binding?.input, { tool: "erase", variant: ERASER });
  const slot = slotOf(RAIL_SLOTS, "erase");
  assertEquals(slot?.id, STROKE.kind);
  assertEquals(slot?.face("erase").label, "Eraser");
  assertEquals(erasesPrecisely(PRECISE_ERASER), true);
  assertEquals(erasesPrecisely(ERASER), false);
  assertEquals(erasesPrecisely(undefined), false);
  const store = useBoardStore.getState();
  store.reset();
  useBoardStore.setState({ railChoices: { [STROKE.kind]: "highlighter" } });
  const picks: [string, string | undefined][] = [];
  pickTool(
    { setTool: (tool, variant) => void picks.push([tool, variant]) },
    "erase",
    PRECISE_ERASER,
  );
  assertEquals(picks, [["erase", PRECISE_ERASER]]);
  assertEquals(useBoardStore.getState().railChoices[STROKE.kind], "highlighter", "P keeps its own");
  assert(RAIL_SLOTS.some((each) => each.tools.includes("erase")));
  useBoardStore.setState({ railChoices: {} });
});
