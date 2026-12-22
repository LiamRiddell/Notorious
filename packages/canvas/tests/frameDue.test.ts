/**
 * @module
 * What the scene's next frame owes (#1312): the first frame draws the board; a frame asked for only
 * by others' moving cursors draws them and leaves the overlay alone; the overlay alone leaves the
 * renderer alone; the board draws every part; a tick draws none; what is asked for while a frame
 * draws is owed to the next; and values that are no part, prototype names among them, ask for
 * nothing.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { FRAME_PARTS, FrameDue, type FramePlan, isFramePart } from "../src/frameDue.ts";

/**
 * A plan that draws nothing.
 */
const NOTHING: FramePlan = { board: false, overlay: false, peers: false, render: false };

/**
 * A frame due with the first frame, which draws the board, already taken.
 */
function settled(): FrameDue {
  const due = new FrameDue();
  due.take();
  return due;
}

Deno.test("frame due: the first frame draws the board, and then nothing is owed", () => {
  const due = new FrameDue();
  assert(due.board);
  assert(due.owed);
  assertEquals(due.take(), { board: true, overlay: true, peers: true, render: true });
  assertFalse(due.owed);
  assertEquals(due.take(), NOTHING);
});

Deno.test("frame due: moving cursors alone draw the cursors and leave the overlay alone", () => {
  const due = settled();
  // Fifteen writers' cursors each ask for the frame, many times over.
  for (let writer = 0; writer < 15 * 4; writer++) due.ask("peers");
  assertFalse(due.board);
  assertEquals(due.take(), { board: false, overlay: false, peers: true, render: true });
});

Deno.test("frame due: the overlay alone leaves the board, the cursors and the renderer alone", () => {
  const due = settled();
  due.ask("overlay");
  assertEquals(due.take(), { board: false, overlay: true, peers: false, render: false });
});

Deno.test("frame due: the overlay and the cursors together draw both, and still not the board", () => {
  const due = settled();
  due.ask("peers");
  due.ask("overlay");
  due.ask("peers");
  assertEquals(due.take(), { board: false, overlay: true, peers: true, render: true });
});

Deno.test("frame due: the board draws every part, whatever else was asked for, in any order", () => {
  for (const before of FRAME_PARTS) {
    for (const after of FRAME_PARTS) {
      const due = settled();
      due.ask(before);
      due.ask("board");
      due.ask(after);
      assertEquals(due.take(), { board: true, overlay: true, peers: true, render: true });
    }
  }
});

Deno.test("frame due: a tick runs the frame's steps and draws none of its parts", () => {
  const due = settled();
  due.ask("tick");
  assertFalse(due.owed);
  assertEquals(due.take(), NOTHING);
});

Deno.test("frame due: what is asked for while a frame draws is owed to the next frame", () => {
  const due = settled();
  due.ask("peers");
  const plan = due.take();
  assert(plan.peers);
  // A cursor still gliding asks for the next frame while it is drawn.
  due.ask("peers");
  assertEquals(due.take(), { board: false, overlay: false, peers: true, render: true });
  assertEquals(due.take(), NOTHING);
});

Deno.test("frame due: a plan taken is a value the next request does not change", () => {
  const due = settled();
  due.ask("overlay");
  const plan = due.take();
  due.ask("board");
  assertEquals(plan, { board: false, overlay: true, peers: false, render: false });
});

Deno.test("frame due: only the four parts are parts", () => {
  for (const part of FRAME_PARTS) assert(isFramePart(part), part);
  assertEquals(FRAME_PARTS.length, 4);
  assert(Object.isFrozen(FRAME_PARTS));
  // Typos, a padded name, a Cyrillic look-alike "о" in "board" and script-shaped text.
  const near = ["Board", "board ", "bоard", "peer", "overlay\u0000", ...TEXT_EDGES];
  for (const value of [...near, ...VALUE_EDGES]) {
    assertFalse(isFramePart(value), typeof value);
  }
});

Deno.test("frame due: a value from outside that is no part asks for nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...PROTOTYPE_WORDS, "bоard", 1, null, {}]) {
      const due = settled();
      // A value from outside the types, as a script or an agent could pass, is refused.
      Reflect.apply(FrameDue.prototype.ask, due, [value]);
      assertEquals(due.take(), NOTHING, typeof value);
    }
  });
});
