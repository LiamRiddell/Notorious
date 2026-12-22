/**
 * @module
 * What the pen's line becomes (#167, ADR-0106): one `board.block.add` of a drawing around the line,
 * its points from the box's corner, in the style of the pen's choice, inside the frame under its
 * middle; simplified to the 10,000 point limit with the board saying so; and nothing for a line
 * with no point that is a number or a kind not drawn from points. The pen's choices, and drawings
 * never offered where a block is placed at a point.
 */
import { messageText } from "../src/boardMessage.ts";
import { STICKY } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { STAND_IN_STROKE as STROKE } from "./strokeStandIn.ts";
import { NO_STYLE, type StrokePoint } from "@notorious/model/blocks";
import { penStyleFor } from "../src/blocks/shared/penPresets.ts";
import { allDropKinds } from "#connectors-page";
import { drawInk, INK_REDUCED, inkDrawing, inkStyle } from "../src/inkDrawing.ts";
import type { CommandCall } from "../src/edits.ts";

/**
 * A point with the default pressure.
 */
const at = (x: number, y: number): StrokePoint => ({ x, y, pressure: 0.5 });

/**
 * A frame from 0, 0 to 400, 300.
 */
const FRAME: SceneBlock = {
  id: "f1",
  kind: "frame",
  x: 0,
  y: 0,
  w: 400,
  h: 300,
  title: "Frame 1",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
};

/**
 * The block an add call carries.
 */
function addedBlock(drawing: ReturnType<typeof inkDrawing>): Record<string, unknown> {
  const call = drawing.calls[0];
  assert(call !== undefined && call.command === "board.block.add");
  const block = Reflect.get(Object(call.input), "block");
  assert(typeof block === "object" && block !== null);
  return Object(block);
}

Deno.test("ink drawing: a line becomes one drawing around it, in its frame, in the pen's style", () => {
  const drawing = inkDrawing(
    STROKE.kind,
    [at(100, 100), at(150, 120), at(200, 100)],
    1,
    [FRAME],
    "pen",
    "b1",
  );
  assertEquals(drawing.calls.length, 1);
  assertEquals(drawing.reduced, false);
  const block = addedBlock(drawing);
  assertEquals(
    [block["id"], block["kind"], block["x"], block["y"], block["w"], block["h"]],
    ["b1", "stroke", 98, 98, 104, 24],
  );
  assertEquals(block["points"], [2, 2, 0.5, 52, 22, 0.5, 102, 2, 0.5]);
  assertEquals(block["style"], { pen: "pen", borderWidth: 4 });
  assertEquals(block["parent"], "f1", "inside the frame under its middle");
  // The highlighter's line is wider, in yellow.
  const highlight = addedBlock(
    inkDrawing(STROKE.kind, [at(10, 10), at(90, 10)], 1, [], "highlighter"),
  );
  assertEquals(highlight["style"], { pen: "highlighter", border: "yellow", borderWidth: 16 });
  assertEquals(highlight["parent"], undefined);
});

Deno.test("ink drawing: a flood of samples is cut to the limit, and the board says so", () => {
  const scribble = Array.from(
    { length: 40_000 },
    (_, step) => at(step * 0.5, step % 2 === 0 ? 0 : 40),
  );
  const drawing = inkDrawing(STROKE.kind, scribble, 1, [], undefined);
  assert(drawing.reduced);
  const points = addedBlock(drawing)["points"];
  assert(
    Array.isArray(points) && points.length <= 30_000,
    String(Array.isArray(points) && points.length),
  );
  assertEquals(INK_REDUCED, "The drawing was simplified to 10,000 points");
});

Deno.test("hostile: no usable point, another kind, or a choice that is no tool", () => {
  assertEquals(inkDrawing(STROKE.kind, [], 1, [], "pen").calls, []);
  assertEquals(
    inkDrawing(STROKE.kind, [{ x: Number.NaN, y: 0, pressure: 0.5 }], 1, [], "pen").calls,
    [],
  );
  assertEquals(inkDrawing(STICKY.kind, [at(0, 0), at(5, 5)], 1, [], undefined).calls, []);
  // A choice from a newer build, or a prototype word, draws with the pen.
  for (const word of [...PROTOTYPE_WORDS, "marker", "", undefined]) {
    assertEquals(penStyleFor(word), { pen: "pen", borderWidth: 4 }, String(word));
  }
  assertEquals(inkStyle(STICKY.kind, "pen"), {});
  // A zoom that is no number simplifies as at 100%.
  const block = addedBlock(
    inkDrawing(STROKE.kind, [at(0, 0), at(5, 0.2), at(10, 0)], Number.NaN, [], "pen"),
  );
  assertEquals(block["points"], [2, 2, 0.5, 12, 2, 0.5]);
});

Deno.test("ink drawing: a drawing is never offered where a block is placed at a point", () => {
  // The Pen flyout's choices are the drawings plugin's (`penChoices.test.ts`, ADR-0390). A drawing is never offered at a dropped line's end: only the pen makes one.
  assert(!allDropKinds().some((kind) => kind === STROKE.kind));
});

Deno.test("draw ink: a drawing is run as one change, and said when its points were cut", async () => {
  const said: string[] = [];
  const ran: (readonly CommandCall[])[] = [];
  const host = {
    say: (message: string) => said.push(message),
    run: (calls: readonly CommandCall[]) => {
      ran.push(calls);
      return Promise.resolve(true);
    },
  };
  const calls: CommandCall[] = [{ command: "board.block.add", input: { kind: "stroke" } }];
  await drawInk(host, { id: "b1", calls, reduced: false });
  assertEquals([said.length, ran.length, ran[0]], [0, 1, calls]);
  await drawInk(host, { id: "b1", calls, reduced: true });
  assertEquals(said, [INK_REDUCED]);
  assertEquals(ran.length, 2);
});

Deno.test("hostile: a drawing with no calls runs nothing and says nothing", async () => {
  const said: string[] = [];
  let runs = 0;
  await drawInk(
    {
      say: (message) => said.push(messageText(message)),
      run: () => {
        runs++;
        return Promise.resolve(true);
      },
    },
    { id: "b1", calls: [], reduced: false },
  );
  assertEquals([said.length, runs], [0, 0]);
});
