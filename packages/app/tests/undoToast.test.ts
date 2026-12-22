/**
 * The undo and redo toast (design specification §4.11.1, #1715): a step names its label, or the
 * blocks it changed; steps the same way within the hold update one toast to a count; the other
 * way, or after the hold, starts again; an agent's step names the agent; the action is the
 * opposite step; a hostile label is one cut line.
 */
import { assert, assertEquals } from "@std/assert";
import { DURATION } from "@notorious/ui/motion";
import { MAX_STEP_LABEL, nextUndoToast, stepLabel, undoToastAction } from "../src/undoToast.ts";
import { revealCamera } from "../src/historyStep.ts";

const HOLD = DURATION["duration-toast-hold"];

Deno.test("undo toast: the label, or the blocks the step changed", () => {
  assertEquals(
    nextUndoToast(null, { step: "undo", label: "Move 3 blocks", touched: 3, now: 0 }).title,
    "Undid: Move 3 blocks",
  );
  assertEquals(
    nextUndoToast(null, { step: "redo", label: null, touched: 1, now: 0 }).title,
    "Redid: a change to 1 block",
  );
  assertEquals(stepLabel(null, 4), "a change to 4 blocks");
  assertEquals(stepLabel("   ", Number.NaN), "a change");
  assertEquals(stepLabel(null, -3), "a change");
});

Deno.test("undo toast: steps the same way within the hold count up in one toast", () => {
  let toast = nextUndoToast(null, { step: "undo", label: "Move", touched: 1, now: 0 });
  toast = nextUndoToast(toast, { step: "undo", label: "Rename", touched: 1, now: 500 });
  toast = nextUndoToast(toast, { step: "undo", label: "Color", touched: 1, now: 900 });
  assertEquals([toast.count, toast.title], [3, "Undid 3 changes"]);
  // The other way, after the hold, or a clock that went back starts again.
  assertEquals(
    nextUndoToast(toast, { step: "redo", label: "Color", touched: 1, now: 1_000 }).count,
    1,
  );
  assertEquals(
    nextUndoToast(toast, { step: "undo", label: "X", touched: 1, now: 900 + HOLD }).count,
    1,
  );
  assertEquals(nextUndoToast(toast, { step: "undo", label: "X", touched: 1, now: 0 }).count, 1);
});

Deno.test("undo toast: an agent's step names the agent; the action is the opposite step", () => {
  const by = { kind: "agent" as const, name: "Claude" };
  const agent = nextUndoToast(null, {
    step: "undo",
    label: "Move 3 blocks",
    touched: 3,
    by,
    now: 0,
  });
  assertEquals(agent.title, "Claude undid: Move 3 blocks");
  const blank = nextUndoToast(null, {
    step: "undo",
    label: "Move",
    touched: 1,
    by: { kind: "agent", name: " " },
    now: 0,
  });
  assertEquals(blank.title, "Undid: Move");
  assertEquals(undoToastAction(agent), { label: "Redo", command: "board.history.redo" });
  assertEquals(undoToastAction({ ...agent, step: "redo" }).command, "board.history.undo");
});

Deno.test("undo toast: a hostile label is one line, cut, and text", () => {
  const long = stepLabel("x".repeat(10_000), 1);
  assertEquals(long.length, MAX_STEP_LABEL);
  assert(long.endsWith("…"));
  assertEquals(
    stepLabel("Move\n\n<script>alert(1)</script>\t", 1),
    "Move <script>alert(1)</script>",
  );
  assertEquals(stepLabel("__proto__", 1), "__proto__");
});

Deno.test("undo glide: an offscreen change glides there at the same zoom; one on screen stays", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const viewport = { width: 1000, height: 800 };
  assertEquals(revealCamera([{ x: 100, y: 100, w: 50, h: 50 }], camera, viewport), null);
  const to = revealCamera([{ x: 3000, y: 100, w: 50, h: 50 }], camera, viewport);
  assert(to !== null && to.zoom === 1 && to.x > 2000);
  assertEquals(revealCamera([{ x: Number.NaN, y: 0, w: 1, h: 1 }], camera, viewport), null);
  assertEquals(revealCamera([], camera, viewport), null);
  assertEquals(
    revealCamera([{ x: 3000, y: 0, w: 1, h: 1 }], { x: 0, y: 0, zoom: 0 }, viewport),
    null,
  );
});

Deno.test("undo toast: an agent's steps coalesce with the agent's only, never the person's (#1738)", () => {
  const scout = { kind: "agent" as const, name: "Scout" };
  let toast = nextUndoToast(null, { step: "undo", label: null, touched: 3, by: scout, now: 0 });
  assertEquals(toast.title, "Scout undid: a change to 3 blocks");
  toast = nextUndoToast(toast, { step: "undo", label: null, touched: 1, by: scout, now: 100 });
  assertEquals([toast.count, toast.title], [2, "Scout undid 2 changes"]);
  const mine = nextUndoToast(toast, { step: "undo", label: "Move", touched: 1, now: 200 });
  assertEquals(
    [mine.count, mine.title, mine.by],
    [1, "Undid: Move", ""],
    "the person's own starts again",
  );
});
