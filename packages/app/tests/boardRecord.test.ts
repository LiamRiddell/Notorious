/**
 * The board's record through the Core API (#453): the activity feed reads, follows and decides
 * threads, and the history reader opens a replay, reads its timeline and seeks. Each is stopped
 * cleanly: a late answer is dropped, a replay is closed, and nothing throws after a board
 * unloads.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Bridge, BridgeError } from "../src/bridge.ts";
import { ActivityFeed, HistoryReader, reasonOf, REFRESH_AFTER_MS } from "../src/boardRecord.ts";
import { type FakeCore, fakeCore, settle } from "./fakeCore.ts";
import { changedBlocks } from "./changedBlocks.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";
const VAULT = "01JB8Q0000000000000000VAULT";

function entry(id: number, over: Record<string, unknown> = {}) {
  return {
    id,
    board: BOARD,
    seq: id,
    at: 1_000 + id,
    author: { kind: "agent", name: "Research agent" },
    thread: "t1",
    note: null,
    blocks: ["n1"],
    blockCount: 1,
    counts: changedBlocks(1),
    ...over,
  };
}

interface Script {
  listed: () => unknown;
  calls: { method: string; params: unknown }[];
}

function script(
  over: Partial<Record<string, (params: unknown) => unknown>> = {},
) {
  const calls: Script["calls"] = [];
  let state = "open";
  const answer = (method: string, params: unknown): Promise<unknown> => {
    calls.push({ method, params });
    const custom = over[method];
    if (custom !== undefined) return Promise.resolve(custom(params));
    switch (method) {
      case "activity.list":
        return Promise.resolve({
          entries: [entry(2), entry(1)],
          threads: ["t1"],
          states: [{
            thread: "t1",
            state,
            stateAt: state === "open" ? null : 5,
          }],
        });
      case "command.run": {
        // The accept command moves the thread to accepted; any other is refused.
        const command = typeof params === "object" && params !== null
          ? Reflect.get(params, "command")
          : undefined;
        if (command === "vault.thread.accept") {
          state = "accepted";
          return Promise.resolve({
            thread: "t1",
            state: "accepted",
            stateAt: 5,
          });
        }
        return Promise.reject(new Error("unknown"));
      }
      case "replay.open":
        return Promise.resolve({ session: "s1", board: BOARD, changes: 3 });
      case "replay.timeline":
        return Promise.resolve({
          session: "s1",
          total: 3,
          entries: [0, 1, 2].map((index) => ({
            index,
            time: 1_000 + index,
            author: null,
            note: null,
            thread: null,
            blocks: 1,
            counts: changedBlocks(1),
          })),
        });
      default:
        return Promise.resolve(null);
    }
  };
  return { answer, calls };
}

function snapshotFor(topic: string) {
  if (topic.startsWith("replay/")) {
    return Promise.resolve({
      name: "replay.snapshot",
      data: { session: "s1", board: BOARD, changes: 3 },
    });
  }
  return Promise.resolve({
    name: "activity.snapshot",
    data: { vault: VAULT, entries: [] },
  });
}

function frame(index: number, over: Record<string, unknown> = {}) {
  return {
    session: "s1",
    seq: 1,
    index,
    time: 1_000 + index,
    clamped: false,
    full: true,
    blocks: [],
    removed: [],
    connectors: [],
    disconnected: [],
    ...over,
  };
}

function rig(
  over: Partial<Record<string, (params: unknown) => unknown>> = {},
) {
  const { answer, calls } = script(over);
  const core: FakeCore = fakeCore({ answer, snapshot: snapshotFor });
  const bridge = new Bridge(core.bindings);
  return { core, bridge, calls };
}

Deno.test("activity feed: reads the board's log and thread standings through activity.list", async () => {
  // Start the feed, let its first read land, and check the request and the state it made.
  const { bridge, calls } = rig();
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  assertEquals(feed.state.standing, "loading");
  feed.start();
  await settle(20);
  assertEquals(feed.state.standing, "ready");
  assertEquals(feed.state.entries.map((one) => one.id), [2, 1]);
  assertEquals(feed.state.threads, [{
    thread: "t1",
    state: "open",
    stateAt: null,
  }]);
  assertEquals(calls[0], {
    method: "activity.list",
    params: {
      vault: VAULT,
      board: BOARD,
      thread: null,
      writer: null,
      name: null,
      before: null,
      limit: 500,
    },
  });
  feed.stop();
  bridge.stop();
});

Deno.test("activity feed: an empty board is ready with nothing in it", async () => {
  const { bridge } = rig({
    "activity.list": () => ({ entries: [], threads: [], states: [] }),
  });
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  feed.start();
  await settle(20);
  assertEquals(feed.state, {
    standing: "ready",
    entries: [],
    threads: [],
    problem: null,
    earlier: "none",
  });
  feed.stop();
  bridge.stop();
});

Deno.test("activity feed: a change on this board reads the log again once for a burst", async () => {
  const { core, bridge, calls } = rig();
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  feed.start();
  await settle(20);
  const before = calls.filter((call) => call.method === "activity.list").length;
  for (let at = 0; at < 5; at++) {
    core.push(`activity/${VAULT}`, "activity.added", {
      entries: [entry(9 + at)],
    });
  }
  // A change on another board does nothing.
  core.push(`activity/${VAULT}`, "activity.added", {
    entries: [entry(30, { board: OTHER })],
  });
  await settle(REFRESH_AFTER_MS + 80);
  assertEquals(
    calls.filter((call) => call.method === "activity.list").length,
    before + 1,
  );
  feed.stop();
  bridge.stop();
});

Deno.test("activity feed: an unreadable event is ignored and a refused read keeps the log", async () => {
  let fail = false;
  const { core, bridge } = rig({
    "activity.list": () => {
      if (fail) throw new BridgeError("the vault is closed");
      return { entries: [entry(1)], threads: [], states: [] };
    },
  });
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  feed.start();
  await settle(20);
  core.push(`activity/${VAULT}`, "activity.added", { entries: "nonsense" });
  core.push(`activity/${VAULT}`, "activity.other", {});
  fail = true;
  await feed.refresh();
  assertEquals(feed.state.standing, "failed");
  assertEquals(feed.state.problem, "the vault is closed");
  assertEquals(feed.state.entries.length, 1, "what was read stays on screen");
  feed.stop();
  bridge.stop();
});

Deno.test("activity feed: accepting a thread asks the core, then shows where its work stands", async () => {
  const { bridge, calls } = rig();
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  feed.start();
  await settle(20);
  assertEquals(await feed.decide("t1", "accept"), null);
  assertEquals(feed.state.threads[0]?.state, "accepted");
  const run = calls.find((call) => call.method === "command.run");
  assertEquals(run?.params, {
    command: "vault.thread.accept",
    input: { thread: "t1" },
  });
  feed.stop();
  bridge.stop();
});

Deno.test("activity feed: a thread decided on another device is refused in the core's words and re-read", async () => {
  // The log first reads the thread open; the other device then decides it.
  let decided = false;
  const { bridge } = rig({
    "command.run": () => {
      throw new BridgeError("That thread was already discarded");
    },
    "activity.list": () => ({
      entries: [entry(1)],
      threads: ["t1"],
      states: [{
        thread: "t1",
        state: decided ? "discarded" : "open",
        stateAt: decided ? 9 : null,
      }],
    }),
  });
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  feed.start();
  await settle(20);
  assertEquals(feed.state.threads[0]?.state, "open");
  decided = true;
  assertEquals(
    await feed.decide("t1", "accept"),
    "That thread was already discarded",
  );
  assertEquals(feed.state.threads[0]?.state, "discarded");
  feed.stop();
  bridge.stop();
});

Deno.test("activity feed: discard reads its answer through the discard schema", async () => {
  const { bridge, calls } = rig({
    "command.run": () => ({ thread: "t1", boards: [], restored: 0, kept: 0 }),
  });
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  assertEquals(await feed.decide("t1", "discard"), null);
  assert(
    calls.some((call) => JSON.stringify(call.params).includes("vault.thread.discard")),
  );
  // An answer that does not fit is a refusal, not a throw.
  const { bridge: odd } = rig({
    "command.run": () => ({ nonsense: true }),
  });
  const other = new ActivityFeed(odd, VAULT, BOARD);
  const reason = await other.decide("t1", "discard");
  assert(reason !== null && reason.includes("unreadable"));
  bridge.stop();
  odd.stop();
});

Deno.test("activity feed: a discard that left changes in place says how many stayed", async () => {
  for (const [kept, words] of [[1, "1 change stayed"], [3, "3 changes stayed"]] as const) {
    const { bridge } = rig({
      "command.run": () => ({ thread: "t1", boards: [], restored: 2, kept }),
    });
    const feed = new ActivityFeed(bridge, VAULT, BOARD);
    const said = await feed.decide("t1", "discard");
    assert(said !== null && said.startsWith(words), String(said));
    bridge.stop();
  }
});

Deno.test("activity feed: a discard a board refused says so instead of standing silent", async () => {
  const board = { board: "01JB8Q00000000000000000DEV", changes: 2, restored: 0, kept: 0 };
  for (const [count, words] of [[1, "1 board could not"], [2, "2 boards could not"]] as const) {
    const refused = Array.from({ length: count }, () => ({ ...board, refused: "locked" }));
    const { bridge } = rig({
      "command.run": () => ({
        thread: "t1",
        boards: [...refused, { ...board, refused: null }],
        restored: 0,
        kept: 0,
      }),
    });
    const said = await new ActivityFeed(bridge, VAULT, BOARD).decide("t1", "discard");
    assert(said !== null && said.startsWith(words), String(said));
    bridge.stop();
  }
});

Deno.test("activity feed: a panel closed mid read drops the late answer and does not throw", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => release = resolve);
  const { bridge } = rig();
  const slow = new Bridge(
    fakeCore({
      answer: async () => {
        await gate;
        return { entries: [entry(1)], threads: [], states: [] };
      },
      snapshot: snapshotFor,
    }).bindings,
  );
  const feed = new ActivityFeed(slow, VAULT, BOARD);
  let heard = 0;
  feed.listen(() => heard++);
  feed.start();
  feed.stop();
  release();
  await settle(20);
  assertEquals(heard, 0);
  assertEquals(feed.state.standing, "loading");
  bridge.stop();
  slow.stop();
});

Deno.test("activity feed: starting twice reads once, and a hostile thread id is only data", async () => {
  await expectPrototypeUntouched(async () => {
    const { bridge, calls } = rig({
      "activity.list": () => ({
        entries: PROTOTYPE_WORDS.map((word, at) =>
          entry(at, { thread: word.replace(/[^A-Za-z0-9_-]/g, "_") || "x" })
        ),
        threads: [],
        states: [],
      }),
    });
    const feed = new ActivityFeed(bridge, VAULT, BOARD);
    feed.start();
    feed.start();
    await settle(20);
    assertEquals(
      calls.filter((call) => call.method === "activity.list").length,
      1,
    );
    assertEquals(feed.state.entries.length, PROTOTYPE_WORDS.length);
    feed.stop();
    bridge.stop();
  });
});

Deno.test("reason: the core's words, or a plain line, never an error object", () => {
  assertEquals(reasonOf(new BridgeError("closed")), "closed");
  assertEquals(
    reasonOf(new BridgeError("")),
    "The core could not answer. Try again.",
  );
  assertEquals(
    reasonOf({ toString: () => "[object Object]" }),
    "The core could not answer. Try again.",
  );
  assertEquals(
    reasonOf(new TypeError("x is not a function")),
    "The core could not answer. Try again.",
  );
});

Deno.test("history reader: opens a replay and reads the newest changes", async () => {
  const { bridge, calls } = rig();
  const reader = new HistoryReader(bridge, BOARD, () => {});
  await reader.start();
  assertEquals(reader.state.standing, "ready");
  assertEquals(reader.state.total, 3);
  assertEquals(reader.state.changes.map((one) => one.index), [0, 1, 2]);
  assertEquals(reader.state.earlier, 0);
  assertEquals(calls.map((call) => call.method), [
    "replay.open",
    "replay.timeline",
  ]);
  reader.stop();
  await settle(10);
  assert(calls.some((call) => call.method === "replay.close"));
  bridge.stop();
});

Deno.test("history reader: a long history asks for its newest 500 changes and counts the rest", async () => {
  const { bridge, calls } = rig({
    "replay.open": () => ({ session: "s1", board: BOARD, changes: 1_200 }),
    "replay.timeline": () => ({ session: "s1", total: 1_200, entries: [] }),
  });
  const reader = new HistoryReader(bridge, BOARD, () => {});
  await reader.start();
  assertEquals(reader.state.earlier, 700);
  assertEquals(calls[1]?.params, {
    session: "s1",
    from: 700,
    limit: 500,
    author: null,
  });
  reader.stop();
  bridge.stop();
});

Deno.test("history reader: an empty board has no timeline to read", async () => {
  const { bridge, calls } = rig({
    "replay.open": () => ({ session: "s1", board: BOARD, changes: 0 }),
  });
  const reader = new HistoryReader(bridge, BOARD, () => {});
  await reader.start();
  assertEquals(reader.state.changes, []);
  assertEquals(calls.some((call) => call.method === "replay.timeline"), false);
  reader.stop();
  bridge.stop();
});

Deno.test("history reader: a seek asks for the whole board and the frame arrives on the topic", async () => {
  const { core, bridge, calls } = rig();
  const frames: number[] = [];
  const reader = new HistoryReader(
    bridge,
    BOARD,
    (one) => frames.push(one.index),
  );
  await reader.start();
  await reader.seek(1);
  const seek = calls.find((call) => call.method === "replay.seek");
  assertEquals(seek?.params, { session: "s1", at: { index: 1 }, full: true });
  core.push("replay/s1", "replay.frame", frame(1));
  await settle(10);
  assertEquals(frames, [1]);
  reader.stop();
  bridge.stop();
});

Deno.test("history reader: a late frame of an earlier seek is dropped, a clamped one is passed on", async () => {
  const { core, bridge } = rig();
  const seen: { index: number; clamped: boolean }[] = [];
  const reader = new HistoryReader(
    bridge,
    BOARD,
    (one) => seen.push({ index: one.index, clamped: one.clamped }),
  );
  await reader.start();
  await reader.seek(0);
  await reader.seek(2);
  core.push("replay/s1", "replay.frame", frame(0));
  core.push("replay/s1", "replay.frame", frame(2));
  await settle(10);
  await reader.seek(99);
  core.push("replay/s1", "replay.frame", frame(2, { clamped: true }));
  await settle(10);
  assertEquals(seen, [{ index: 2, clamped: false }, {
    index: 2,
    clamped: true,
  }]);
  reader.stop();
  bridge.stop();
});

Deno.test("history reader: nonsense on the replay topic draws nothing", async () => {
  const { core, bridge } = rig();
  let drawn = 0;
  const reader = new HistoryReader(bridge, BOARD, () => drawn++);
  await reader.start();
  await reader.seek(1);
  core.push("replay/s1", "replay.frame", { index: "one" });
  core.push("replay/s1", "replay.other", frame(1));
  await settle(10);
  assertEquals(drawn, 0);
  reader.stop();
  bridge.stop();
});

Deno.test("history reader: a replay the core closed is opened again and the viewed point is sought again", async () => {
  const { core, bridge, calls } = rig();
  const reader = new HistoryReader(bridge, BOARD, () => {});
  await reader.start();
  await reader.seek(1);
  core.push("replay/s1", "replay.closed", { session: "s1", reason: "idle" });
  await settle(40);
  assertEquals(calls.filter((call) => call.method === "replay.open").length, 2);
  assertEquals(calls.filter((call) => call.method === "replay.seek").length, 2);
  reader.stop();
  bridge.stop();
});

Deno.test("history reader: stopped while the replay is opening, it closes the session and never reports", async () => {
  // The replay open is held back until the reader has been stopped.
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => release = resolve);
  const calls: string[] = [];
  const bridge = new Bridge(
    fakeCore({
      answer: async (method) => {
        calls.push(method);
        if (method === "replay.open") {
          await gate;
          return { session: "s1", board: BOARD, changes: 3 };
        }
        return null;
      },
      snapshot: snapshotFor,
    }).bindings,
  );
  const reader = new HistoryReader(bridge, BOARD, () => {});
  let heard = 0;
  reader.listen(() => heard++);
  const started = reader.start();
  reader.stop();
  release();
  await started;
  await settle(20);
  assertEquals(heard, 0);
  assert(calls.includes("replay.close"));
  assert(!calls.includes("replay.timeline"));
  bridge.stop();
});

Deno.test("history reader: a refused open is said in the core's words, and stopping twice is harmless", async () => {
  const { bridge } = rig({
    "replay.open": () => {
      throw new BridgeError("This board has no history yet");
    },
  });
  const reader = new HistoryReader(bridge, BOARD, () => {});
  await reader.start();
  assertEquals(reader.state.standing, "failed");
  assertEquals(reader.state.problem, "This board has no history yet");
  reader.stop();
  reader.stop();
  await reader.seek(1);
  bridge.stop();
});
