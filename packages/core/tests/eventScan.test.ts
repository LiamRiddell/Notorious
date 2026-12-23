/**
 * @module
 * The bounded event waits of `@notorious/core/testing` (#1277). A write is answered only once the
 * vault keeps it (ADR-0317), so its patch can reach the bridge before its answer: a wait from a
 * cursor taken after the answer may never see it. Each wait here fails within its limit rather
 * than asking the bridge again for many minutes, and a wait from a cursor taken before the write
 * sees its patch whichever came first.
 */
import { STICKY_CORE } from "#sticky-core";
import { ArgumentOutOfRangeError, TimeoutError } from "@notorious/validation/errors";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { assertFasterThan, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import type { CoreEvent } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { boardInProject } from "./projectKit.ts";
import {
  ask,
  cursorNow,
  type EventSource,
  follow,
  nextEvent,
  patchOf,
  scanEvents,
} from "../testing.ts";

/**
 * An event named `name` on a test topic.
 */
function eventNamed(name: string, seq = 1): CoreEvent {
  return { type: "event", topic: "board/test", seq, name, data: null };
}

/**
 * A bridge that answers `answers` in turn and then never answers again.
 */
function scripted(answers: readonly (readonly CoreEvent[])[]): EventSource & { asked: number[] } {
  const asked: number[] = [];
  return {
    asked,
    next(rawCursor: unknown) {
      const cursor = typeof rawCursor === "number" ? rawCursor : -1;
      asked.push(cursor);
      const events = answers[asked.length - 1];
      if (events === undefined) return new Promise(() => {});
      return Promise.resolve({
        cursor: cursor + events.length + 1,
        events: [...events],
        restart: false,
      });
    },
  };
}

Deno.test("event scan: finds an event in a later wait and answers that wait's cursor", async () => {
  const bridge = scripted([[], [eventNamed("board.presence")], [eventNamed("board.patch")]]);
  const found = await nextEvent(bridge, 4, "board.patch");
  assertEquals(found.name, "board.patch");
  // Each wait goes on from the cursor the one before answered.
  assertEquals(bridge.asked, [4, 5, 7]);
  const again = scripted([[eventNamed("board.patch")]]);
  assertEquals((await scanEvents(again, 0, (event) => event.seq, "a patch")).cursor, 2);
});

Deno.test("event scan: a limit that is not a positive number of milliseconds is refused", async () => {
  for (const limit of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const refused = await assertRejects(
      () => nextEvent(scripted([]), 0, "board.patch", limit),
      ArgumentOutOfRangeError,
    );
    assertEquals(refused.code, "argument.out-of-range");
  }
});

Deno.test("hostile: a bridge that never answers fails within the limit, never hangs", async () => {
  const started = performance.now();
  const late = await assertRejects(
    () => nextEvent(scripted([]), 0, "board.patch", 150),
    TimeoutError,
  );
  assertEquals(late.code, "operation.timed-out");
  assertEquals(late.context, { limitMs: 150 });
  assertFasterThan(performance.now() - started, 5_000, "the wait ended near its limit");
  // A bridge that keeps answering with other events also stops at the limit.
  const chatty: EventSource = {
    next: (cursor) =>
      new Promise((done) =>
        setTimeout(() =>
          done({
            cursor: Number(cursor) + 1,
            events: [eventNamed("board.presence")],
            restart: false,
          }), 5)
      ),
  };
  await assertRejects(() => nextEvent(chatty, 0, "board.patch", 100), TimeoutError);
});

Deno.test("hostile: a bridge that throws fails the wait at once, and odd names never match", async () => {
  const closed: EventSource = { next: () => Promise.reject(new Error("the app is closing")) };
  await assertRejects(() => nextEvent(closed, 0, "board.patch"), Error, "the app is closing");
  // Prototype names and look-alikes are names like any other: only the exact one matches.
  const odd = [...PROTOTYPE_WORDS, "board.p\u0430tch", "BOARD.PATCH", "board.patch "].map((name) =>
    eventNamed(name)
  );
  const many = Array.from({ length: 10_000 }, (_, index) => eventNamed("board.presence", index));
  const found = await nextEvent(
    scripted([odd, many, [eventNamed("board.patch", 7)]]),
    0,
    "board.patch",
  );
  assertEquals(found.seq, 7);
});

/**
 * A core with a vault and one board open on a followed topic, and a bridge to it.
 */
async function withFollowedBoard(
  run: (bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-event-scan-" });
  const core = await AppCore.start(
    {
      ...STICKY_CORE,
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Scan", join(root, "Documents"));
    const created = await boardInProject(core, "Board");
    assert(created.board !== null);
    await follow(bridge, `board/${created.board}`);
    await run(bridge, created.board);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Adds a sticky named `id` through the bridge, as the page does.
 */
async function addSticky(bridge: PageBridge, board: string, id: string): Promise<void> {
  const block = { id, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: id };
  const answer = await ask(bridge, {
    type: "board.run",
    board,
    commands: [{ command: "board.block.add", input: { block } }],
    note: null,
  });
  assertEquals(answer["ok"], true, JSON.stringify(answer));
}

Deno.test("event scan: a cursor from before the write finds its patch; a later one and a close fail fast", async () => {
  await withFollowedBoard(async (bridge, board) => {
    // Writes in a row: each patch is found from the cursor taken before its write, whether the
    // patch reached the bridge before the write's answer or after it.
    for (let index = 0; index < 3; index++) {
      const before = await cursorNow(bridge);
      await addSticky(bridge, board, `s${index}`);
      const patch = patchOf(await nextEvent(bridge, before, "board.patch"));
      assertEquals(patch.blocks.map((block) => block.id), [`s${index}`]);
    }
    // A cursor taken once the patch has come is past it, which is the wait #1277 hung on: it now
    // fails within its limit rather than asking again for twenty minutes.
    const before = await cursorNow(bridge);
    await addSticky(bridge, board, "late");
    await nextEvent(bridge, before, "board.patch");
    const after = await cursorNow(bridge);
    await assertRejects(() => nextEvent(bridge, after, "board.patch", 1_000), Error, "within");
    // A bridge closed while a wait is on fails it at once rather than leaving it waiting.
    const started = performance.now();
    const waiting = nextEvent(bridge, await cursorNow(bridge), "board.patch");
    bridge.close();
    await assertRejects(() => waiting, Error, "the app is closing");
    assertFasterThan(performance.now() - started, 5_000, "the closed bridge answered at once");
  });
});
