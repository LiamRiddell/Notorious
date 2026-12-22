/**
 * @module
 * Deleting the selection and unwrapping frames from the page (#142): a frame goes with its
 * contents in one call, a block a selected frame takes is not sent again, locked blocks are left
 * out and stay selected, the status line says what went with Undo, and Ctrl+Backspace unwraps
 * only frames, selecting what they held.
 */
import { messageText } from "../src/boardMessage.ts";
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  LOCKED_STAYED,
  ONLY_FRAMES,
  type RemovalHost,
  removalMessage,
  removalPlan,
  removeSelection,
  sceneRemovalSource,
  unwrapSelection,
} from "../src/frameRemoval.ts";
import type { CommandCall } from "../src/edits.ts";
import type { EditAction } from "../src/editing/editController/editTypes.ts";

/**
 * A block of a kind, in a frame or on the board.
 */
function block(id: string, kind: string, parent: string | null = null, locked = false): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    locked,
    lockedBy: locked ? { kind: "person", name: "Ana" } : null,
    style: NO_STYLE,
  };
}

/**
 * Frame f1 holds sticky a, note b and frame f2, which holds stickies c and d; note n sits
 * outside, with connectors ab and cn.
 */
function blocks(locked: readonly string[] = []): SceneBlock[] {
  const lock = new Set(locked);
  return [
    block("f1", "frame"),
    block("a", "sticky", "f1"),
    block("b", "note", "f1"),
    block("f2", "frame", "f1"),
    block("c", "sticky", "f2"),
    block("d", "sticky", "f2"),
    block("n", "note"),
  ].map((each) => lock.has(each.id) ? { ...each, locked: true } : each);
}

const CONNECTORS: SceneConnector[] = [
  { id: "ab", from: "a", to: "b", label: "" },
  { id: "cn", from: "c", to: "n", label: "" },
];

/**
 * A host over `board` with `selection`, recording what it runs and says.
 */
function host(
  selection: readonly string[],
  board: readonly SceneBlock[] = blocks(),
  lines: readonly string[] = [],
  refuse = false,
) {
  // What the delete changes, what it runs and what it says, each kept to check afterwards.
  const state = { selection: [...selection], lines: [...lines], undone: 0 };
  const runs: CommandCall[][] = [];
  const said: { message: string; action?: EditAction }[] = [];
  const port: RemovalHost = {
    selection: () => state.selection,
    connectorSelection: () => state.lines,
    blocks: () => board,
    connectors: () => CONNECTORS,
    changeable: () => {
      const free = state.selection.filter((id) => !board.find((each) => each.id === id)?.locked);
      if (free.length < state.selection.length) said.push({ message: "Locked items were skipped" });
      return free;
    },
    // The selection, the runs and the messages land in the records above.
    select: (ids) => void (state.selection = [...ids]),
    selectConnectors: (ids) => void (state.lines = [...ids]),
    run: (calls) => {
      runs.push([...calls]);
      return Promise.resolve(!refuse);
    },
    say: (message, action) =>
      void said.push(
        action === undefined
          ? { message: messageText(message) }
          : { message: messageText(message), action },
      ),
    undo: () => void state.undone++,
  };
  return { port, state, runs, said };
}

Deno.test("frame removal: a selected frame goes with its contents in one call, with Undo", async () => {
  const { port, state, runs, said } = host(["f1"]);
  await removeSelection(port);
  assertEquals(runs, [[{ command: "board.block.remove", input: { id: "f1", contents: true } }]]);
  assertEquals(state.selection, []);
  assertEquals(said.map((each) => each.message), [
    "Deleted frame and 5 items. Ctrl+Backspace removes only the frame",
  ]);
  said[0]?.action?.run();
  assertEquals(state.undone, 1);
  assertEquals(said[0]?.action?.label, "Undo");
});

Deno.test("frame removal: a block inside a selected frame is not sent again", async () => {
  const { port, runs } = host(["c", "f1", "n"]);
  await removeSelection(port);
  assertEquals(runs[0], [
    { command: "board.block.remove", input: { id: "f1", contents: true } },
    { command: "board.block.remove", input: { id: "n" } },
  ]);
});

Deno.test("frame removal: a selected connector going with a removed block is not sent", async () => {
  const { port, runs, state } = host(["f1"], blocks(), ["ab", "cn"]);
  await removeSelection(port);
  // Both connectors touch a block inside the frame, so the frame's removal takes them.
  assertEquals(runs[0]?.map((call) => call.command), ["board.block.remove"]);
  assertEquals(state.lines, []);
});

Deno.test("frame removal: a locked card inside stays, and the status line says so", async () => {
  const board = blocks(["c"]);
  const plan = removalPlan(["f1"], sceneRemovalSource(board));
  assertEquals(plan.kept, 1);
  assertEquals(plan.removed, new Set(["f1", "a", "b", "f2", "d"]));
  const { port, said } = host(["f1"], board);
  await removeSelection(port);
  assertEquals(said.map((each) => each.message), [LOCKED_STAYED]);
});

Deno.test("frame removal: a block inside a locked frame, selected too, is sent on its own", async () => {
  const board = blocks(["f2"]);
  const { port, runs, state } = host(["f1", "c"], board);
  await removeSelection(port);
  assertEquals(runs[0], [
    { command: "board.block.remove", input: { id: "f1", contents: true } },
    { command: "board.block.remove", input: { id: "c" } },
  ]);
  assertEquals(state.selection, []);
});

Deno.test("frame removal: locked selected blocks stay selected; all locked does nothing", async () => {
  const board = blocks(["n", "a"]);
  const some = host(["n", "b"], board);
  await removeSelection(some.port);
  assertEquals(some.runs[0], [{ command: "board.block.remove", input: { id: "b" } }]);
  assertEquals(some.state.selection, ["n"]);
  assertEquals(some.said.map((each) => each.message), ["Locked items were skipped"]);
  const all = host(["n", "a"], board);
  await removeSelection(all.port);
  assertEquals(all.runs, []);
});

Deno.test("frame removal: a refused removal says nothing more", async () => {
  const { port, said } = host(["f1"], blocks(), [], true);
  await removeSelection(port);
  assertEquals(said, []);
});

Deno.test("frame removal: the message counts frames and items, with the Mac key", () => {
  const source = sceneRemovalSource(blocks());
  assertEquals(removalMessage(removalPlan(["n"], source)), null);
  assertEquals(
    removalMessage(removalPlan(["f2"], source), "macos"),
    "Deleted frame and 2 items. Cmd+Delete removes only the frame",
  );
  const two = [...blocks(), block("f9", "frame"), block("z", "sticky", "f9")];
  assertEquals(
    removalMessage(removalPlan(["f1", "f9"], sceneRemovalSource(two))),
    "Deleted 2 frames and 6 items. Ctrl+Backspace removes only the frames",
  );
  const one = [block("f9", "frame"), block("z", "sticky", "f9")];
  assertEquals(
    removalMessage(removalPlan(["f9"], sceneRemovalSource(one))),
    "Deleted frame and 1 item. Ctrl+Backspace removes only the frame",
  );
});

Deno.test("frame removal: hostile ids and loops in the canvas's frames are read safely", () => {
  const board = [
    ...PROTOTYPE_WORDS.map((word) => block(word, "frame")),
    block("x", "sticky", "__proto__"),
    block("l1", "frame", "l2"),
    block("l2", "frame", "l1"),
    block("u", "hologram", "l1"),
  ];
  const source = sceneRemovalSource(board);
  assertEquals(source.descendantsOf("__proto__"), ["x"]);
  assertEquals(new Set(source.descendantsOf("l1")), new Set(["l2", "u"]));
  assertEquals(source.isKnown("u"), false);
  assertEquals(source.isKnown("missing"), false);
  const plan = removalPlan(["l1"], source);
  assert(!plan.removed.has("u"), "a kind this build does not know is kept");
});

Deno.test("frame unwrap: only frames, what they held becomes the selection", async () => {
  const { port, runs, state } = host(["f1"]);
  await unwrapSelection(port);
  assertEquals(runs, [[{ command: "board.frame.unwrap", input: { ids: ["f1"] } }]]);
  assertEquals(state.selection, ["a", "b", "f2"]);
  // Nested frames unwrapped together select what both held, not the inner frame.
  const both = host(["f1", "f2"]);
  await unwrapSelection(both.port);
  assertEquals(both.state.selection, ["a", "b", "c", "d"]);
});

Deno.test("frame unwrap: anything but frames says so and changes nothing", async () => {
  const { port, runs, said } = host(["f1", "n"]);
  await unwrapSelection(port);
  assertEquals(runs, []);
  assertEquals(said.map((each) => each.message), [ONLY_FRAMES]);
  const none = host([]);
  await unwrapSelection(none.port);
  assertEquals(none.runs, []);
  assertEquals(none.said, []);
});

Deno.test("frame unwrap: a locked frame is left out; all locked gives the unlock hint", async () => {
  const board = blocks(["f2"]);
  const some = host(["f1", "f2"], board);
  await unwrapSelection(some.port);
  assertEquals(some.runs, [[{ command: "board.frame.unwrap", input: { ids: ["f1"] } }]]);
  assertEquals(some.said.map((each) => each.message), ["Locked items were skipped"]);
  const all = host(["f2"], board);
  await unwrapSelection(all.port, "macos");
  assertEquals(all.runs, []);
  assertEquals(all.said.map((each) => each.message), ["Locked. Press Cmd+Shift+L to unlock"]);
  // A refused unwrap keeps the selection as it was.
  const refused = host(["f1"], blocks(), [], true);
  await unwrapSelection(refused.port);
  assertEquals(refused.state.selection, ["f1"]);
});

Deno.test("group removal: a selected group goes with its members, and no frame is named", async () => {
  const board = [block("g", "group"), block("a", "sticky", "g"), block("b", "sticky", "g")];
  const { port, state, runs, said } = host(["g"], board);
  await removeSelection(port);
  assertEquals(runs, [[{ command: "board.block.remove", input: { id: "g", contents: true } }]]);
  assertEquals([state.selection, said], [[], []]);
  // A frame holding a group counts the members as its items, never the group (ADR-0132).
  const framed = [block("f", "frame"), { ...block("g", "group"), parent: "f" }, ...board.slice(1)];
  const inFrame = host(["f"], framed);
  await removeSelection(inFrame.port);
  assertEquals(inFrame.said.map((each) => each.message), [
    "Deleted frame and 2 items. Ctrl+Backspace removes only the frame",
  ]);
});

Deno.test("group removal: a locked member stays, said; without kinds every holder is a frame", () => {
  const board = [block("g", "group"), block("a", "sticky", "g"), block("b", "sticky", "g", true)];
  const kinds = new Map(board.map((each) => [each.id, each.kind]));
  const plan = removalPlan(["g"], sceneRemovalSource(board), (id) => kinds.get(id));
  assertEquals([plan.frames, plan.inside, plan.kept], [0, 0, 1]);
  assertEquals(removalMessage(plan), LOCKED_STAYED);
  const unnamed = removalPlan(["g"], sceneRemovalSource(board));
  assertEquals([unnamed.frames, unnamed.inside, unnamed.kept], [1, 1, 1]);
  // A kind named by a prototype word is no frame and no group.
  const odd = removalPlan(["g"], sceneRemovalSource(board), () => "constructor");
  assertEquals([odd.frames, odd.inside], [0, 0]);
});
