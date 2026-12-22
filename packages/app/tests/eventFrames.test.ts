/**
 * @module
 * Tests for the page's frame scheduler (../src/eventFrames.ts, #270): patches merged into one with
 * each block's latest state, events handed on once a frame, a snapshot at once over what was
 * queued, a hidden page handed on by a timer, and a flood of events in one frame.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BoardPatchView, CommentThread } from "@notorious/protocol";
import type { PageEvent } from "../src/bridge.ts";
import {
  EventFrames,
  type FrameClock,
  HIDDEN_FLUSH_MS,
  mergePatches,
  MOST_QUEUED,
  pageFrames,
  sceneFrames,
} from "../src/eventFrames.ts";

/**
 * A block as a patch carries it, at a place.
 */
function block(id: string, x = 0): BoardPatchView["blocks"][number] {
  return {
    id,
    kind: "note",
    x,
    y: 0,
    w: 300,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

/**
 * A patch numbered `seq` with blocks and ids taken away.
 */
function patch(
  seq: number,
  blocks: BoardPatchView["blocks"] = [],
  removed: string[] = [],
): BoardPatchView {
  return { board: "b", seq, blocks, removed, connectors: [], disconnected: [] };
}

Deno.test("merged patches: each block as the last patch had it, the last number kept", () => {
  const merged = mergePatches([
    patch(1, [block("a", 1), block("b", 1)]),
    patch(2, [block("a", 2)]),
    patch(3, [block("a", 3), block("c", 3)]),
  ]);
  assertEquals(merged?.seq, 3);
  assertEquals(merged?.blocks.map((one) => [one.id, one.x]), [["a", 3], ["b", 1], ["c", 3]]);
  assertEquals(mergePatches([]), null);
  const one = patch(9, [block("z")]);
  assertEquals(mergePatches([one]), one, "a single patch is passed on as it is");
});

Deno.test("merged patches: a block taken away stays away until a later patch brings it back", () => {
  const away = mergePatches([
    patch(1, [block("a")]),
    { ...patch(2, [], ["a"]), removedBy: [{ block: "a", name: "Probe", yours: false }] },
  ]);
  // Taken away: gone, with who took it.
  assertEquals(away?.blocks, []);
  assertEquals(away?.removed, ["a"]);
  assertEquals(away?.removedBy, [{ block: "a", name: "Probe", yours: false }]);
  const back = mergePatches([patch(1, [], ["a"]), patch(2, [block("a", 7)])]);
  assertEquals(back?.removed, []);
  assertEquals(back?.blocks.map((one) => one.x), [7]);
  assertEquals(back?.removedBy, undefined);
  const line: BoardPatchView["connectors"][number] = {
    id: "c",
    from: "a",
    to: "b",
    label: "",
    z: "",
    fromAnchor: "auto",
    toAnchor: "auto",
  };
  const connectors = mergePatches([
    { ...patch(1), connectors: [line] },
    { ...patch(2), disconnected: ["c"] },
  ]);
  assertEquals(connectors?.connectors, []);
  assertEquals(connectors?.disconnected, ["c"]);
});

Deno.test("merged patches: the start view is the last one set, and absent when none was", () => {
  const view = { x: 0, y: 0, w: 10, h: 10 };
  assertEquals(mergePatches([patch(1), patch(2)])?.startView, undefined);
  const set = mergePatches([{ ...patch(1), startView: view }, patch(2)]);
  assertEquals(set?.startView, view);
  const cleared = mergePatches([{ ...patch(1), startView: view }, {
    ...patch(2),
    startView: null,
  }]);
  assertEquals(cleared?.startView, null);
});

Deno.test("merged patches: the board's layers are the last ones sent, absent when none were", () => {
  const bottom = { id: "default", name: "Default", z: "", hidden: false, locked: false };
  const top = { id: "top", name: "Top", z: "V", hidden: false, locked: false };
  const first = [bottom, top];
  const second = [top, { ...bottom, z: "W" }];
  assertEquals(mergePatches([patch(1), patch(2)])?.layers, undefined);
  assertEquals(mergePatches([{ ...patch(1), layers: first }, patch(2)])?.layers, first);
  assertEquals(
    mergePatches([{ ...patch(1), layers: first }, patch(2), { ...patch(3), layers: second }])
      ?.layers,
    second,
  );
});

/**
 * A thread by Ana at a board point with one message.
 */
function thread(id: string, text = "T"): CommentThread {
  const ana = { kind: "person", name: "Ana" } as const;
  return {
    id,
    anchor: { type: "board", x: 10, y: 10 },
    createdBy: ana,
    messages: [{ id: "m1", author: ana, text, createdAt: 1, mentions: [] }],
  };
}

Deno.test("merged patches: a thread one patch of a frame added is kept when the next sent none", () => {
  // Before #1444 the merge dropped every comment field, so a comment added in a busy frame was
  // drawn only after the board was read again.
  const merged = mergePatches([
    { ...patch(1, [block("a")]), comments: [thread("t1"), thread("t2")] },
    patch(2, [block("a", 5)]),
    {
      ...patch(3),
      comments: [thread("t1", "edited")],
      commentsRemoved: ["t2"],
      commentReads: [{ thread: "t1", message: "m1" }],
    },
  ]);
  assertEquals(merged?.comments?.map((one) => [one.id, one.messages[0]?.text]), [["t1", "edited"]]);
  assertEquals(merged?.commentsRemoved, ["t2"]);
  assertEquals(merged?.commentReads, [{ thread: "t1", message: "m1" }]);
  // Patches that carried no comment field leave all three out.
  const plain = mergePatches([patch(1, [block("a")]), patch(2, [block("b")])]) ?? {};
  for (const field of ["comments", "commentsRemoved", "commentReads"]) {
    assert(!Object.hasOwn(plain, field), field);
  }
});

Deno.test("merged patches: blocks named like prototype fields merge as any other", () => {
  const merged = mergePatches([
    patch(1, PROTOTYPE_WORDS.map((word) => block(word, 1))),
    patch(2, [], PROTOTYPE_WORDS.slice(0, 2)),
  ]);
  assertEquals(merged?.blocks.length, PROTOTYPE_WORDS.length - 2);
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "x"), false);
});

/**
 * A clock whose frames run when the test says.
 */
function testClock(): FrameClock & { run(): void; asked: number } {
  let waiting: (() => void)[] = [];
  const clock = {
    asked: 0,
    request(flush: () => void) {
      clock.asked++;
      waiting.push(flush);
      return () => waiting = waiting.filter((one) => one !== flush);
    },
    run() {
      const due = waiting;
      waiting = [];
      for (const flush of due) flush();
    },
  };
  return clock;
}

/**
 * An event on the board's topic.
 */
function event(name: string, data: unknown = {}): PageEvent {
  return { topic: "board/b", name, data };
}

Deno.test("event frames: events wait for the frame and go on together, in order", () => {
  const clock = testClock();
  const handed: string[][] = [];
  const frames = new EventFrames((events) => handed.push(events.map((one) => one.name)), clock);
  frames.push(event("board.patch"));
  frames.push(event("board.locks"));
  frames.push(event("board.patch"));
  assertEquals(handed, []);
  assertEquals(clock.asked, 1, "one frame asked for, however many events");
  clock.run();
  assertEquals(handed, [["board.patch", "board.locks", "board.patch"]]);
  clock.run();
  assertEquals(handed.length, 1, "a frame with nothing queued hands on nothing");
});

Deno.test("event frames: a snapshot goes on at once, and what was queued before it is dropped", () => {
  const clock = testClock();
  const handed: string[][] = [];
  const frames = new EventFrames((events) => handed.push(events.map((one) => one.name)), clock);
  frames.push(event("board.patch"));
  frames.push(event("board.snapshot"));
  assertEquals(handed, [["board.snapshot"]]);
  clock.run();
  assertEquals(handed, [["board.snapshot"]], "the patch before the snapshot is gone");
  frames.push(event("board.reloaded"));
  assertEquals(handed.at(-1), ["board.reloaded"]);
});

Deno.test("event frames: 10,000 events in one frame go on without waiting, and no more queue", () => {
  const clock = testClock();
  let handed = 0;
  let calls = 0;
  const frames = new EventFrames((events) => {
    calls++;
    handed += events.length;
  }, clock);
  for (let index = 0; index < MOST_QUEUED + 5; index++) frames.push(event("board.patch"));
  assertEquals(calls, 1);
  assertEquals(handed, MOST_QUEUED);
  assertEquals(frames.waiting, 5);
  clock.run();
  assertEquals(handed, MOST_QUEUED + 5);
});

Deno.test("event frames: a closed queue drops what waits and hands on nothing more", () => {
  const clock = testClock();
  let handed = 0;
  const frames = new EventFrames((events) => handed += events.length, clock);
  frames.push(event("board.patch"));
  frames.close();
  clock.run();
  frames.push(event("board.patch"));
  frames.push(event("board.snapshot"));
  clock.run();
  assertEquals(handed, 0);
});

Deno.test("page frames: an animation frame while shown, a timer while hidden, the task's end with neither", async () => {
  // Shown: an animation frame runs it.
  let frames = 0;
  const shown = {
    document: { visibilityState: "visible" },
    requestAnimationFrame: (callback: () => void) => {
      frames++;
      callback();
      return 1;
    },
    cancelAnimationFrame: () => {},
  };
  let ran = 0;
  pageFrames(shown).request(() => ran++);
  assertEquals([frames, ran], [1, 1]);
  const hidden = { ...shown, document: { visibilityState: "hidden" } };
  const started = performance.now();
  await new Promise<void>((resolve) => pageFrames(hidden).request(resolve));
  assert(performance.now() - started >= HIDDEN_FLUSH_MS - 5, "a hidden page waits for a timer");
  assertEquals(frames, 1, "and draws no frame");
  // No frames at all (a test): the end of the task.
  const bare = {};
  let done = false;
  pageFrames(bare).request(() => done = true);
  await Promise.resolve();
  assert(done, "with no frames at all, at the end of the task");
  const cancel = pageFrames(bare).request(() => done = false);
  cancel();
  await Promise.resolve();
  assert(done, "a canceled frame never runs");
});

Deno.test("scene frames: events go on at the start of the scene's frame, the page's clock before it is up", () => {
  const asked: (() => void)[] = [];
  const scene = {
    beforeFrame(work: () => void) {
      asked.push(work);
      return () => asked.splice(asked.indexOf(work), 1);
    },
  };
  let up = false;
  const page = testClock();
  const clock = sceneFrames(() => up ? scene : null, page, {
    document: { visibilityState: "visible" },
  });
  let ran = 0;
  clock.request(() => ran++);
  assertEquals([page.asked, asked.length], [1, 0], "no scene yet: the page's clock");
  up = true;
  const cancel = clock.request(() => ran++);
  assertEquals(asked.length, 1, "the scene's frame");
  cancel();
  assertEquals(asked.length, 0, "and called off");
  const hidden = sceneFrames(() => scene, page, { document: { visibilityState: "hidden" } });
  hidden.request(() => ran++);
  assertEquals([page.asked, asked.length], [2, 0], "a hidden page: the page's clock again");
});

Deno.test("merged patches: the blocks someone else changed in the frame are kept once, while still there (ADR-0166)", () => {
  const merged = mergePatches([
    { ...patch(1, [block("a"), block("b")]), changedByOthers: ["a", "b"] },
    { ...patch(2, [block("a")]), changedByOthers: ["a"] },
    // The person's own change after someone else's keeps the mark: they did not see the first.
    patch(3, [block("b")]),
    { ...patch(4, [], ["c"]), changedByOthers: [] },
  ]);
  assertEquals(merged?.changedByOthers, ["a", "b"]);
  // A block someone else changed and that went in the same frame is not named.
  const gone = mergePatches([
    { ...patch(1, [block("a")]), changedByOthers: ["a"] },
    patch(2, [], ["a"]),
  ]);
  assertEquals(gone?.changedByOthers, undefined);
  // None named: the field is left out, as the core leaves it out.
  assertEquals(mergePatches([patch(1, [block("a")]), patch(2)])?.changedByOthers, undefined);
});

Deno.test("merged patches: prototype words as changed ids are only ids", () => {
  const blocks = PROTOTYPE_WORDS.map((word) => block(word));
  const merged = mergePatches([
    { ...patch(1, blocks), changedByOthers: [...PROTOTYPE_WORDS] },
    patch(2),
  ]);
  assertEquals(merged?.changedByOthers, [...new Set(PROTOTYPE_WORDS)]);
});

Deno.test("merged patches: the blocks an agent changed in the frame are kept once, while still there (#1715)", () => {
  const merged = mergePatches([
    { ...patch(1, [block("a"), block("b")]), changedByAgents: ["a", "b"] },
    { ...patch(2, [block("a")]), changedByAgents: ["a"] },
    { ...patch(3, [], ["b"]), changedByAgents: [] },
  ]);
  assertEquals(merged?.changedByAgents, ["a"]);
  assertEquals(mergePatches([patch(1, [block("a")]), patch(2)])?.changedByAgents, undefined);
  // An agent's mark is not someone else's: the two fields stay apart.
  assertEquals(merged?.changedByOthers, undefined);
  const hostile = mergePatches([
    {
      ...patch(1, PROTOTYPE_WORDS.map((word) => block(word))),
      changedByAgents: [...PROTOTYPE_WORDS],
    },
    patch(2),
  ]);
  assertEquals(hostile?.changedByAgents, [...new Set(PROTOTYPE_WORDS)]);
});
