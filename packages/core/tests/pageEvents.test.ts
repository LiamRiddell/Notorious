/**
 * The page's wait for events through the bridge: the cursor it sends is read through the shared
 * PAGE_EVENT_CURSOR model, and every answer fits PAGE_EVENTS_ANSWER, the model the page reads.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  removeWithRetry,
  VALUE_EDGES,
} from "#test-kit";
import { check, is } from "@notorious/validation";
import {
  CORE_SERVER_SCHEMAS,
  MAX_PAGE_EVENTS,
  PAGE_EVENTS_ANSWER,
  type PageEventsAnswer,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { MAX_QUEUED_EVENTS, PageBridge } from "../src/pageBridge.ts";
import { follow } from "../testing.ts";

/**
 * A core with no vault and a bridge following the app topic, so its snapshot is event 1.
 */
async function withBridge(run: (bridge: PageBridge) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-page-events-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await follow(bridge, "app");
    await run(bridge);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Throws unless `answer` fits the shared model and each of its events reads as an event.
 */
function expectReadable(answer: PageEventsAnswer, what: string): void {
  const read = check(PAGE_EVENTS_ANSWER, answer);
  assert(read.ok, `${what}: ${read.ok ? "" : read.problem.message}`);
  for (const event of answer.events) assert(is(CORE_SERVER_SCHEMAS.event, event), what);
}

Deno.test("page events: the bridge keeps as many events as one answer may carry", () => {
  assertEquals(MAX_QUEUED_EVENTS, MAX_PAGE_EVENTS);
});

Deno.test("page events: a page starting out is told where events stand, then catches up", async () => {
  await withBridge(async (bridge) => {
    const start = await bridge.next(-1);
    expectReadable(start, "start");
    assertEquals([start.events, start.restart], [[], true]);
    assert(start.cursor >= 1, "the app snapshot is queued");
    // From the beginning, the snapshot arrives; negative zero is the same cursor as zero.
    for (const cursor of [0, -0]) {
      const caughtUp = await bridge.next(cursor);
      expectReadable(caughtUp, String(cursor));
      assertEquals(caughtUp.restart, false);
      assertEquals(caughtUp.cursor, start.cursor);
      assertEquals(caughtUp.events[0]?.name, "app.snapshot");
    }
  });
});

Deno.test("page events: hostile: a cursor that is not one starts the page over at once", async () => {
  await withBridge(async (bridge) => {
    const { cursor: now } = await bridge.next(-1);
    await expectPrototypeUntouched(async () => {
      const notCursors = [
        ...VALUE_EDGES.filter((value) => value !== 0),
        ...NUMERIC_EDGES.filter((value) => value !== 0),
        ...PROTOTYPE_WORDS,
        String(now),
        now + 1,
        now + 0.5,
        { valueOf: () => 1 },
      ];
      for (const value of notCursors) {
        const started = performance.now();
        const answer = await bridge.next(value);
        expectReadable(answer, String(typeof value));
        assertEquals([answer.cursor, answer.events, answer.restart], [now, [], true]);
        assertFasterThan(performance.now() - started, 1_000, "nothing waits for the long poll");
      }
    });
  });
});
