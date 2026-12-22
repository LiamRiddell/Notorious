/**
 * @module
 * The preview's settle after a story's play: it waits for the text a board still owes, so a
 * picture is never taken of empty rows, and it gives up after its own limit rather than hang a
 * story whose board never finishes.
 */
import { assert, assertEquals } from "@std/assert";
import {
  DRAWING_LIMIT_MS,
  drawingLimitOf,
  settleBoard,
  settleDrawing,
} from "../harness/toolbarSettle.ts";
import { assertFasterThan } from "#test-kit";

/**
 * Runs `body` with a page that has a harness whose readings are `readings`, a `document` with
 * nothing animating or settling, and a `requestAnimationFrame` that ticks about every 2 ms.
 */
async function onAPage(
  readings: Record<string, () => unknown>,
  body: () => Promise<void>,
): Promise<void> {
  const saved = {
    harness: Reflect.get(globalThis, "notoriousStoryHarness"),
    frame: Reflect.get(globalThis, "requestAnimationFrame"),
    document: Reflect.get(globalThis, "document"),
  };
  Reflect.set(globalThis, "notoriousStoryHarness", readings);
  Reflect.set(
    globalThis,
    "requestAnimationFrame",
    (callback: (time: number) => void) => setTimeout(() => callback(performance.now()), 2),
  );
  Reflect.set(globalThis, "document", {
    getAnimations: () => [],
    querySelectorAll: () => [],
  });
  try {
    await body();
  } finally {
    Reflect.set(globalThis, "notoriousStoryHarness", saved.harness);
    Reflect.set(globalThis, "requestAnimationFrame", saved.frame);
    Reflect.set(globalThis, "document", saved.document);
  }
}

/**
 * Readings of a board whose text is owed until `drawn()` says so, its camera and frames still.
 */
function boardOwing(drawn: () => boolean): Record<string, () => unknown> {
  return {
    camera: () => ({ x: 0, y: 0, zoom: 1 }),
    boardFrames: () => 1,
    textPending: () => !drawn(),
  };
}

Deno.test("settleDrawing: waits while the board owes text, and stops when it is drawn", async () => {
  const started = performance.now();
  await onAPage(boardOwing(() => performance.now() - started > 60), async () => {
    await settleDrawing(5_000);
    assert(performance.now() - started >= 60, "it waited for the text");
    assertFasterThan(performance.now() - started, 1_000, "and no longer than that");
  });
});

Deno.test("settleDrawing: waits for pointed content still arriving, text drawn or not", async () => {
  const started = performance.now();
  const arrived = () => performance.now() - started > 60;
  await onAPage(
    { ...boardOwing(() => true), contentPending: () => !arrived() },
    async () => {
      await settleDrawing(5_000);
      assert(arrived(), "it waited for the content");
    },
  );
});

Deno.test("settleDrawing: gives up at its limit when the text is never drawn", async () => {
  const started = performance.now();
  await onAPage(boardOwing(() => false), async () => {
    await settleDrawing(80);
  });
  const took = performance.now() - started;
  assert(took >= 80 && took < 1_500, `it stopped at its limit, after ${took} ms`);
});

Deno.test("settleDrawing: answers at once on a page with no board or a reading that is not a function", async () => {
  await onAPage({}, async () => {
    const started = performance.now();
    await settleDrawing(5_000);
    assertFasterThan(performance.now() - started, 200, "nothing to wait for without a reading");
  });
  await onAPage({ textPending: () => "yes", camera: () => 1 }, async () => {
    const started = performance.now();
    await settleDrawing(5_000);
    assertFasterThan(performance.now() - started, 200, "only a true answer holds the picture");
  });
});

Deno.test("settleBoard: the picture waits for the owed text, though the settle limit is shorter", async () => {
  const started = performance.now();
  const drawn = () => performance.now() - started > 150;
  await onAPage(boardOwing(drawn), async () => {
    // The settle limit (30 ms) is shorter than the time the text takes; its own limit is not.
    await settleBoard(30, 5_000);
    assertEquals(drawn(), true, "the text was drawn before the settle ended");
  });
});

Deno.test("drawingLimitOf: keeps a limit in milliseconds, and answers the default for NaN, infinity and a negative", () => {
  assertEquals(drawingLimitOf(0), 0);
  assertEquals(drawingLimitOf(80), 80);
  assertEquals(drawingLimitOf(29_999.5), 29_999.5);
  for (
    const hostile of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -0.001]
  ) {
    assertEquals(drawingLimitOf(hostile), DRAWING_LIMIT_MS, String(hostile));
  }
});
