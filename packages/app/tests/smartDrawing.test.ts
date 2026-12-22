/**
 * Smart drawing on the pen (#168, ../src/smartDrawing.ts). Ordinary: a rough rectangle becomes one
 * `board.stroke.recognize` call carrying its points and the remembered styles; a line from a note
 * is a call; a stroke that is nothing makes none. Boundary: only the pen is read, never the
 * highlighter. Hostile: samples that are not numbers, no samples, two hundred thousand samples, a
 * scribble over a locked block (refused with the board's reason and no call), and the call's
 * points always fit the command's limit.
 */
import { messageText } from "../src/boardMessage.ts";
import "./strokeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import type { RecognitionBlock } from "@notorious/commands";
import type { StrokePoint } from "@notorious/model/blocks";
import type { EditAction } from "../src/editing/editController/editTypes.ts";
import type { CommandCall } from "../src/edits.ts";
import { translate } from "../src/language.ts";
import {
  KEEP_OFFER_SECONDS,
  penReadsStrokes,
  smartDrawing,
  smartInk,
  type SmartInkHost,
} from "../src/smartDrawing.ts";

/**
 * Samples along corners, a little shaky, with the default pressure.
 */
function along(corners: readonly (readonly [number, number])[], perSide = 25): StrokePoint[] {
  let state = 9;
  const noise = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296 - 0.5;
  };
  const points: StrokePoint[] = [];
  for (let side = 0; side < corners.length - 1; side++) {
    const from = corners[side];
    const to = corners[side + 1];
    if (from === undefined || to === undefined) continue;
    for (let step = 0; step < perSide; step++) {
      const share = step / perSide;
      points.push({
        x: from[0] + (to[0] - from[0]) * share + noise() * 3,
        y: from[1] + (to[1] - from[1]) * share + noise() * 3,
        pressure: 0.5,
      });
    }
  }
  const last = corners.at(-1);
  if (last !== undefined) points.push({ x: last[0], y: last[1], pressure: 0.5 });
  return points;
}

/**
 * A block the scene holds.
 */
function block(id: string, x: number, y: number, locked = false): RecognitionBlock {
  return { id, kind: "note", x, y, w: 100, h: 100, parent: null, locked };
}

const BOX = [[500, 500], [700, 500], [700, 620], [500, 620], [504, 508]] as const;

Deno.test("smart drawing: a rough rectangle is one recognize call with its points", () => {
  const made = smartDrawing(along(BOX), 1, []);
  assertEquals(made.refused, null);
  assertEquals(made.calls.length, 1);
  const [call] = made.calls;
  assertEquals(call?.command, "board.stroke.recognize");
  const points = call?.input["points"];
  assert(Array.isArray(points) && points.length % 3 === 0 && points.length >= 12);
});

Deno.test("smart drawing: the remembered styles are passed on, empty ones left out", () => {
  const styled = smartDrawing(along(BOX), 1, [], {
    shape: { border: "red" },
    line: { width: 4 },
  });
  assertEquals(styled.calls[0]?.input["style"], { border: "red" });
  assertEquals(styled.calls[0]?.input["line"], { width: 4 });
  const plain = smartDrawing(along(BOX), 1, [], { shape: {}, line: {} });
  assertEquals("style" in (plain.calls[0]?.input ?? {}), false);
  assertEquals("line" in (plain.calls[0]?.input ?? {}), false);
});

Deno.test("smart drawing: a line from a note is a call, and with no block under it is not", () => {
  const blocks = [block("a", 0, 0), block("b", 400, 0)];
  const line = along([[50, 50], [450, 50]], 40);
  assertEquals(smartDrawing(line, 1, blocks).calls.length, 1);
  assertEquals(smartDrawing(line, 1, []).calls, []);
});

Deno.test("smart drawing: a stroke that is nothing makes no call and no complaint", () => {
  const curve = Array.from({ length: 60 }, (_, at) => ({
    x: at * 6,
    y: Math.sin(at / 9) * 60,
    pressure: 0.5,
  }));
  assertEquals(smartDrawing(curve, 1, []), { calls: [], refused: null });
  assertEquals(smartDrawing([], 1, []), { calls: [], refused: null });
});

Deno.test("smart drawing: a scribble over a locked block is refused with the board's reason", () => {
  const zigzag = along(
    [[0, 0], [300, 20], [0, 40], [300, 60], [0, 80], [300, 100], [0, 120]],
    20,
  );
  const made = smartDrawing(zigzag, 1, [block("held", 20, 10, true)]);
  assertEquals(made.calls, []);
  assert(made.refused?.includes("held"));
  assertEquals(smartDrawing(zigzag, 1, [block("free", 20, 10)]).calls.length, 1);
});

Deno.test("smart drawing: hostile: samples that are not numbers are dropped, not sent", () => {
  const poisoned = [
    ...along(BOX).slice(0, 40),
    { x: Number.NaN, y: 4, pressure: 0.5 },
    { x: Infinity, y: 4, pressure: 0.5 },
    ...along(BOX).slice(40),
  ];
  const made = smartDrawing(poisoned, 1, []);
  const points = made.calls[0]?.input["points"];
  assert(Array.isArray(points) && points.every((value) => Number.isFinite(value)));
});

Deno.test("smart drawing: hostile: two hundred thousand samples still fit the command's limit", () => {
  const dense = along(BOX, 50_000);
  const made = smartDrawing(dense, 1, []);
  const points = made.calls[0]?.input["points"];
  assert(Array.isArray(points) && points.length <= 30_000);
});

Deno.test("smart drawing: only the pen is read, never the highlighter or another kind", () => {
  assertEquals(penReadsStrokes("stroke", "pen"), true);
  assertEquals(penReadsStrokes("stroke", undefined), true);
  assertEquals(penReadsStrokes("stroke", "highlighter"), false);
  assertEquals(penReadsStrokes("note", "pen"), false);
  assertEquals(
    penReadsStrokes("stroke", "__proto__"),
    true,
    "an unknown choice draws with the pen",
  );
});

/**
 * A board for smart ink: it keeps the calls it ran, an undo depth that grows with each change, and
 * what it said and offered.
 */
function inkHost(blocks: readonly RecognitionBlock[] = [], refuse = false) {
  // The log of what the host ran, said and offered; the undo depth moves with each change.
  const log: {
    ran: (readonly CommandCall[])[];
    said: string[];
    offered: { text: string; action: EditAction; seconds: number }[];
    depth: number;
    undone: number;
  } = { ran: [], said: [], offered: [], depth: 0, undone: 0 };
  const host: SmartInkHost = {
    blocks: () => blocks,
    styles: () => ({}),
    run: (calls) => {
      if (refuse) return false;
      log.ran.push(calls);
      log.depth++;
      return true;
    },
    undoDepth: () => log.depth,
    undo: () => {
      log.depth--;
      log.undone++;
    },
    say: (message) => log.said.push(messageText(message)),
    offer: (text, action, seconds) => log.offered.push({ text, action, seconds }),
  };
  return { host, log };
}

/**
 * The drawing the pen would have added, kept to be drawn if the stroke is kept as drawn.
 */
const RAW: CommandCall[] = [{ command: "board.block.add", input: { block: { id: "raw" } } }];

Deno.test("smart ink: a rough rectangle is made as one change and Keep as drawing is offered for 4 s", async () => {
  const { host, log } = inkHost();
  assertEquals(await smartInk(host, along(BOX), 1, RAW), true);
  assertEquals(log.ran.length, 1);
  assertEquals(log.ran[0]?.[0]?.command, "board.stroke.recognize");
  assertEquals(log.offered.length, 1);
  assertEquals(log.offered[0]?.text, translate("sd.made"));
  assertEquals(log.offered[0]?.action.label, translate("sd.keep"));
  assertEquals(log.offered[0]?.seconds, KEEP_OFFER_SECONDS);
});

Deno.test("smart ink: Keep as drawing takes the change back and draws the stroke as it was", async () => {
  const { host, log } = inkHost();
  await smartInk(host, along(BOX), 1, RAW);
  log.offered[0]?.action.run();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(log.undone, 1);
  assertEquals(log.ran.at(-1), RAW);
  assertEquals(log.ran.length, 2, "the shape, then the drawing");
});

Deno.test("smart ink: Keep as drawing after the board changed does nothing but say so", async () => {
  const { host, log } = inkHost();
  await smartInk(host, along(BOX), 1, RAW);
  // Someone else's change lands before the offer is taken.
  log.depth++;
  log.offered[0]?.action.run();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(log.undone, 0, "no one else's work is undone");
  assertEquals(log.ran.length, 1, "no drawing is added");
  assert(log.said.some((message) => message.startsWith("Too late")));
});

Deno.test("smart ink: a stroke that is nothing, or a refused one, leaves the pen to draw it", async () => {
  const none = inkHost();
  const curve = Array.from({ length: 60 }, (_, at) => ({
    x: at * 6,
    y: Math.sin(at / 9) * 60,
    pressure: 0.5,
  }));
  assertEquals(await smartInk(none.host, curve, 1, []), false);
  assertEquals(none.log.ran, []);
  assertEquals(none.log.offered, []);
  // The board refusing the change draws nothing and offers nothing.
  const refused = inkHost([], true);
  assertEquals(await smartInk(refused.host, along(BOX), 1, []), false);
  assertEquals(refused.log.offered, []);
  // A scribble over a locked block says why, and the pen keeps the stroke.
  const locked = inkHost([block("held", 20, 10, true)]);
  const zigzag = along(
    [[0, 0], [300, 20], [0, 40], [300, 60], [0, 80], [300, 100], [0, 120]],
    20,
  );
  assertEquals(await smartInk(locked.host, zigzag, 1, []), false);
  assert(locked.log.said.some((message) => message.includes("held")));
});
