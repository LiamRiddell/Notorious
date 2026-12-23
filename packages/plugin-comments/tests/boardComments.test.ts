/**
 * @module
 * The comments of the board on screen (#208, ADR-0192): threads loaded and patched, a comment
 * started at a click and posted under its own id, drafts kept on this device and read back, a
 * refusal leaving the text, pins placed from the camera and skipped out of view, and the people a
 * message may mention; the drafts the core kept arriving after the board opens. Hostile:
 * thousands of threads, a patch for a thread already gone, a store that throws, ids that name
 * prototype properties.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import type { CommentThread } from "@notorious/protocol";
import type { DeviceStorage } from "@notorious/app/plugin";
import { BoardComments, type CommentHost, type PinElement } from "../src/boardComments.ts";
import { draftsKey } from "../src/commentModel.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;

/**
 * A thread by Ana at a board point with one message.
 */
function thread(id: string, at: number, x = 10, y = 10): CommentThread {
  return {
    id,
    anchor: { type: "board", x, y },
    createdBy: ANA,
    messages: [{ id: "m1", author: ANA, text: `T ${id}`, createdAt: at, mentions: [] }],
  };
}

/**
 * A host over a camera at the origin and zoom 1, recording every command it is asked to run.
 */
function host(refuse = false) {
  // The host records commands and glides, and refuses every command when asked.
  const runs: { command: string; input: Readonly<Record<string, unknown>> }[] = [];
  const glides: { x: number; y: number }[] = [];
  let next = 0;
  const made: CommentHost = {
    view: () => ({
      camera: { x: 0, y: 0, zoom: 1 },
      viewport: { width: 800, height: 600 },
      blockAt: () => undefined,
      blockName: () => undefined,
      lookup: {
        block: () => undefined,
        connectorEnds: () => undefined,
        connectorPoint: () => undefined,
      },
    }),
    run: (command, input) => {
      runs.push({ command, input });
      return Promise.resolve(!refuse);
    },
    follow: (href) => void runs.push({ command: "app.link.follow", input: { href } }),
    me: () => ANA,
    peers: () => [BEN],
    newId: () => `d${next++}`,
    glideTo: (point) => void glides.push(point),
    copyLink: (thread) => void runs.push({ command: "app.comment.copy_link", input: { thread } }),
  };
  return { made, runs, glides };
}

/**
 * A page storage held in a map.
 */
function memory(): DeviceStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

/**
 * A pin element that records what it is given.
 */
function element() {
  const style = new Map<string, string>();
  // A pin is drawn hidden, as the layer renders it, and shown once the frame places it in view.
  const attributes = new Set<string>(["hidden"]);
  const pin: PinElement = {
    style: { setProperty: (name, value) => void style.set(name, value) },
    setAttribute: (name) => void attributes.add(name),
    removeAttribute: (name) => void attributes.delete(name),
  };
  return { pin, style, attributes };
}

Deno.test("board comments: threads load, and a patch changes and removes by id", () => {
  const comments = new BoardComments("b1", host().made, null);
  comments.load([thread("a", 1), thread("b", 2)]);
  assertEquals(comments.state().threads.map((one) => one.id), ["a", "b"]);
  comments.patch([thread("c", 0), { ...thread("b", 2), createdBy: BEN }], ["a", "never"]);
  assertEquals(comments.state().threads.map((one) => one.id), ["c", "b"]);
  assertEquals(comments.state().threads[1]?.createdBy, BEN);
  const before = comments.state();
  comments.patch(undefined, undefined);
  assert(comments.state() === before, "a patch with nothing in it changes nothing");
});

Deno.test("board comments: a click starts a draft that posts under its own id", async () => {
  const { made, runs } = host();
  const comments = new BoardComments("b1", made, null);
  comments.compose({ x: 40, y: 50 }, {});
  const draft = comments.state().drafts[0];
  assertEquals(draft?.anchor, { type: "board", x: 40, y: 50 });
  assertEquals(comments.state().open, draft?.id);
  assertEquals(await comments.post(draft?.id ?? "", "Hello", []), true);
  assertEquals(runs[0]?.command, "board.comment.add");
  assertEquals(runs[0]?.input["id"], draft?.id);
  assertEquals(comments.state().drafts, []);
});

Deno.test("board comments: a refused post keeps the draft and its text", async () => {
  const { made } = host(true);
  const comments = new BoardComments("b1", made, null);
  comments.compose({ x: 1, y: 2 }, {});
  const id = comments.state().drafts[0]?.id ?? "";
  comments.typeDraft(id, "Keep me");
  assertEquals(await comments.post(id, "Keep me", []), false);
  assertEquals(comments.state().drafts[0]?.text, "Keep me");
  assertEquals(await comments.post("nothing", "x", []), false);
});

Deno.test("board comments: closing an empty draft drops it, and one with text is kept on the device", () => {
  const storage = memory();
  const comments = new BoardComments("b1", host().made, storage);
  comments.compose({ x: 1, y: 2 }, {});
  comments.show(null);
  assertEquals(comments.state().drafts, []);
  comments.compose({ x: 3, y: 4 }, {});
  const id = comments.state().drafts[0]?.id ?? "";
  comments.typeDraft(id, "Half written");
  comments.show(null);
  assertEquals(comments.state().drafts.length, 1);
  comments.typeReply("t1", "A reply");
  // A new instance on the same device reads them back; another board does not.
  const again = new BoardComments("b1", host().made, storage);
  assertEquals(again.state().drafts[0]?.text, "Half written");
  assertEquals(again.state().replies.get("t1"), "A reply");
  assertEquals(new BoardComments("b2", host().made, storage).state().drafts, []);
});

Deno.test("board comments: a reply posts, and its draft goes only when the board took it", async () => {
  const { made, runs } = host();
  const comments = new BoardComments("b1", made, null);
  comments.typeReply("t1", "Draft");
  assertEquals(await comments.reply("t1", "Draft", [BEN]), true);
  assertEquals(runs[0], {
    command: "board.comment.reply",
    input: { thread: "t1", text: "Draft", mentions: [BEN] },
  });
  assertEquals(comments.state().replies.has("t1"), false);
  const refused = host(true);
  const other = new BoardComments("b1", refused.made, null);
  other.typeReply("t1", "Keep");
  assertEquals(await other.reply("t1", "Keep", []), false);
  assertEquals(other.state().replies.get("t1"), "Keep");
});

Deno.test("board comments: edit, remove and move run the board's commands", async () => {
  const { made, runs } = host();
  const comments = new BoardComments("b1", made, null);
  await comments.edit("t1", "m2", "New", []);
  await comments.remove("t1");
  await comments.remove("t1", "m2");
  await comments.move("t1", { x: 5, y: 6 });
  assertEquals(runs.map((one) => one.command), [
    "board.comment.edit",
    "board.comment.remove",
    "board.comment.remove",
    "board.comment.move",
  ]);
  assertEquals(runs[1]?.input, { thread: "t1" });
  assertEquals(runs[3]?.input["anchor"], { type: "board", x: 5, y: 6 });
});

Deno.test("board comments: pins are placed from the camera and skipped out of view", async () => {
  const comments = new BoardComments("b1", host().made, null);
  comments.load([thread("near", 1, 100, 200), thread("far", 2, 9000, 9000)]);
  const near = element();
  const far = element();
  comments.element("near", near.pin);
  comments.element("far", far.pin);
  // The pins that come together are placed once they are all here, a microtask on.
  await Promise.resolve();
  assertEquals(near.style.get("transform"), "translate(100px, 200px)");
  assertEquals(near.attributes.has("hidden"), false);
  assertEquals(far.attributes.has("hidden"), true);
  comments.element("near", null);
  comments.place();
  assertEquals(comments.screenOf("near"), { x: 100, y: 200 });
  assertEquals(comments.screenOf("nothing"), undefined);
});

Deno.test("board comments: a pin whose block was deleted is detached, and attached again", () => {
  let present = false;
  const base = host().made;
  const made: CommentHost = {
    ...base,
    view: () => ({
      camera: { x: 0, y: 0, zoom: 1 },
      viewport: { width: 800, height: 600 },
      blockAt: () => undefined,
      blockName: () => undefined,
      lookup: {
        block: (id) => present && id === "b1" ? { x: 0, y: 0, w: 10, h: 10 } : undefined,
        connectorEnds: () => undefined,
        connectorPoint: () => undefined,
      },
    }),
  };
  const comments = new BoardComments("b1", made, null);
  comments.load([
    {
      ...thread("on", 1),
      anchor: { type: "block", block: "b1", x: 0.5, y: 0.5, at: { x: 4, y: 4 } },
    },
    thread("free", 2),
  ]);
  assertEquals(comments.detached("on"), true);
  assertEquals(comments.detached("free"), false);
  // Undoing the delete brings the block back, and the pin is attached again.
  present = true;
  assertEquals(comments.detached("on"), false);
  assertEquals(comments.detached("nothing"), false);
  for (const word of PROTOTYPE_WORDS) assertEquals(comments.detached(word), false);
  // Before the board is drawn nothing is detached.
  assertEquals(new BoardComments("b1", { ...made, view: () => null }, null).detached("on"), false);
});

Deno.test("board comments: people are those who wrote and those present, not the person", () => {
  const comments = new BoardComments("b1", host().made, null);
  comments.load([{
    ...thread("a", 1),
    messages: [
      { id: "m1", author: ANA, text: "x", createdAt: 1, mentions: [] },
      { id: "m2", author: { kind: "agent", name: "Scout" }, text: "y", createdAt: 2, mentions: [] },
    ],
  }]);
  assertEquals(comments.people().map((one) => one.name).toSorted(), ["Ben", "Scout"]);
});

Deno.test("board comments: a storage that fails for a reason that is not a refusal is thrown on", () => {
  const buggy: DeviceStorage = {
    getItem: () => {
      throw new TypeError("a bug in the page");
    },
    setItem: () => {},
  };
  assertThrows(() => new BoardComments("b1", host().made, buggy), TypeError, "a bug in the page");
});

Deno.test("board comments: hostile: a storage that throws, prototype ids and 10,000 threads", () => {
  // A page that refuses its storage loses the drafts and nothing else.
  const broken: DeviceStorage = {
    getItem: () => {
      throw new DOMException("denied", "SecurityError");
    },
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  const comments = new BoardComments("b1", host().made, broken);
  comments.compose({ x: 1, y: 1 }, {});
  comments.typeDraft(comments.state().drafts[0]?.id ?? "", "text");
  comments.show(null);
  for (const word of PROTOTYPE_WORDS) {
    comments.typeReply(word, "x");
    comments.show(word);
    assertEquals(comments.screenOf(word), undefined);
  }
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
  const many = Array.from({ length: 10_000 }, (_, at) => thread(`t${at}`, at, at, at));
  const started = performance.now();
  comments.load(many);
  comments.place();
  comments.patch([thread("t5", 5)], ["t6"]);
  assertEquals(comments.state().threads.length, 9_999);
  assertFasterThan(performance.now() - started, 2_000, "the time limit");
});

Deno.test("board comments: a row says where its thread is, by the block's name", () => {
  // A board holding block b1 only, then a pin on the board, on b1 and on a block since gone.
  const base = host().made;
  const made: CommentHost = {
    ...base,
    view: () => ({
      camera: { x: 0, y: 0, zoom: 1 },
      viewport: { width: 800, height: 600 },
      blockAt: () => undefined,
      blockName: (id) => id === "b1" ? "Launch plan" : undefined,
      lookup: {
        block: (id) => id === "b1" ? { x: 0, y: 0, w: 10, h: 10 } : undefined,
        connectorEnds: () => undefined,
        connectorPoint: () => undefined,
      },
    }),
  };
  const comments = new BoardComments("b1", made, null);
  comments.load([
    thread("free", 1),
    { ...thread("on", 2), anchor: { type: "block", block: "b1", x: 0.5, y: 0.5 } },
    {
      ...thread("gone", 3),
      anchor: { type: "block", block: "b9", x: 0.5, y: 0.5, at: { x: 1, y: 1 } },
    },
  ]);
  assertEquals(comments.whereIs("free"), "On canvas");
  assertEquals(comments.whereIs("on"), "Launch plan");
  assertEquals(comments.whereIs("gone"), "Attached block was deleted");
  assertEquals(comments.whereIs("nothing"), "");
  for (const word of PROTOTYPE_WORDS) assertEquals(comments.whereIs(word), "");
  assertEquals(new BoardComments("b1", { ...made, view: () => null }, null).whereIs("free"), "");
});

Deno.test("board comments: drafts the core kept arrive after the board opens, beside any begun since", async () => {
  // The device's storage, which the core fills with the board's drafts once the board opens.
  const values = new Map<string, string>();
  const device: DeviceStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    loadBoard: (board) => {
      values.set(
        draftsKey(board),
        JSON.stringify({
          threads: [{ id: "old", anchor: { type: "board", x: 1, y: 2 }, text: "kept text" }],
          replies: { t1: "kept reply" },
        }),
      );
      return Promise.resolve();
    },
  };
  const { made } = host();
  const comments = new BoardComments("B1", { ...made, newId: () => "fresh" }, device);
  comments.compose({ x: 5, y: 5 }, {});
  await comments.restoreDrafts();
  assertEquals(comments.state().drafts.map((draft) => draft.id), ["fresh", "old"]);
  assertEquals(comments.state().replies.get("t1"), "kept reply");
  // Restoring again adds nothing.
  const state = comments.state();
  await comments.restoreDrafts();
  assert(comments.state() === state);
});

Deno.test("board comments: placing 10,000 pins is one pass over them, not one per pin (#1819)", () => {
  const comments = new BoardComments("b1", host().made, null);
  const many = Array.from({ length: 10_000 }, (_, at) => thread(`t${at}`, at, at * 20, at * 10));
  comments.load(many);
  // Every pin has its element, as the layer draws one per thread.
  const written: Map<string, string>[] = [];
  for (const one of many) {
    const pin = element();
    written.push(pin.style);
    comments.element(one.id, pin.pin);
  }
  // The camera moves 50 times; each move places every pin once. A pass that looked each pin's
  // thread up by searching the list was 10,000 times slower (100 million steps a frame).
  const started = performance.now();
  for (let frame = 0; frame < 50; frame++) comments.place();
  const perFrame = (performance.now() - started) / 50;
  assertFasterThan(perFrame, 20, `a frame of 10,000 pins took ${perFrame.toFixed(1)} ms`);
  // The pins in view are drawn, the rest hidden.
  assertEquals(written[30]?.get("transform"), "translate(600px, 300px)");
});

Deno.test("board comments: every pin finds its thread and tone by lookup, as the layer draws 10,000 (#1819)", () => {
  const comments = new BoardComments("b1", host().made, null);
  const many = Array.from({ length: 10_000 }, (_, at) => thread(`t${at}`, at, at, at));
  comments.load(many);
  const started = performance.now();
  for (const one of many) {
    assertEquals(comments.threadOf(one.id)?.id, one.id);
    assertEquals(comments.tone(one.id), "read");
  }
  assertFasterThan(
    performance.now() - started,
    500,
    "10,000 lookups are not a search of the list each",
  );
  // A patch is seen at once, a thread taken away is gone, and ids that name no thread find none.
  comments.patch([thread("t5", 5, 1, 1), thread("added", 9)], ["t6"]);
  assertEquals(comments.threadOf("added")?.id, "added");
  assertEquals(comments.threadOf("t6"), undefined);
  assertEquals(comments.threadOf("t5")?.anchor, { type: "board", x: 1, y: 1 });
  for (const word of PROTOTYPE_WORDS) assertEquals(comments.threadOf(word), undefined);
});
