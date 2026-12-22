/**
 * @module
 * The board's frames as the Frames panel lists them (#104): the frames listed in reading order with
 * nested ones under their frame, stepping to the next and previous frame, the List or Thumbnails
 * choice the store keeps, the one panel at a time, which patches reach the panel, and a frame's
 * link copied from its row with nothing selected (#1309). The panel itself is the frames plugin's,
 * tested there (ADR-0399). Hostile boards (loops of parents, places that are no number, prototype
 * words as ids, 1,000 frames) are listed safely.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { COPY_LINK_INPUT } from "@notorious/commands";
import { formatBlockLink } from "@notorious/protocol";
import { copyBlockLink, LINK_COPIED } from "../src/blockLinks.ts";
import { inReadingOrder, NO_STYLE } from "@notorious/model/blocks";
import { frameRows, steppedFrame, UNNAMED_FRAME } from "../src/framesList.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { patchTouchesFrames } from "../src/patchShape.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A block with its defaults filled in: a frame unless another kind is given.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "frame",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("frames list: each level in reading order, nested frames under their frame", () => {
  const rows = frameRows([
    block({ id: "b", title: "B", x: 600, y: 10 }),
    block({ id: "a", title: "A", x: 0, y: 30 }),
    block({ id: "c", title: "C", x: 0, y: 900 }),
    block({ id: "a1", title: "A inner", x: 20, y: 60, parent: "a" }),
    block({ id: "a2", title: "", x: 10, y: 200, parent: "a", contentHidden: true }),
    block({ id: "n", kind: "note", title: "Not a frame", parent: "a" }),
    block({ id: "a11", title: "Deep", x: 30, y: 70, parent: "a1" }),
  ]);
  assertEquals(rows.map((row) => [row.id, row.depth]), [
    ["a", 0],
    ["a1", 1],
    ["a11", 2],
    ["a2", 1],
    ["b", 0],
    ["c", 0],
  ]);
  assertEquals(rows.find((row) => row.id === "a2")?.name, UNNAMED_FRAME);
  assertEquals(rows.find((row) => row.id === "a2")?.hidden, true);
});

Deno.test("frames list: rows within 40 units are one row, read left to right", () => {
  const order = inReadingOrder([
    { id: "right", x: 500, y: 39 },
    { id: "left", x: 0, y: 0 },
    { id: "below", x: 0, y: 200 },
    { id: "lost", x: Number.NaN, y: 0 },
  ]);
  assertEquals(order.map((frame) => frame.id), ["left", "right", "below", "lost"]);
  // The same frames in any order come out the same.
  const shuffled = inReadingOrder([...order].reverse());
  assertEquals(shuffled.map((frame) => frame.id), order.map((frame) => frame.id));
});

Deno.test("frames list: frames given a place come first, by key, each level on its own (#139)", () => {
  const rows = frameRows([
    block({ id: "top", x: 0, y: 0 }),
    block({ id: "second", x: 0, y: 500, frameOrder: "V2" }),
    block({ id: "first", x: 0, y: 900, frameOrder: "V1" }),
    block({ id: "inner-a", x: 10, y: 10, parent: "top" }),
    block({ id: "inner-b", x: 10, y: 100, parent: "top", frameOrder: "V1" }),
  ]);
  assertEquals(rows.map((row) => row.id), ["first", "second", "top", "inner-b", "inner-a"]);
  // Two frames given one key read by id; stepping follows the same list.
  const tied = frameRows([
    block({ id: "b", frameOrder: "V1" }),
    block({ id: "a", y: 900, frameOrder: "V1" }),
  ]);
  assertEquals(tied.map((row) => row.id), ["a", "b"]);
  assertEquals(steppedFrame(rows, "second", 1), "top");
});

Deno.test("frames list: hostile: loops of parents, ids named like prototype words", async () => {
  await expectPrototypeUntouched(() => {
    const loop = frameRows([
      block({ id: "x", parent: "y" }),
      block({ id: "y", parent: "x" }),
      block({ id: "self", parent: "self" }),
      block({ id: "orphan", parent: "gone" }),
    ]);
    assertEquals(loop.map((row) => row.id).toSorted(), ["orphan", "self", "x", "y"]);
    const words = frameRows(
      PROTOTYPE_WORDS.map((word, index) => block({ id: word, y: index * 400 })),
    );
    assertEquals(words.length, PROTOTYPE_WORDS.length);
  });
});

Deno.test("frames list: 1,000 frames ten deep are listed in one pass, fast", () => {
  const blocks = Array.from({ length: 1_000 }, (_unused, index) =>
    block({
      id: `f${index}`,
      x: (index % 30) * 500,
      y: Math.floor(index / 30) * 400,
      parent: index % 10 === 0 ? null : `f${index - 1}`,
    }));
  const started = performance.now();
  const rows = frameRows(blocks);
  assertFasterThan(performance.now() - started, 50, "listed within 50 ms");
  assertEquals(rows.length, 1_000);
  assertEquals(Math.max(...rows.map((row) => row.depth)), 9);
});

Deno.test("frames list: next and previous go round, from the first or last with none", () => {
  const rows = frameRows([
    block({ id: "a" }),
    block({ id: "b", y: 500 }),
    block({ id: "c", y: 900 }),
  ]);
  assertEquals(steppedFrame(rows, "a", 1), "b");
  assertEquals(steppedFrame(rows, "c", 1), "a");
  assertEquals(steppedFrame(rows, "a", -1), "c");
  assertEquals(steppedFrame(rows, null, 1), "a");
  assertEquals(steppedFrame(rows, "not-a-frame", -1), "c");
  assertEquals(steppedFrame([], null, 1), null);
});

Deno.test("frames panel: the store keeps the List or Thumbnails choice, List first", () => {
  // The store keeps the choice, and the List view is where a new board starts.
  const store = useBoardStore.getState();
  store.reset();
  assertEquals(useBoardStore.getState().framesView, "list");
  store.setFramesView("thumbnails");
  assertEquals(useBoardStore.getState().framesView, "thumbnails");
  store.setFramesView("list");
});

Deno.test("frames commands: Alt with Right or Left steps frames with nothing selected", () => {
  const empty = recordingPort({ selection: [] });
  new PageCommands(empty.port).run("app.selection.duplicate", { direction: "right" });
  new PageCommands(empty.port).run("app.selection.duplicate", { direction: "left" });
  new PageCommands(empty.port).run("app.selection.duplicate", { direction: "up" });
  assertEquals(empty.log, ["frame next", "frame previous", "duplicate up"]);
  const selected = recordingPort({ selection: ["n1"] });
  new PageCommands(selected.port).run("app.selection.duplicate", { direction: "right" });
  assertEquals(selected.log, ["duplicate right"]);
  const editing = recordingPort({ selection: [], editing: true });
  new PageCommands(editing.port).run("app.selection.duplicate", { direction: "right" });
  assertEquals(editing.log, ["duplicate right"]);
});

Deno.test("frames panel: one panel at a time at the right of the board", () => {
  const store = useBoardStore.getState();
  store.setSidePanel("activity");
  store.setLayersOpen(true);
  store.setFramesOpen(true);
  let now = useBoardStore.getState();
  assertEquals([now.framesOpen, now.layersOpen, now.sidePanel], [true, false, null]);
  store.setLayersOpen(true);
  now = useBoardStore.getState();
  assertEquals([now.framesOpen, now.layersOpen], [false, true]);
  store.setFramesOpen(true);
  store.setSidePanel("history");
  now = useBoardStore.getState();
  assertEquals([now.framesOpen, now.sidePanel], [false, "history"]);
  store.setSidePanel(null);
  store.setLayersOpen(false);
  store.setFramesOpen(false);
});

Deno.test("frames panel: only patches that touch a frame reach it", () => {
  const board = new Map([["f", block({ id: "f" })], ["n", block({ id: "n", kind: "note" })]]);
  const before = (id: string) => board.get(id);
  assert(
    patchTouchesFrames(before, { blocks: [block({ id: "f", title: "Renamed" })], removed: [] }),
  );
  assert(patchTouchesFrames(before, { blocks: [], removed: ["f"] }));
  assert(patchTouchesFrames(before, { blocks: [block({ id: "new" })], removed: [] }));
  assertFalse(
    patchTouchesFrames(before, {
      blocks: [block({ id: "n", kind: "note", text: "typed" })],
      removed: [],
    }),
  );
  assertFalse(patchTouchesFrames(before, { blocks: [], removed: ["n", "gone"] }));
});

Deno.test("frames list: a row's Copy link copies the frame's link with nothing selected", async () => {
  const board = "01JABCDEFGHJKMNPQRSTVWXYZ0";
  const blocks = new Map([["f1", { kind: "frame", title: "f1", text: "" }], ["f2", {
    kind: "frame",
    title: "f2",
    text: "",
  }]]);
  const log: string[] = [];
  // The call the Frames panel's row menu makes, read through the command's own input schema.
  const call = { command: "app.selection.copy_link", input: { ids: ["f2"] } };
  copyBlockLink({
    board,
    selection: [],
    block: (id) => blocks.get(id),
    write: (text) => {
      log.push(`write ${text}`);
      return Promise.resolve(true);
    },
    say: (message) => void log.push(`say ${message}`),
    notify: (message) => void log.push(`notify ${message}`),
  }, COPY_LINK_INPUT.read(call.input, "input").ids);
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(log, [`write ${formatBlockLink(board, ["f2"])}`, `notify ${LINK_COPIED}`]);
});
