/// <reference lib="dom" />
// The frame is the frames plugin's kind: the board composes the plugins as the app does.
import "../harness/pluginComposition.ts";
import { assert, assertEquals } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { ITEM_ID, MAX_COORDINATE, MAX_SIZE } from "@notorious/model";
import { FRAGMENT_VERSION } from "@notorious/model/fragment";
import {
  applyCommand,
  type CommandDraft,
  parentRefusal,
} from "../harness/fakeBoard/commandDraft.ts";
import {
  CORE_LIMITS,
  MAX_LOG_ENTRIES,
  type ScenePatch,
} from "../harness/fakeBoard/fakeBoardTypes.ts";
import { FakeBoard } from "../harness/fakeBoard/fakeBoard.ts";
import { copiesBoard } from "../harness/fixtures/structureBoards.ts";
import { smallBoard } from "../harness/fixtures/baseBoards.ts";
import { styledGeneratedBoard } from "../harness/fixtures/styleBoards.ts";
import { stylesBoard } from "../harness/fixtures/noteBoards.ts";

/**
 * A scene that records what the fake board sends it.
 */
function recordingScene() {
  const patches: ScenePatch[] = [];
  const selections: (readonly string[])[] = [];
  let cleared = 0;
  return {
    apply: (patch: ScenePatch) => patches.push(patch),
    setSelection: (ids: readonly string[]) => selections.push(ids),
    clearPending: () => cleared++,
    patches,
    selections,
    cleared: () => cleared,
  };
}

function draftOf(blocks: readonly SceneBlock[]): CommandDraft {
  return {
    blocks: new Map(blocks.map((block) => [block.id, block])),
    connectors: new Map(),
    changedBlocks: new Set(),
    changedConnectors: new Set(),
  };
}

Deno.test("fake board: a drag's move runs the app's commands and patches the scene", () => {
  const board = new FakeBoard(smallBoard());
  const scene = recordingScene();
  board.attach(scene);
  board.events().move([{ id: "sticky-pack", x: 800, y: 90 }]);
  assertEquals(board.block("sticky-pack")?.x, 800);
  assertEquals(board.block("sticky-pack")?.y, 90);
  assertEquals(scene.patches.length, 1);
  assertEquals(scene.patches[0]?.blocks.map((block) => block.id), [
    "sticky-pack",
  ]);
  assertEquals(board.log().at(-1), {
    kind: "run",
    commands: ["board.block.move"],
  });
});

Deno.test("fake board: a removal names who removed each block, as the core's patches do", () => {
  const board = new FakeBoard(smallBoard());
  const scene = recordingScene();
  board.attach(scene);
  board.remote([{
    command: "board.block.remove",
    input: { id: "sticky-pack" },
  }], "Research agent");
  assertEquals(scene.patches.at(-1)?.removedBy, [
    { block: "sticky-pack", name: "Research agent", yours: false },
  ]);
  board.remote([{ command: "board.block.remove", input: { id: "note-days" } }]);
  assertEquals(scene.patches.at(-1)?.removedBy[0]?.name, "Sam");
  board.run([{ command: "board.block.remove", input: { id: "note-plan" } }]);
  assertEquals(scene.patches.at(-1)?.removedBy, [{
    block: "note-plan",
    name: null,
    yours: true,
  }]);
  // A remote change stays out of the person's undo; the person's own removal is undone.
  assert(board.history("undo"));
  assertEquals(board.block("note-plan")?.id, "note-plan");
  assertEquals(board.block("sticky-pack"), undefined);
});

Deno.test("fake board: a card dropped out of its frame leaves the frame, as the app does", () => {
  const board = new FakeBoard(smallBoard());
  board.events().move([{ id: "note-plan", x: 5_000, y: 5_000 }]);
  assertEquals(board.block("note-plan")?.parent, null);
  assertEquals(board.log().at(-1), {
    kind: "run",
    commands: ["board.block.move", "board.block.reparent"],
  });
});

Deno.test("fake board: a reshape moves and resizes as one change", () => {
  const board = new FakeBoard(smallBoard());
  board.events().reshape([{ id: "note-days", x: 380, y: 60, w: 340, h: 260 }]);
  const block = board.block("note-days");
  assertEquals([block?.x, block?.y, block?.w, block?.h], [380, 60, 340, 260]);
});

Deno.test("fake board: adding a block selects it and opens it, as the controller does", () => {
  const board = new FakeBoard(smallBoard());
  const scene = recordingScene();
  board.attach(scene);
  board.events().create("note", { x: 100, y: 100 });
  const added = board.blocks().at(-1);
  assertEquals(added?.id, "b-story-1");
  assertEquals(added?.parent, "frame-trip");
  assertEquals(board.selection, ["b-story-1"]);
  assertEquals(scene.selections.at(-1), ["b-story-1"]);
  assertEquals(board.editing, "b-story-1");
  // A frame opens its name for editing too, all of it selected, named Frame 1.
  board.events().create("frame", { x: 3_000, y: 3_000 });
  assertEquals(board.editing, "b-story-2");
  assertEquals(board.block("b-story-2")?.title, "Frame 1");
});

Deno.test("fake board: connecting needs two different blocks that exist", () => {
  const board = new FakeBoard(smallBoard());
  const events = board.events();
  events.connect("note-days", "note-budget");
  assertEquals(board.connectors().length, 2);
  events.connect("note-days", "note-days");
  events.connect("note-days", "missing");
  assertEquals(board.connectors().length, 2);
  assertEquals(
    board.log().filter((event) => event.kind === "refused").length,
    2,
  );
});

Deno.test("fake board: a refused change applies nothing and puts the drawing back", () => {
  const board = new FakeBoard(smallBoard());
  const scene = recordingScene();
  board.attach(scene);
  const before = board.blocks();
  const done = board.run([
    { command: "board.block.move", input: { id: "note-days", x: 1, y: 1 } },
    { command: "board.block.move", input: { id: "missing", x: 1, y: 1 } },
  ]);
  assertEquals(done, false);
  assertEquals(board.blocks(), before);
  assertEquals(scene.patches.length, 0);
  assertEquals(scene.cleared(), 1);
  assertEquals(board.run([]), true);
});

Deno.test("fake board: every hostile input is refused, never thrown, never stored", async () => {
  const draft = draftOf(smallBoard().blocks);
  // Numbers that are not finite, sizes that are not sizes, prototype names and odd values.
  await expectPrototypeUntouched(() => {
    // A move or resize with a number that is not finite is refused with the reason.
    for (
      const number of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))
    ) {
      const move = {
        command: "board.block.move",
        input: { id: "note-days", x: number, y: 0 },
      };
      assertEquals(applyCommand(draft, move), "not a position");
      const size = { id: "note-days", w: number, h: 10 };
      assertEquals(
        applyCommand(draft, { command: "board.block.resize", input: size }),
        "not a size",
      );
    }
    // A size of zero or less is not a size.
    for (const size of [0, -1]) {
      const input = { id: "note-days", w: size, h: 10 };
      assertEquals(
        applyCommand(draft, { command: "board.block.resize", input }),
        "not a size",
      );
    }
    // Prototype names are neither commands nor block ids.
    for (const word of PROTOTYPE_WORDS) {
      assert(
        applyCommand(draft, { command: word, input: {} }) !== undefined,
        word,
      );
      const move = {
        command: "board.block.move",
        input: { id: word, x: 1, y: 1 },
      };
      assertEquals(applyCommand(draft, move), "no such block", word);
    }
    for (const value of VALUE_EDGES) {
      assert(
        applyCommand(draft, {
          command: "board.block.add",
          input: { block: value },
        }),
      );
    }
  });
  assertEquals(draft.changedBlocks.size, 0);
});

Deno.test("fake board: an add checks its id, kind, place, size and frame", () => {
  const draft = draftOf(smallBoard().blocks);
  const add = (block: Record<string, unknown>) =>
    applyCommand(draft, { command: "board.block.add", input: { block } });
  const good = {
    id: "new",
    kind: "note",
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    title: "Hi",
  };
  assertEquals(add({ ...good, id: "note-days" }), "not a new id");
  assertEquals(add({ ...good, id: "" }), "not a new id");
  assertEquals(add({ ...good, kind: "__proto__" }), "not a kind of block");
  assertEquals(add({ ...good, w: 0 }), "not a place and size");
  assertEquals(add({ ...good, parent: "note-days" }), "not a frame");
  assertEquals(add({ ...good, id: "__proto__" }), undefined);
  assertEquals(draft.blocks.get("__proto__")?.title, "Hi");
  assertEquals(add({ ...good, id: "plain", title: 7 }), undefined);
  assertEquals(draft.blocks.get("plain")?.title, "");
});

Deno.test("fake board: a reparent goes only into a frame, never into itself", () => {
  const draft = draftOf([
    ...smallBoard().blocks,
    { ...present(smallBoard().blocks[0]), id: "frame-other" },
  ]);
  const reparent = (id: string, parent: unknown) =>
    applyCommand(draft, {
      command: "board.block.reparent",
      input: { id, parent },
    });
  assertEquals(reparent("note-days", "note-plan"), "not a frame");
  assertEquals(reparent("frame-other", "frame-other"), "not a frame");
  assertEquals(reparent("note-days", 42), "not a frame");
  assertEquals(reparent("note-days", "frame-other"), undefined);
  assertEquals(draft.blocks.get("note-days")?.parent, "frame-other");
  assertEquals(reparent("note-days", null), undefined);
});

Deno.test("fake board: a create at a place that is not finite is refused", () => {
  const board = new FakeBoard(smallBoard());
  board.events().create("note", { x: Number.NaN, y: 0 });
  // A kind the types forbid, as a hostile caller could hand over.
  const events = board.events();
  Reflect.apply(events.create, events, ["__proto__", { x: 0, y: 0 }]);
  assertEquals(board.blocks().length, smallBoard().blocks.length);
  assertEquals(
    board.log().filter((event) => event.kind === "refused").length,
    2,
  );
});

Deno.test("fake board: selection, camera, tool, pointer and menus are kept for play functions", () => {
  const board = new FakeBoard(smallBoard());
  const events = board.events();
  events.select(["note-days"]);
  events.camera({ x: 1, y: 2, zoom: 0.5 });
  events.tool("hand", false);
  events.pointer({ x: 3, y: 4 });
  events.contextMenu({ x: 5, y: 6 }, undefined);
  events.edit("note-plan", { x: 10, y: 20 });
  assertEquals(board.selection, ["note-days"]);
  assertEquals(board.camera, { x: 1, y: 2, zoom: 0.5 });
  assertEquals(board.tool, "hand");
  assertEquals(board.pointer, { x: 3, y: 4 });
  assertEquals(board.editing, "note-plan");
  assertEquals(board.log().map((event) => event.kind), [
    "select",
    "tool",
    "contextMenu",
    "edit",
  ]);
  events.pointer(null);
  assertEquals(board.pointer, null);
});

Deno.test("fake board: a select of unknown blocks keeps only the known ones", () => {
  const board = new FakeBoard(smallBoard());
  const scene = recordingScene();
  board.attach(scene);
  board.select(["note-days", "missing", "__proto__"]);
  assertEquals(board.selection, ["note-days"]);
  assertEquals(scene.selections, [["note-days"]]);
});

Deno.test("fake board: the log keeps only its newest entries", () => {
  const board = new FakeBoard(smallBoard());
  const events = board.events();
  for (let i = 0; i < MAX_LOG_ENTRIES + 50; i++) {
    events.edit(`id-${i}`, { x: 0, y: 0 });
  }
  const log = board.log();
  assertEquals(log.length, MAX_LOG_ENTRIES);
  assertEquals(log.at(-1), { kind: "edit", id: `id-${MAX_LOG_ENTRIES + 49}` });
});

Deno.test("fake board: with no scene attached, changes still apply", () => {
  const board = new FakeBoard(smallBoard());
  board.attach(null);
  board.events().move([{ id: "note-days", x: 0, y: 0 }]);
  assertEquals(board.block("note-days")?.x, 0);
});

Deno.test("fake board: its limits are the core's own", () => {
  // Copied so the story bundle never loads the CRDT library; held equal here.
  assertEquals(CORE_LIMITS.maxCoordinate, MAX_COORDINATE);
  assertEquals(CORE_LIMITS.maxSize, MAX_SIZE);
  assertEquals(CORE_LIMITS.itemId.source, ITEM_ID.source);
});

Deno.test("fake board: places and sizes past the core's limits are refused, as the core does", () => {
  const draft = draftOf(smallBoard().blocks);
  const move = (x: number) =>
    applyCommand(draft, {
      command: "board.block.move",
      input: { id: "note-days", x, y: 0 },
    });
  const resize = (w: number) =>
    applyCommand(draft, {
      command: "board.block.resize",
      input: { id: "note-days", w, h: 10 },
    });
  assertEquals(move(MAX_COORDINATE), undefined);
  assertEquals(move(-MAX_COORDINATE), undefined);
  assertEquals(move(MAX_COORDINATE + 1), "not a position");
  assertEquals(move(Number.MAX_VALUE), "not a position");
  assertEquals(resize(1), undefined);
  assertEquals(resize(MAX_SIZE), undefined);
  assertEquals(resize(0.5), "not a size");
  assertEquals(resize(MAX_SIZE + 1), "not a size");
  const board = new FakeBoard(smallBoard());
  board.events().create("note", { x: 1e308, y: 0 });
  assertEquals(board.blocks().length, smallBoard().blocks.length);
});

Deno.test("fake board: ids the core refuses are refused for blocks and connectors", () => {
  const draft = draftOf(smallBoard().blocks);
  const good = { kind: "note", x: 0, y: 0, w: 10, h: 10 };
  // Each id is refused whether it names a block or a connector, and nothing is stored.
  for (
    const id of [
      "a b",
      "\u0430dmin",
      "x".repeat(65),
      "<script>",
      "../outside",
      7,
    ]
  ) {
    const block = { ...good, id };
    assertEquals(
      applyCommand(draft, { command: "board.block.add", input: { block } }),
      "not a new id",
      String(id),
    );
    const connector = { id, from: "note-days", to: "note-plan" };
    assertEquals(
      applyCommand(draft, { command: "board.connector.add", input: connector }),
      "not a new id",
      String(id),
    );
  }
  assertEquals(draft.changedBlocks.size + draft.changedConnectors.size, 0);
});

Deno.test("fake board: frames never end up holding each other, at any depth", () => {
  const frame = present(smallBoard().blocks[0]);
  const board = new FakeBoard({
    blocks: [
      { ...frame, id: "frame-a" },
      { ...frame, id: "frame-b", parent: "frame-a" },
      { ...frame, id: "frame-c", parent: "frame-b" },
    ],
    connectors: [],
    results: [],
  });
  const reparent = (id: string, parent: string) => ({
    command: "board.block.reparent",
    input: { id, parent },
  });
  // c sits in b, which sits in a: a may not go into c, nor into b.
  assertEquals(board.run([reparent("frame-a", "frame-c")]), false);
  assertEquals(board.run([reparent("frame-a", "frame-b")]), false);
  // Two steps of one change that would make a loop are refused together.
  const loose = new FakeBoard({
    blocks: [{ ...frame, id: "frame-a" }, { ...frame, id: "frame-b" }],
    connectors: [],
    results: [],
  });
  assertEquals(
    loose.run([reparent("frame-a", "frame-b"), reparent("frame-b", "frame-a")]),
    false,
  );
  assertEquals(loose.blocks().map((block) => block.parent), [null, null]);
});

Deno.test("fake board: a parent chain that is already broken ends the walk", () => {
  const frame = present(smallBoard().blocks[0]);
  // Two frames that already hold each other (a broken board) and a chain past the depth limit.
  const blocks = new Map<string, SceneBlock>([
    ["frame-a", { ...frame, id: "frame-a", parent: "frame-b" }],
    ["frame-b", { ...frame, id: "frame-b", parent: "frame-a" }],
  ]);
  assertEquals(parentRefusal(blocks, "note", "frame-a"), "frames in a loop");
  const chain = new Map<string, SceneBlock>();
  for (let index = 0; index < 100; index++) {
    const parent = index === 0 ? null : `frame-${index - 1}`;
    chain.set(`frame-${index}`, { ...frame, id: `frame-${index}`, parent });
  }
  assertEquals(parentRefusal(chain, "note", "frame-99"), "frames in a loop");
  assertEquals(parentRefusal(chain, "note", "frame-10"), undefined);
  assertEquals(parentRefusal(chain, "frame-10", "frame-10"), "not a frame");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(parentRefusal(chain, "note", word), "not a frame", word);
  }
  assertEquals(parentRefusal(new Map(), "note", undefined), "not a frame");
});

Deno.test("fake board: board.block.style restyles every block as the core does, all or none", () => {
  const board = new FakeBoard(stylesBoard());
  const style = (ids: unknown, patch: unknown) => [{
    command: "board.block.style",
    input: { ids, patch },
  }];
  assert(
    board.remote(style(["style-plain", "style-sticky-pink"], { fill: "pink" })),
  );
  assertEquals(board.block("style-plain")?.style, { fill: "pink" });
  assertEquals(board.block("style-sticky-pink")?.style, { fill: "pink" });
  // A sticky takes no board color outside its sixteen, so the whole change is refused.
  assert(
    !board.remote(
      style(["style-plain", "style-sticky-pink"], { fill: "white" }),
    ),
  );
  assertEquals(board.block("style-plain")?.style, { fill: "pink" });
  // A reset takes the field away; a hex code is stored in its one form.
  assert(board.remote(style(["style-plain"], { fill: null, border: "#ABC" })));
  assertEquals(board.block("style-plain")?.style, { border: "#aabbcc" });
  const refused: readonly [unknown, unknown][] = [
    [[], { fill: "pink" }],
    [["style-plain", "style-plain"], { fill: "pink" }],
    [["missing"], { fill: "pink" }],
    [["style-plain"], { fill: "rgb(1,2,3)" }],
    [["style-plain"], { cornerRadius: 4 }],
    [["style-plain"], JSON.parse('{"__proto__": "pink"}')],
    [["style-plain"], "pink"],
    ["style-plain", { fill: "pink" }],
  ];
  for (const [ids, patch] of refused) {
    assert(!board.remote(style(ids, patch)), JSON.stringify([ids, patch]));
  }
  assertEquals(board.block("style-plain")?.style, { border: "#aabbcc" });
});

Deno.test("fake board: a styled board's every block carries a style", () => {
  const board = styledGeneratedBoard(50);
  assertEquals(board.blocks.length, 50);
  assert(board.blocks.every((block) => Object.keys(block.style).length > 0));
  // Every tenth block a filled frame (#215), whose results are dropped with it.
  const frames = board.blocks.filter((block) => block.kind === "frame");
  assertEquals(frames.length, 5);
  assertEquals(frames[0]?.style, { fill: "light_blue", fillOpacity: 0.5 });
  assert(
    !board.results.some((result) => frames.some((frame) => frame.id === result.block)),
  );
  assertEquals(
    styledGeneratedBoard(10_000).blocks.filter((block) => block.kind === "frame").length,
    1_000,
  );
  assertEquals(
    stylesBoard().blocks.find((block) => block.id === "style-plain")?.style,
    {},
  );
});

Deno.test("fake board: a duplicate and a paste plan as the core does and name the copies", () => {
  const board = new FakeBoard(copiesBoard());
  board.attach(recordingScene());
  const created = board.runForCreated([{
    command: "board.block.duplicate",
    input: { blocks: ["frame-plan"] },
  }]);
  assertEquals(created?.length, 1);
  const copy = board.block(created?.[0] ?? "");
  assertEquals([copy?.x, copy?.y, copy?.title], [680, 0, "Plan"]);
  assertEquals(
    board.blocks().filter((block) => block.parent === copy?.id).length,
    2,
  );
  assertEquals(board.connectors().length, 2);
  // The copy undone takes its connector with it.
  board.history("undo");
  assertEquals([board.blocks().length, board.connectors().length], [4, 1]);
  // A paste of a fragment from outside, centered on a point; one from a newer version is refused.
  const fragment = {
    format: "notorious.fragment",
    vault: 3,
    version: 1,
    origin: { board: null, bounds: { x: 0, y: 0, w: 200, h: 160 } },
    blocks: [{
      id: "x",
      kind: "sticky",
      x: 0,
      y: 0,
      w: 200,
      h: 160,
      title: "",
      text: "Pasted",
      parent: null,
      collapsed: false,
      style: {},
    }],
    connectors: [],
  };
  const pasted = board.runForCreated([{
    command: "board.blocks.paste",
    input: { fragment, at: { x: 2000, y: 2000 } },
  }]);
  assertEquals(board.block(pasted?.[0] ?? "")?.x, 1900);
  const refused = board.runForCreated([{
    command: "board.blocks.paste",
    input: { fragment: { ...fragment, version: FRAGMENT_VERSION + 1 } },
  }]);
  assertEquals(refused, null);
});
