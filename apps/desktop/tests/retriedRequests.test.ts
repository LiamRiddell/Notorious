/**
 * @module
 * A retry never applies twice, and a page that follows a topic again resumes after the last
 * event it saw (#269, core.md, Resilient by design), through the real core: a window reloaded
 * in the middle of a `board.run` sends it again and the note is added once; an id sent again
 * with other content is refused; hostile ids, ten thousand ids and a sequence number from the
 * future are each answered honestly.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { Bridge, PendingRequests, type RequestStore } from "@notorious/app/coreClient";
import { type CoreEvent, type CoreReply } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, PageBridge, RESUMABLE_EVENTS } from "@notorious/core";
import { recordOf } from "@notorious/core/testing";
import { ownField } from "@notorious/validation";

/**
 * A core with one vault holding one board, and the window's bridge to it.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
  resumable?: number,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-retry-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  }, () => newId());
  const bridge = new PageBridge(core, resumable === undefined ? {} : { resumable });
  try {
    await core.runCommand("app.vault.create", { name: "Trip", location: root });
    const made = recordOf(await runBoardCommand(core, { name: "Plan" }));
    const board = made["board"];
    assert(typeof board === "string");
    await run(core, bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * A `board.run` request adding the note `id`.
 */
function addNote(requestId: number, board: string, id: string) {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: id };
  return {
    type: "request",
    id: requestId,
    method: "board.run",
    params: { board, commands: [{ command: "board.block.add", input: { block } }], note: null },
  };
}

/**
 * Lets the board's changes reach the person's view and the page: a change is sent on about
 * a frame after it is made.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 100));
}

/**
 * The block ids on a board, once its changes have settled.
 */
async function blocksOf(core: AppCore, board: string): Promise<string[]> {
  await settle();
  return (await core.openBoard(board)).blocks.map((block) => block.id).sort();
}

/**
 * Session storage in memory, shared by two loads of the page.
 */
function memoryStore(): RequestStore {
  let value: string | null = null;
  return { read: () => value, write: (next) => void (value = next) };
}

/**
 * The events the page has been sent on `topic` after `cursor`.
 */
async function eventsOn(bridge: PageBridge, topic: string, cursor: number): Promise<CoreEvent[]> {
  await settle();
  const answer = await bridge.next(cursor);
  return answer.events.filter((event) => event.topic === topic);
}

Deno.test("retry: the same board.run sent twice adds one note and answers the same", async () => {
  await withBoard(async (core, bridge, board) => {
    const first = await bridge.receive(addNote(5, board, "n1"));
    const again = await bridge.receive(addNote(5, board, "n1"));
    assertEquals(first.ok, true);
    assertEquals(again, first);
    // Sent twice at once, it still runs once.
    const [one, two] = await Promise.all([
      bridge.receive(addNote(6, board, "n2")),
      bridge.receive(addNote(6, board, "n2")),
    ]);
    assertEquals(one, two);
    assertEquals(await blocksOf(core, board), ["n1", "n2"]);
  });
});

Deno.test("retry: a window reloaded in the middle of a board.run makes the change once", async () => {
  await withBoard(async (core, bridge, board) => {
    const store = memoryStore();
    // The first load sends the edit; the core makes it, but the window reloads before the
    // reply reaches the page.
    let reached: Promise<CoreReply> | null = null;
    const first = new Bridge({
      notoriousRequest: (message) => {
        reached = bridge.receive(message);
        return new Promise(() => {});
      },
      notoriousEvents: () => new Promise(() => {}),
    }, { pending: new PendingRequests(store) });
    void first.call("board.run", addNote(0, board, "once").params);
    assert(reached !== null);
    await reached;
    assertEquals(new PendingRequests(store).waiting.length, 1);
    // The reloaded page sends it again with its id; the core answers it once.
    const reloaded = new Bridge({
      notoriousRequest: (message) => bridge.receive(message),
      notoriousEvents: (cursor) => bridge.next(cursor),
    }, { pending: new PendingRequests(store) });
    await reloaded.resend();
    assertEquals(new PendingRequests(store).waiting, []);
    assertEquals(await blocksOf(core, board), ["once"]);
    reloaded.stop();
  });
});

Deno.test("retry: an id sent again with other content is refused and changes nothing", async () => {
  await withBoard(async (core, bridge, board) => {
    assertEquals((await bridge.receive(addNote(8, board, "first"))).ok, true);
    const reused = await bridge.receive(addNote(8, board, "second"));
    assertEquals(reused.ok, false);
    assert(JSON.stringify(reused).includes("already used"));
    assertEquals(await blocksOf(core, board), ["first"]);
  });
});

Deno.test("retry: a read is run again on a retry, never refused", async () => {
  await withBoard(async (_core, bridge) => {
    const state = { type: "request", id: 3, method: "app.state", params: {} };
    assertEquals((await bridge.receive(state)).ok, true);
    assertEquals((await bridge.receive(state)).ok, true);
    // A read and then a write under the same id: the read was never remembered.
    assertEquals((await bridge.receive({ ...state, method: "app.close.seen" })).ok, true);
  });
});

Deno.test("retry: hostile: ids shaped like prototype words are refused as unreadable", async () => {
  await withBoard(async (core, bridge, board) => {
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const reply = await bridge.receive({ ...addNote(0, board, "x"), id: word });
        assertEquals(reply.ok, false, word);
      }
    });
    assertEquals(await blocksOf(core, board), []);
  });
});

Deno.test("retry: ten thousand ids from one page keep only the last thousand", async () => {
  await withBoard(async (core, bridge, board) => {
    for (let id = 0; id < 10_000; id++) {
      await bridge.receive({ type: "request", id, method: "app.close.seen", params: {} });
    }
    // Id 0 is long forgotten, so it may be used again; id 9,999 is remembered, so it may not.
    assertEquals((await bridge.receive(addNote(0, board, "late"))).ok, true);
    assertEquals((await bridge.receive(addNote(9_999, board, "reused"))).ok, false);
    assertEquals(await blocksOf(core, board), ["late"]);
  });
});

/**
 * The command adding the note `id`.
 */
function noteCommand(id: string) {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: id };
  return { command: "board.block.add", input: { block } };
}

/**
 * Follows `topic` with `after`, and answers the events that sends.
 */
async function followAfter(
  bridge: PageBridge,
  topic: string,
  after: number | null,
): Promise<CoreEvent[]> {
  const cursor = (await bridge.next(-1)).cursor;
  assertEquals((await bridge.receive({ type: "subscribe", id: 1, topic, after })).ok, true);
  await settle();
  if ((await bridge.next(-1)).cursor === cursor) return [];
  return await eventsOn(bridge, topic, cursor);
}

/**
 * The ids of the blocks the patches among `events` carry, sorted, each once.
 */
function patchedIds(events: readonly CoreEvent[]): string[] {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.name !== "board.patch") continue;
    const blocks = ownField(event.data, "blocks");
    for (const block of Array.isArray(blocks) ? blocks : []) {
      const id = ownField(block, "id");
      if (typeof id === "string") ids.add(id);
    }
  }
  return [...ids].sort();
}

/**
 * The events the page is handed on `topic` after `cursor` once `ready` holds of them: a test waits
 * for what it needs to see, never for a guess at how long a busy machine takes (#2979).
 */
async function eventsWhen(
  bridge: PageBridge,
  topic: string,
  cursor: number,
  ready: (events: readonly CoreEvent[]) => boolean,
  what: string,
): Promise<CoreEvent[]> {
  return await eventually(async () => {
    const events = (await bridge.next(cursor)).events.filter((event) => event.topic === topic);
    return ready(events) ? events : null;
  }, what);
}

Deno.test("resume: following a topic again after the last event seen sends only what was missed", async () => {
  await withBoard(async (core, bridge, board) => {
    const topic = `board/${board}`;
    const start = (await bridge.next(-1)).cursor;
    await followAfter(bridge, topic, null);
    for (const id of ["a", "b", "c"]) await core.run(board, [noteCommand(id)], null);
    // The page has been handed all three notes: a wait for that, not for a fixed time.
    const seen = await eventsWhen(
      bridge,
      topic,
      start,
      (events) => patchedIds(events).includes("c"),
      "the page is handed the three notes",
    );
    const last = seen.at(-1)?.seq ?? 0;
    assert(last >= 4, "a snapshot and three patches");
    // The page saw up to event 2: it is sent what came after, as it was numbered. Patches that
    // wait together are one event, numbered as the last of them (ADR-0032), so the events resent
    // may be fewer than the page was handed one by one; what they carry and where they end is not.
    const resent = (await followAfter(bridge, topic, 2)).filter((event) => event.seq <= last);
    const missed = seen.filter((event) => event.seq > 2);
    const missedSeqs = missed.map((event) => event.seq);
    assertEquals(resent.at(-1)?.seq, last, "the resend ends at the last event sent");
    assert(resent.every((event) => missedSeqs.includes(event.seq)), "numbered as they were");
    assertEquals(resent.map((event) => event.seq), [...resent.map((event) => event.seq)].sort());
    assertEquals(patchedIds(resent), patchedIds(missed), "the resend carries every missed note");
    assert(resent.every((event) => event.name !== "board.snapshot"));
    // Up to date: nothing already sent is sent again.
    const latest = (await eventsOn(bridge, topic, start)).at(-1)?.seq ?? 0;
    const again = await followAfter(bridge, topic, latest);
    assert(again.every((event) => event.seq > latest));
  });
});

Deno.test("resume: patches the page was handed one by one are resent as one, numbered as the last, with every note", async () => {
  await withBoard(async (core, bridge, board) => {
    const topic = `board/${board}`;
    const start = (await bridge.next(-1)).cursor;
    await followAfter(bridge, topic, null);
    // Each note is handed to the page before the next is made, so the page holds them apart:
    // no wait for a time, the read itself is the wait, and the test is the same on a busy machine.
    const handed: CoreEvent[] = [];
    for (const id of ["a", "b", "c"]) {
      await core.run(board, [noteCommand(id)], null);
      const events = await eventsWhen(
        bridge,
        topic,
        start,
        (all) => patchedIds(all).includes(id),
        `the page is handed note ${id}`,
      );
      handed.splice(0, handed.length, ...events);
    }
    const patches = handed.filter((event) => event.name === "board.patch");
    assert(patches.length >= 2, "the page holds the patches apart");
    const last = handed.at(-1)?.seq ?? 0;
    const first = patches[0]?.seq ?? 0;
    const lastPatch = patches.at(-1)?.seq ?? 0;
    // Resumed after the first patch, the rest wait together in the page's queue and merge: one
    // patch, numbered as the last, carrying every note the page missed and none it had.
    const resent = (await followAfter(bridge, topic, first)).filter((event) => event.seq <= last);
    const resentPatches = resent.filter((event) => event.name === "board.patch");
    assertEquals(resentPatches.map((event) => event.seq), [lastPatch]);
    assertEquals(patchedIds(resent), patchedIds(handed.filter((event) => event.seq > first)));
  });
});

Deno.test("resume: a sequence number from the future gets a fresh snapshot", async () => {
  await withBoard(async (_core, bridge, board) => {
    const topic = `board/${board}`;
    await followAfter(bridge, topic, null);
    for (const after of [Number.MAX_SAFE_INTEGER, 1_000_000]) {
      const sent = await followAfter(bridge, topic, after);
      assert(sent.some((event) => event.name === "board.snapshot"), String(after));
    }
    assertEquals(RESUMABLE_EVENTS, 1_000);
  });
});

Deno.test("resume: a page that missed more than its topic keeps gets a fresh snapshot", async () => {
  await withBoard(async (core, bridge, board) => {
    const topic = `board/${board}`;
    await followAfter(bridge, topic, null);
    // Each note in its own frame, so each is its own event.
    for (const id of ["a", "b", "c", "d"]) {
      await core.run(board, [noteCommand(id)], null);
      await settle();
    }
    const before = (await eventsOn(bridge, topic, 0)).at(-1)?.seq ?? 0;
    assert(before > 3);
    const sent = await followAfter(bridge, topic, 1);
    assert(sent.some((event) => event.name === "board.snapshot"));
    assert(sent.every((event) => event.seq > before), "a snapshot, nothing sent again");
  }, 2);
});
