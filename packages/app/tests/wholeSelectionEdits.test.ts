/**
 * @module
 * A gesture or an edit on a whole selection fits one `board.run` (#1324): a drag, a nudge, a
 * group turn, a resize and a delete of 501 and of 10,000 blocks each send calls the Core API
 * takes as one change, where 501 was refused whole before. Past what one change holds, the page
 * says so before it sends anything, and the blocks drawn ahead go back. The precision eraser cuts
 * only the drawings whose pieces fit one change and says how many it left whole, never half a
 * drawing. Boundary: exactly the most a run holds, and one more. Hostile: prototype words and
 * look-alike ids are sent for the board to refuse, never dropped or crashing the plan.
 */
import { messageText } from "../src/boardMessage.ts";
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { STAND_IN_STROKE as STROKE } from "./strokeStandIn.ts";
import { CORE_METHOD_TABLE, MAX_RUN_OPERATIONS } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { BoardController } from "../src/boardController.ts";
import type { BoardChromeEvents } from "../src/boardChromeEvents.ts";
import { Bridge } from "../src/bridge.ts";
import { type CommandCall, framedMove, framedReshape, rotateGroup } from "../src/edits.ts";
import { eraseDrawings } from "../src/eraseDrawings.ts";
import { removalPlan, sceneRemovalSource } from "../src/frameRemoval.ts";
import { erasedInPart, tooLargeRefusal } from "../src/refusalMessages.ts";
import { fakeCore } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A sticky `id` at `x`, `y`, 100 by 100, its type at a fixed size of 20, inside `parent`.
 */
function sticky(id: string, x: number, y: number, parent: string | null = null): SceneBlock {
  return {
    id,
    kind: "sticky",
    x,
    y,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { fontSize: 20 },
  };
}

/**
 * A board of `count` stickies, a hundred to a row 120 units apart.
 */
function board(count: number): SceneBlock[] {
  return Array.from(
    { length: count },
    (_, index) => sticky(`s${index}`, (index % 100) * 120, Math.floor(index / 100) * 120),
  );
}

/**
 * Whether the Core API takes `calls` as one `board.run`: the page's bridge sends nothing else.
 */
function oneRun(calls: readonly CommandCall[]): boolean {
  const params = { board: BOARD, commands: calls, note: null };
  return check(CORE_METHOD_TABLE["board.run"].params, params).ok;
}

Deno.test("whole selection: a drag, a nudge and a turn of 501 and of 10,000 blocks are one run each", () => {
  for (const count of [501, 10_000]) {
    const blocks = board(count);
    const moves = blocks.map((block) => ({ id: block.id, x: block.x + 1, y: block.y }));
    const dragged = framedMove(moves, blocks).calls;
    assertEquals(dragged.length, count);
    assert(oneRun(dragged), `drag of ${count}`);
    const turns = blocks.map((block) => ({ id: block.id, rotation: 15 }));
    const turned = rotateGroup({ moves, turns }, blocks).calls;
    assertEquals(turned.length, count + 1, "one turn call for every block at one angle");
    assert(oneRun(turned), `turn of ${count}`);
  }
});

Deno.test("whole selection: a resize of 10,000 stickies sends three calls each, the most one run holds", () => {
  for (const count of [501, 10_000]) {
    const blocks = board(count);
    // Doubled and shifted: each moves, sizes and scales its fixed type size.
    const changes = blocks.map((block) => ({
      id: block.id,
      x: block.x * 2 + 10,
      y: block.y * 2 + 10,
      w: 200,
      h: 200,
    }));
    const calls = framedReshape(changes, blocks).calls;
    assertEquals(calls.length, count * 3);
    assert(oneRun(calls), `resize of ${count}`);
  }
  assertEquals(10_000 * 3, MAX_RUN_OPERATIONS);
});

Deno.test("whole selection: deleting 10,000 blocks, frames with what they hold, is one run", () => {
  // A hundred frames holding 99 stickies each.
  const blocks: SceneBlock[] = [];
  for (let frame = 0; frame < 100; frame++) {
    blocks.push({ ...sticky(`f${frame}`, frame * 2_000, 0), kind: "frame", w: 1_900, h: 1_900 });
    for (let card = 0; card < 99; card++) {
      blocks.push(sticky(`f${frame}s${card}`, frame * 2_000 + card, 10, `f${frame}`));
    }
  }
  const plan = removalPlan(blocks.map((block) => block.id), sceneRemovalSource(blocks));
  assertEquals([plan.calls.length, plan.removed.size], [100, 10_000]);
  assert(oneRun(plan.calls));
  const loose = board(10_000);
  const each = removalPlan(loose.map((block) => block.id), sceneRemovalSource(loose));
  assertEquals(each.calls.length, 10_000);
  assert(oneRun(each.calls));
});

Deno.test("whole selection: one call past what a run holds is not one run", () => {
  const call = { command: "board.block.move", input: { id: "s0", x: 0, y: 0 } };
  assert(oneRun(Array.from({ length: MAX_RUN_OPERATIONS }, () => call)));
  assert(!oneRun(Array.from({ length: MAX_RUN_OPERATIONS + 1 }, () => call)));
});

Deno.test("hostile: prototype words and look-alike ids are sent for the board to refuse", async () => {
  const lookAlike = `${String.fromCodePoint(0x455)}0`;
  await expectPrototypeUntouched(() => {
    for (const id of [...PROTOTYPE_WORDS, lookAlike]) {
      const blocks = [...board(600), sticky(id, 0, 0)];
      const moves = blocks.map((block) => ({ id: block.id, x: 5, y: 5 }));
      const calls = framedMove(moves, blocks).calls;
      assertEquals(calls.length, 601, id);
      assert(oneRun(calls), id);
    }
  });
});

/**
 * A chrome that records only the messages shown to the person.
 */
function recordingChrome(messages: string[]): BoardChromeEvents {
  return {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: (text) => void (text === null ? null : messages.push(messageText(text))),
    peers: () => {},
  };
}

Deno.test("board writes: more than one change holds is refused in words before anything is sent", async () => {
  const messages: string[] = [];
  const sent: number[] = [];
  const core = fakeCore({
    answer: (method, params) => {
      const commands: unknown = Reflect.get(Object(params), "commands");
      if (method === "board.run" && Array.isArray(commands)) sent.push(commands.length);
      return Promise.resolve({ ok: true, seq: 2 });
    },
  });
  const bridge = new Bridge(core.bindings);
  const controller = new BoardController(BOARD, bridge, recordingChrome(messages));
  const call = { command: "board.block.move", input: { id: "s0", x: 1, y: 1 } };
  assertEquals(await controller.run(Array.from({ length: MAX_RUN_OPERATIONS }, () => call)), true);
  assertEquals([sent, messages], [[MAX_RUN_OPERATIONS], []]);
  const over = Array.from({ length: MAX_RUN_OPERATIONS + 1 }, () => call);
  assertEquals(await controller.run(over), false);
  assertEquals(sent, [MAX_RUN_OPERATIONS], "nothing more was sent");
  assertEquals(messages, [tooLargeRefusal(MAX_RUN_OPERATIONS + 1)]);
  assertEquals(
    messages[0],
    "That changes 30,001 things at once, more than the 30,000 one change holds. Select fewer and try again",
  );
  bridge.stop();
});

/**
 * A level drawing `id`, 1,000 units long, with a point every 5 units.
 */
function longLine(id: string): SceneBlock {
  const points: number[] = [];
  for (let x = 2; x <= 1_002; x += 5) points.push(x, 6, 0.5);
  return { ...sticky(id, 0, 4), kind: STROKE.kind, w: 1_004, h: 12, points, style: {} };
}

/**
 * A swipe that zigzags across the line every 10 units, cutting it into many pieces.
 */
const ZIGZAG = {
  precise: true,
  path: Array.from({ length: 101 }, (_, at) => ({ x: at * 10 + 5, y: at % 2 === 0 ? -20 : 40 })),
  reach: 1,
};

Deno.test("eraser: cutting more drawings than one change holds leaves the rest whole, and says so", () => {
  const drawings = Array.from({ length: 1_000 }, (_, at) => longLine(`d${at}`));
  const ids = drawings.map((drawing) => drawing.id);
  let next = 0;
  const erasure = eraseDrawings(ids, drawings, () => undefined, ZIGZAG, () => `p${next++}`);
  assert(erasure.calls.length <= MAX_RUN_OPERATIONS, String(erasure.calls.length));
  assert(oneRun(erasure.calls));
  // Every drawing is either cut whole, its removal with its pieces, or left as it was.
  const removed = erasure.calls.filter((call) => call.command === "board.block.remove").length;
  assert(removed > 0 && erasure.left > 0, `${removed} cut, ${erasure.left} left`);
  assertEquals(removed + erasure.left, 1_000);
  assertEquals(erasure.calls[0]?.command, "board.block.remove");
  assertEquals(
    erasedInPart(erasure.left),
    `${erasure.left} drawings were left as they were: one erase changes at most 30,000 things. Erase again to finish`,
  );
  assertEquals(
    erasedInPart(1),
    "1 drawing was left as it was: one erase changes at most 30,000 things. Erase again to finish",
  );
});

Deno.test("eraser: a later drawing that still fits is erased after one that did not", () => {
  const drawings = [longLine("big"), { ...longLine("small"), points: [2, 6, 0.5, 7, 6, 0.5] }];
  const whole = { precise: false, path: [], reach: 1 };
  // Room for one call: the first removal fits, the second does not.
  const one = eraseDrawings(["big", "small"], drawings, () => undefined, whole, undefined, 1);
  assertEquals([one.calls.length, one.left], [1, 1]);
  // With precision the big drawing's pieces do not fit in three calls; the small one's do.
  const cut = eraseDrawings(["big", "small"], drawings, () => undefined, ZIGZAG, undefined, 3);
  assertEquals(cut.left, 1);
  assertEquals(cut.calls[0]?.input["id"], "small");
  // No room at all erases nothing and counts every marked drawing.
  assertEquals(eraseDrawings(["big"], drawings, () => undefined, whole, undefined, 0).left, 1);
});
