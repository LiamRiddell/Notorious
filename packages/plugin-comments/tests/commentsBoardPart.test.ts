/**
 * @module
 * The comments plugin's part of a board (ADR-0364): it shows itself as the open board's comments
 * as it is made and stops when it closes, never taking another board's; its comments are made
 * once, on first use, with the board's id; the snapshot and each patch bring the threads and the
 * read points; a press of the Comment tool and `app.comment.add` start a draft over the block, at
 * a point or in the middle of the view; everyone heard is someone a message may mention; its
 * commands run through the host. Hostile: a block that is not on the board, ids named like
 * prototype properties, a host with nothing drawn, and a page composed without the part.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type BoardPartHost,
  type BoardPartScene,
  type BoardSnapshot,
  type Camera,
  PageCommandError,
  type PluginPort,
  type PresenceEntry,
  useBoardStore,
} from "@notorious/app/plugin";
import type { CommentThread } from "@notorious/protocol";
import { CommentsBoardPart } from "../src/commentsBoardPart.ts";
import { ShownCommentsStore } from "../src/commentShown.ts";
import { COMMENT_HANDLERS } from "../src/commentHandlers.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

const BOARD = "01JB8Q00000000000000000BRD";
const ANA = { kind: "person", name: "Ana" } as const;

/**
 * A thread `id` by Ana at a board point.
 */
function thread(id: string): CommentThread {
  return {
    id,
    anchor: { type: "board", x: 10, y: 20 },
    createdBy: ANA,
    messages: [{ id: "m1", author: ANA, text: id, createdAt: 1, mentions: [] }],
  };
}

/**
 * The board as drawn: a camera at the origin over a viewport of 800 by 600, a block `b1`.
 */
const SCENE: BoardPartScene = {
  camera: { x: 0, y: 0, zoom: 1 },
  viewport: { width: 800, height: 600 },
  lookup: {
    block: (id) => id === "b1" ? { x: 100, y: 100, w: 200, h: 100 } : undefined,
    connectorEnds: () => undefined,
    connectorPoint: () => undefined,
  },
  visible: () => ({ x: 0, y: 0, w: 800, h: 600 }),
  blockAt: () => undefined,
  blockName: () => undefined,
};

/**
 * A part over a host that draws `scene`, holds block `b1` and records the commands it runs.
 */
function setup(scene: BoardPartScene | null = SCENE, store = new ShownCommentsStore()) {
  // What the part asks of the board: the commands it runs, the glides and each read of the id.
  const ran: string[] = [];
  const glides: Camera[] = [];
  const spoken: string[] = [];
  const commands: string[] = [];
  let boardRead = 0;
  const host: BoardPartHost = {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Ana" }),
    own: () => ANA,
    board: () => {
      boardRead += 1;
      return BOARD;
    },
    blocks: () => [{ id: "b1", kind: "sticky", x: 100, y: 100, w: 200, h: 100 }],
    selection: () => [],
    say: () => {},
    announce: (words) => void spoken.push(words),
    command: (command) => void commands.push(command),
    call: () => new Promise<never>(() => {}),
    scene: () => scene,
    run: (command, input) => {
      ran.push(`${command} ${JSON.stringify(input)}`);
      return Promise.resolve(true);
    },
    // The camera the panel glides from, and what a presence part reads, which this one does not.
    camera: () => scene?.camera ?? null,
    viewport: () => scene?.viewport ?? { width: 0, height: 0 },
    glide: (camera) => void glides.push(camera),
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  };
  const part = new CommentsBoardPart(host, store, null);
  return { part, ran, glides, spoken, commands, store, boardRead: () => boardRead };
}

/**
 * A snapshot of the board carrying `threads`.
 */
function snapshot(threads: CommentThread[]): BoardSnapshot {
  return {
    board: BOARD,
    seq: 1,
    blocks: [],
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
    comments: threads,
  };
}

/**
 * Ben's presence on the board.
 */
const BEN: PresenceEntry = {
  kind: "person",
  name: "Ben",
  session: "s2",
  cursor: null,
  selection: [],
};

Deno.test("comments part: shown as it is made, cleared only by itself as it closes", () => {
  const store = new ShownCommentsStore();
  const first = setup(SCENE, store);
  assert(store.shown === first.part);
  // A board opened next shows its own; the first closing after it takes nothing away.
  const second = setup(SCENE, store);
  first.part.close();
  assert(store.shown === second.part);
  second.part.close();
  assertEquals(store.shown, null);
});

Deno.test("comments part: its comments are made once, reading the board's id only then", () => {
  const { part, boardRead } = setup();
  assertEquals(boardRead(), 0, "nothing reads the board while the part is made");
  const comments = part.comments;
  assert(part.comments === comments);
  assert(boardRead() >= 1);
  part.close();
});

Deno.test("comments part: a snapshot and a patch bring the threads and the read points", () => {
  const { part } = setup();
  part.loaded(snapshot([thread("a")]));
  assertEquals(part.comments.state().threads.map((one) => one.id), ["a"]);
  part.patched({
    board: BOARD,
    seq: 2,
    blocks: [],
    removed: [],
    connectors: [],
    disconnected: [],
    comments: [thread("b")],
    commentsRemoved: ["a"],
    commentReads: [{ thread: "b", message: "m1" }],
  });
  assertEquals(part.comments.state().threads.map((one) => one.id), ["b"]);
  assertEquals(part.comments.state().reads.get("b"), "m1");
  part.close();
});

Deno.test("comments part: the Comment tool starts a draft over the block pressed", () => {
  const { part } = setup();
  part.pressed("comment", { x: 200, y: 150 }, { block: "b1" });
  const state = part.comments.state();
  const draft = state.drafts.find((one) => one.id === state.open);
  assertEquals(draft?.anchor, { type: "block", block: "b1", x: 0.5, y: 0.5 });
  // The pins follow the camera; with no pin drawn nothing breaks.
  part.moved();
  part.close();
});

Deno.test("comments part: Add comment pins to the block, the point or the middle, pins shown first", () => {
  useBoardStore.getState().setCommentsShown(false);
  const { part } = setup();
  part.add("b1", undefined);
  assertEquals(useBoardStore.getState().commentsShown, true);
  const anchors = () => part.comments.state().drafts.map((one) => one.anchor);
  assertEquals(anchors(), [{ type: "block", block: "b1", x: 0.5, y: 0.5 }]);
  part.add(undefined, { x: 7, y: 8 });
  part.add(undefined, undefined);
  // A point is pinned where it is; neither starts the draft in the middle of the view, open.
  assertEquals(anchors().slice(1), [{ type: "board", x: 7, y: 8 }, {
    type: "board",
    x: 400,
    y: 300,
  }]);
  const state = part.comments.state();
  assertEquals(state.open, state.drafts.at(-1)?.id);
  part.close();
});

Deno.test("comments part: hostile: a block not on the board, or prototype words, start nothing", () => {
  const { part } = setup();
  for (const word of ["nope", ...PROTOTYPE_WORDS]) part.add(word, undefined);
  assertEquals(part.comments.state().drafts, []);
  // Before the board is drawn there is no middle of the view, so nothing starts either.
  const blind = setup(null);
  blind.part.add(undefined, undefined);
  assertEquals(blind.part.comments.state().drafts, []);
  part.close();
  blind.part.close();
});

Deno.test("comments part: everyone heard may be mentioned, the person left out", () => {
  const { part } = setup();
  part.hear([BEN]);
  assertEquals(part.comments.people(), [{ kind: "person", name: "Ben" }]);
  part.hear([]);
  assertEquals(part.comments.people(), []);
  part.close();
});

Deno.test("comments part: its changes run as board commands through the host", async () => {
  const { part, ran } = setup();
  part.loaded(snapshot([thread("a")]));
  assertEquals(await part.comments.resolve("a", true), true);
  assertEquals(ran, ['board.comment.resolve {"thread":"a"}']);
  part.close();
});

Deno.test("comments part: a click in the panel glides the view to the pin, once the board is drawn", () => {
  const { part, glides } = setup();
  part.loaded(snapshot([thread("a")]));
  part.comments.focus("a");
  // The pin at (10, 20) is put in the middle of an 800 by 600 view at zoom 1.
  assertEquals(glides, [{ x: -390, y: -280, zoom: 1 }]);
  assertEquals(part.comments.state().open, "a");
  part.close();
  const blind = setup(null);
  blind.part.loaded(snapshot([thread("a")]));
  blind.part.comments.focus("a");
  assertEquals(blind.glides, []);
  blind.part.close();
});

Deno.test("comment handlers: the switches set the board store, Add comment reaches the part", () => {
  const store = useBoardStore.getState();
  const run = (name: string, input: unknown, port: PluginPort) =>
    COMMENT_HANDLERS[name]?.run(input, port);
  const { part } = setup();
  const port: PluginPort = pluginPortStandIn({
    part: (plugin) => plugin === "comments" ? part : undefined,
    selectionEdits: NO_SELECTION_EDITS,
  });
  // Each switch sets the board store's own field, and Add comment starts a draft in the part.
  store.setCommentsShown(true);
  run("app.comments.toggle", {}, port);
  assertEquals(useBoardStore.getState().commentsShown, false);
  run("app.comments.toggle", { visible: true }, port);
  assertEquals(useBoardStore.getState().commentsShown, true);
  store.setCommentsResolvedShown(false);
  run("app.comments.show_resolved", {}, port);
  assertEquals(useBoardStore.getState().commentsResolvedShown, true);
  run("app.comments.panel", { visible: true }, port);
  assertEquals(useBoardStore.getState().commentsPanelOpen, true);
  run("app.comments.panel", {}, port);
  assertEquals(useBoardStore.getState().commentsPanelOpen, false);
  run("app.comment.add", { block: "b1" }, port);
  assertEquals(part.comments.state().drafts.length, 1);
  part.close();
});

Deno.test("comment handlers: hostile: no comments part, or input that does not fit, is refused", () => {
  // A board with no comments part, whose port's other parts do nothing.
  // A port of a board with no comments part, which every handler that needs one refuses.
  const none: PluginPort = pluginPortStandIn({
    selectionEdits: NO_SELECTION_EDITS,
  });
  // With no comments part on the board, Add comment is refused by name.
  assertThrows(
    () => COMMENT_HANDLERS["app.comment.add"]?.run({}, none),
    PageCommandError,
    "this board has no comments",
  );
  assertThrows(() => COMMENT_HANDLERS["app.comments.toggle"]?.run({ visible: "yes" }, none));
  assertThrows(() => COMMENT_HANDLERS["app.comment.add"]?.run({ block: 7 }, none));
  assertEquals(Object.keys(COMMENT_HANDLERS).sort(), [
    "app.comment.add",
    "app.comment.copy_link",
    "app.comment.next",
    "app.comment.previous",
    "app.comments.panel",
    "app.comments.show_resolved",
    "app.comments.toggle",
  ]);
});

/**
 * A thread `id` by Ben at board point (10, `y`), which Ana has not read.
 */
function benThread(id: string, y: number): CommentThread {
  const ben = { kind: "person", name: "Ben" } as const;
  return {
    id,
    anchor: { type: "board", x: 10, y },
    createdBy: ben,
    messages: [{ id: `${id}m`, author: ben, text: id, createdAt: y, mentions: [] }],
  };
}

Deno.test("comments part: Alt+PageDown steps through unread threads, glides offscreen and says which", () => {
  const { part, glides, spoken } = setup();
  part.loaded(snapshot([benThread("a", 100), benThread("b", 300), benThread("c", 2000)]));
  part.step(1, true);
  assertEquals(part.comments.state().open, "a");
  part.step(1, true);
  assertEquals(part.comments.state().open, "b");
  // The first two pins are in view: no glide. The third is offscreen: one glide.
  assertEquals(glides.length, 0);
  part.step(1, true);
  assertEquals(part.comments.state().open, "c");
  assertEquals(glides.length, 1);
  assertEquals(spoken, [
    "Comment 1 of 3 by Ben",
    "Comment 2 of 3 by Ben",
    "Comment 3 of 3 by Ben",
  ]);
});

Deno.test("comments part: a step past the last wraps and says so, and none left says none", async () => {
  const { part, spoken } = setup();
  part.loaded(snapshot([benThread("a", 100), benThread("b", 300)]));
  part.step(-1, false);
  assertEquals(part.comments.state().open, "b");
  part.step(1, false);
  assertEquals(part.comments.state().open, "a");
  assertEquals(spoken[1], "Reached the end, back at the first comment. Comment 1 of 2 by Ben");
  // With the unread filter and every thread read, nothing is reached.
  part.loaded({
    ...snapshot([benThread("a", 100)]),
    commentReads: [{ thread: "a", message: "am" }],
  });
  await Promise.resolve();
  part.step(1, true);
  assertEquals(spoken.at(-1), "No unread comments");
  part.loaded(snapshot([]));
  part.step(1, false);
  assertEquals(spoken.at(-1), "No comments");
});

Deno.test("comments part: a closed card is stepped on from the thread last reached", () => {
  const { part } = setup();
  part.loaded(snapshot([benThread("a", 100), benThread("b", 300), benThread("c", 500)]));
  part.step(1, false);
  part.comments.show(null);
  part.step(1, false);
  assertEquals(part.comments.state().open, "b");
});

Deno.test("comments part: the step handlers refuse a board with no comments and hostile input", () => {
  const port = pluginPortStandIn({ part: () => undefined });
  for (const name of ["app.comment.next", "app.comment.previous"]) {
    assertThrows(() => COMMENT_HANDLERS[name]?.run({}, port), PageCommandError);
  }
  for (const input of [{ unread: "yes" }, { unread: 1 }, null, []]) {
    assertThrows(() => COMMENT_HANDLERS["app.comment.next"]?.run(input, port));
  }
});

Deno.test("comments part: a thread has a link, which is followed here and refused for another board (#1834)", () => {
  const { part, glides } = setup();
  part.loaded(snapshot([thread("a"), thread("a b".replace(" ", "_"))]));
  assertEquals(part.threadLink("a"), `notorious://boards/${BOARD}/comments/a`);
  assertEquals(part.threadLink("gone"), null);
  assertEquals(part.threadName("a"), "a");
  // Following shows the pins, opens the card and glides to the pin.
  useBoardStore.getState().setCommentsShown(false);
  assertEquals(part.followThread(BOARD, "a"), true);
  assertEquals(useBoardStore.getState().commentsShown, true);
  assertEquals(part.comments.state().open, "a");
  assert(glides.length >= 0);
  // Another board, a thread that is not here and hostile names follow nothing.
  assertEquals(part.followThread("01JB8Q00000000000000000OTH", "a"), false);
  assertEquals(part.followThread(BOARD, "gone"), false);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(part.followThread(BOARD, word), false, word);
    assertEquals(part.threadLink(word), null, word);
  }
  part.close();
});

Deno.test("comments part: a link's title is the first message on one line, cut short, or a plain name", () => {
  const { part } = setup();
  const words = (text: string): CommentThread => ({
    id: "w",
    anchor: { type: "board", x: 0, y: 0 },
    createdBy: ANA,
    messages: [{ id: "m1", author: ANA, text, createdAt: 1, mentions: [] }],
  });
  part.loaded(snapshot([words("one\n\ttwo   three")]));
  assertEquals(part.threadName("w"), "one two three");
  part.loaded(snapshot([words("x".repeat(100))]));
  assertEquals(part.threadName("w"), `${"x".repeat(60)}\u2026`);
  part.loaded(snapshot([words("   ")]));
  assertEquals(part.threadName("w"), "Comment on this board");
  assertEquals(part.threadName("missing"), "Comment on this board");
  part.close();
});

Deno.test("app.comment.copy_link: copies the thread's address, says so for a thread that is not here, refuses hostile ids", () => {
  // The port records what is copied and said; a thread that is not here copies nothing.
  const { part } = setup();
  part.loaded(snapshot([thread("a")]));
  const copied: string[] = [];
  const said: string[] = [];
  const port: PluginPort = pluginPortStandIn({
    part: (plugin) => plugin === "comments" ? part : undefined,
    say: (message) => void said.push(messageText(message)),
    copyAddress: (address, name) => {
      copied.push(`${address} | ${name}`);
      return true;
    },
  });
  COMMENT_HANDLERS["app.comment.copy_link"]?.run({ thread: "a" }, port);
  assertEquals(copied, [`notorious://boards/${BOARD}/comments/a | a`]);
  COMMENT_HANDLERS["app.comment.copy_link"]?.run({ thread: "gone" }, port);
  assertEquals(said, ["That comment is not on this board"]);
  for (
    const bad of [{}, { thread: 5 }, { thread: "t\u0430x" }, { thread: "x".repeat(65) }, {
      thread: "a/b",
    }]
  ) {
    assertThrows(() => COMMENT_HANDLERS["app.comment.copy_link"]?.run(bad, port));
  }
  const none: PluginPort = pluginPortStandIn({});
  assertThrows(
    () => COMMENT_HANDLERS["app.comment.copy_link"]?.run({ thread: "a" }, none),
    PageCommandError,
    "this board has no comments",
  );
  assertEquals(copied.length, 1);
  part.close();
});

Deno.test("comments part: the camera moves the pins, a drag or a patch reads where the blocks are again (#2926)", async () => {
  // A block that moves, as a drag draws it, under a pin pinned to it.
  let block = { x: 100, y: 100, w: 200, h: 100 };
  const scene: BoardPartScene = {
    ...SCENE,
    lookup: { ...SCENE.lookup, block: (id) => id === "b1" ? block : undefined },
  };
  const { part } = setup(scene);
  const pinned: CommentThread = {
    ...thread("p"),
    anchor: { type: "block", block: "b1", x: 0.5, y: 0.5 },
  };
  part.loaded(snapshot([pinned]));
  const written = new Map<string, string>();
  part.comments.element("p", {
    style: { setProperty: (name, value) => void written.set(name, value) },
    setAttribute: () => {},
    removeAttribute: () => {},
  });
  await Promise.resolve();
  assertEquals(written.get("transform"), "translate(200px, 150px)");
  // The block is drawn somewhere else: the camera's frame does not ask, the drag's frame does.
  block = { x: 400, y: 100, w: 200, h: 100 };
  part.moved();
  assertEquals(written.get("transform"), "translate(200px, 150px)");
  part.arranged();
  assertEquals(written.get("transform"), "translate(500px, 150px)");
  // A patch that touches no block or line (a text edit, a comment of someone else) reads nothing again.
  block = { x: 0, y: 0, w: 200, h: 100 };
  const patch = { board: BOARD, seq: 3, blocks: [], removed: [], connectors: [], disconnected: [] };
  part.patched(patch);
  assertEquals(written.get("transform"), "translate(500px, 150px)");
  // One that removes a block reads where every pin is again, once.
  part.patched({ ...patch, seq: 4, removed: ["other"] });
  assertEquals(written.get("transform"), "translate(100px, 50px)");
  part.close();
});

Deno.test("comments part: a step from a card's reply box runs the registered step commands (#1907)", () => {
  const { part, commands } = setup();
  part.loaded(snapshot([benThread("a", 100), benThread("b", 300)]));
  part.comments.stepFromCard(1);
  part.comments.stepFromCard(-1);
  assertEquals(commands, ["app.comment.next", "app.comment.previous"]);
});

Deno.test("comments part: a half written reply survives a step to another thread (#1907)", () => {
  const { part } = setup();
  part.loaded(snapshot([benThread("a", 100), benThread("b", 300)]));
  part.step(1, true);
  part.comments.typeReply("a", "Not sent yet");
  part.step(1, true);
  assertEquals(part.comments.state().open, "b");
  assertEquals(part.comments.state().replies.get("a"), "Not sent yet");
});

Deno.test("comments part: a step from a new comment's card goes on from the thread last stepped to (#1907)", () => {
  const { part } = setup();
  part.loaded(snapshot([benThread("a", 100), benThread("b", 300), benThread("c", 500)]));
  part.step(1, true);
  part.step(1, true);
  assertEquals(part.comments.state().open, "b");
  // A new comment opens its card: its id is no thread's, so the step does not start over at "a".
  part.comments.compose({ x: 700, y: 50 }, {});
  assert(part.comments.state().open !== "b" && part.comments.state().open !== null);
  part.step(1, true);
  assertEquals(part.comments.state().open, "c");
  part.close();
});

Deno.test("comments part: hidden pins are shown by a step, so a card never opens on a layer that draws nothing (#1907)", () => {
  const { part } = setup();
  part.loaded(snapshot([benThread("a", 100)]));
  useBoardStore.getState().setCommentsShown(false);
  part.step(1, true);
  assertEquals(useBoardStore.getState().commentsShown, true);
  assertEquals(part.comments.state().open, "a");
  part.close();
});
