/**
 * @module
 * The selection commands (#50, ADR-0101), planned against a real board as the board actor plans
 * an agent's: setting, adding, removing, clearing and selecting all, with a frame scope; ids the
 * board does not have or a frame hides left out and reported; an id named twice counted once;
 * prototype names finding nothing; more ids than presence carries refused by name; a scope that is
 * not a frame refused.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { BLOCK_DEFINITIONS, defineBlock, type Stamp, STAMPS } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import {
  boardSelectionSource,
  CommandError,
  createRegistry,
  FILTER_KINDS,
  InputError,
  kindCounts,
  MAX_SELECTION_IDS,
  NOTHING_ELSE,
  NOTHING_TO_MATCH,
  pluralOf,
  type SelectionPlan,
} from "../module.ts";

const REGISTRY = createRegistry();

/**
 * A stand-in for the stamp's definition, the stamps plugin's model part (ADR-0368), joined as the
 * app's composition joins the plugin's: no text, its stamp held in its style.
 */
const STAND_IN_STAMP = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "stamp",
  noun: { bare: "stamp", indefinite: "a stamp", plural: "stamps" },
  fields: { title: "none", body: false, collapsible: false, target: false, stamp: true },
  style: { stamp: { type: "choice", group: "block", choices: STAMPS, default: "thumbs_up" } },
});
assertEquals(
  joinModelParts([{
    plugin: "stamps",
    release: "0.15.0",
    version: 1,
    blockKinds: ["stamp"],
    commands: { names: [], prefixes: [] },
    kinds: [STAND_IN_STAMP],
    migrations: [],
  }]),
  [],
);

/**
 * Runs a selection command by name against `board`, from the selection `current`, its input read
 * through the command's own schema as every runner reads it.
 */
function run(
  board: Board,
  name: string,
  input: unknown,
  current: readonly string[] = [],
): SelectionPlan {
  const command = REGISTRY.selection(name);
  assert(command !== undefined, `${name} is a selection command`);
  return command.select(command.input.read(input, "input"), boardSelectionSource(board), current);
}

/**
 * A board with a frame holding a note and a hidden frame, a locked sticky, a free note and
 * connectors: one between two shown notes, one into the hidden frame only.
 */
function sampleBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 800, h: 600 });
  board.addBlock({ id: "n1", kind: "note", x: 10, y: 20, w: 320, h: 120, parent: "f1" });
  board.addBlock({ id: "f2", kind: "frame", x: 400, y: 20, w: 300, h: 300, parent: "f1" });
  board.addBlock({ id: "n2", kind: "note", x: 410, y: 40, w: 100, h: 100, parent: "f2" });
  board.addBlock({ id: "n3", kind: "note", x: 420, y: 160, w: 100, h: 100, parent: "f2" });
  board.setFrameOptions("f2", { contentHidden: true });
  board.addBlock({ id: "s1", kind: "sticky", x: 900, y: 0, w: 200, h: 200 });
  board.setLocked("s1", true, null);
  board.addBlock({ id: "n4", kind: "note", x: 900, y: 400, w: 320, h: 120 });
  board.addConnector("c1", "n1", "n4", "");
  board.addConnector("c2", "n2", "n3", "");
  board.commit();
  return board;
}

Deno.test("selection: every selection command is registered, with a key for Select all", () => {
  const names = REGISTRY.list().filter((command) => command.kind === "selection")
    .map((command) => command.name);
  assertEquals([...names].sort(), [
    "board.presence.release",
    "board.presence.summon",
    "board.selection.add",
    "board.selection.all",
    "board.selection.area",
    "board.selection.children",
    "board.selection.clear",
    "board.selection.filter",
    "board.selection.invert",
    "board.selection.lasso",
    "board.selection.nearest",
    "board.selection.next",
    "board.selection.parent",
    "board.selection.previous",
    "board.selection.remove",
    "board.selection.set",
    "board.selection.similar",
    "board.selection.walk",
  ]);
  for (const name of names) assertEquals(REGISTRY.get(name)?.effect, "read", name);
  assertEquals(REGISTRY.get("board.selection.all")?.keys, [{ keys: "Ctrl+A", when: "board" }]);
  assertEquals(REGISTRY.get("board.selection.invert")?.keys, [
    { keys: "Ctrl+Shift+A", when: "board" },
  ]);
  // The old view command is gone, so Ctrl+A means one thing.
  assertEquals(REGISTRY.get("app.selection.all"), undefined);
  assertEquals(REGISTRY.selection("board.block.move"), undefined);
  assertEquals(REGISTRY.selection("__proto__"), undefined);
});

Deno.test("selection: set selects exactly the ids shown, in order, each once", () => {
  const board = sampleBoard();
  assertEquals(run(board, "board.selection.set", { ids: ["n4", "n1", "c1", "n4"] }), {
    selection: ["n4", "n1", "c1"],
    dropped: [],
    note: null,
  });
  // A locked block is selected when named, as a click selects it.
  assertEquals(run(board, "board.selection.set", { ids: ["s1"] }).selection, ["s1"]);
  assertEquals(run(board, "board.selection.set", { ids: [] }).selection, []);
});

Deno.test("selection: ids not on the board, hidden or prototype names are left out and reported", () => {
  const board = sampleBoard();
  const plan = run(board, "board.selection.set", {
    ids: ["n1", "gone", "n2", "c2", ...PROTOTYPE_WORDS, "gone"],
  });
  assertEquals(plan.selection, ["n1"]);
  assertEquals(plan.dropped, ["gone", "n2", "c2", ...PROTOTYPE_WORDS]);
});

Deno.test("selection: add keeps the selection and appends; remove takes ids out", () => {
  const board = sampleBoard();
  const added = run(board, "board.selection.add", { ids: ["n4", "n1", "nope"] }, ["n1", "gone"]);
  // What left the board since is no longer selected.
  assertEquals(added, { selection: ["n1", "n4"], dropped: ["nope"], note: null });
  const removed = run(board, "board.selection.remove", { ids: ["n1", "nope", "n1"] }, [
    "n1",
    "n4",
    "c1",
  ]);
  assertEquals(removed, { selection: ["n4", "c1"], dropped: ["nope"], note: null });
  assertEquals(run(board, "board.selection.remove", { ids: ["n4"] }, []).selection, []);
});

Deno.test("selection: clear empties the selection", () => {
  const board = sampleBoard();
  assertEquals(run(board, "board.selection.clear", {}, ["n1", "c1"]).selection, []);
  assertEquals(run(board, "board.selection.clear", {}).selection, []);
});

Deno.test("selection: all leaves out locked and hidden blocks and hidden connectors", () => {
  const board = sampleBoard();
  assertEquals([...run(board, "board.selection.all", {}, ["s1"]).selection].sort(), [
    "c1",
    "f1",
    "f2",
    "n1",
    "n4",
  ]);
  assertEquals(run(Board.create(), "board.selection.all", {}).selection, []);
});

Deno.test("selection: all within a frame takes what it holds at any depth", () => {
  const board = sampleBoard();
  board.setFrameOptions("f2", { contentHidden: false });
  board.commit();
  assertEquals([...run(board, "board.selection.all", { scope: "f1" }).selection].sort(), [
    "c2",
    "f2",
    "n1",
    "n2",
    "n3",
  ]);
  // A frame hiding what it holds has nothing to select, and says so.
  board.setFrameOptions("f2", { contentHidden: true });
  board.commit();
  const hidden = run(board, "board.selection.all", { scope: "f2" });
  assertEquals(hidden.selection, []);
  assert(hidden.note !== null);
});

Deno.test("selection: a scope that is not a frame, or not on the board, is refused by name", () => {
  const board = sampleBoard();
  const notFrame = assertThrows(
    () => run(board, "board.selection.all", { scope: "n4" }),
    CommandError,
  );
  assertEquals(notFrame.reason, "invalid");
  assert(notFrame.message.includes("n4"));
  assertEquals(
    assertThrows(() => run(board, "board.selection.all", { scope: "c1" }), CommandError).reason,
    "invalid",
  );
  for (const scope of ["gone", ...PROTOTYPE_WORDS]) {
    const missing = assertThrows(
      () => run(board, "board.selection.all", { scope }),
      CommandError,
    );
    assertEquals(missing.reason, "missing", scope);
  }
});

Deno.test("selection: more ids than presence carries, or malformed ones, are refused by name", () => {
  const board = sampleBoard();
  const ids = Array.from({ length: MAX_SELECTION_IDS + 1 }, (_, at) => `b${at}`);
  const tooMany = assertThrows(() => run(board, "board.selection.set", { ids }), InputError);
  assert(tooMany.path.includes("ids"));
  const ten = Array.from({ length: 10_001 }, (_, at) => `b${at}`);
  assertThrows(() => run(board, "board.selection.add", { ids: ten }), InputError);
  // Exactly the limit is taken.
  const most = run(board, "board.selection.set", { ids: ids.slice(0, MAX_SELECTION_IDS) });
  assertEquals(most.dropped.length, MAX_SELECTION_IDS);
  for (const bad of ["", "a b", "n1​", "<script>", "x".repeat(65), 7, null]) {
    assertThrows(() => run(board, "board.selection.set", { ids: [bad] }), InputError);
  }
  assertThrows(() => run(board, "board.selection.set", {}), InputError);
  assertThrows(() => run(board, "board.selection.set", { ids: "n1" }), InputError);
  assertThrows(() => run(board, "board.selection.clear", { ids: [] }), InputError);
  assertThrows(() => run(board, "board.selection.all", { scope: 5 }), InputError);
});

Deno.test("selection: the board source reads one block at a time and lists every item", () => {
  const source = boardSelectionSource(sampleBoard());
  const n2 = source.item("n2");
  assertEquals({ ...n2, place: undefined, fill: undefined }, {
    id: "n2",
    kind: "note",
    locked: false,
    concealed: true,
    ends: [],
    place: undefined,
    fill: undefined,
  });
  // A block that takes a fill carries it as drawn (#61); a connector carries none.
  assertEquals(typeof n2?.fill, "string");
  assertEquals(source.item("c1")?.fill, undefined);
  // A block carries where it sits (#190); a connector does not.
  const place = n2?.place;
  assertEquals([place?.x, place?.y, place?.w, place?.h, place?.parent], [410, 40, 100, 100, "f2"]);
  assertEquals(typeof place?.z, "string");
  assertEquals(source.item("c2")?.place, undefined);
  assertEquals(source.item("c2")?.concealed, true);
  assertEquals(source.item("c1")?.ends, ["n1", "n4"]);
  assertEquals(source.item("__proto__"), undefined);
  assertEquals([...source.items()].map((item) => item.id).sort(), [
    "c1",
    "c2",
    "f1",
    "f2",
    "n1",
    "n2",
    "n3",
    "n4",
    "s1",
  ]);
  assertEquals(source.descendantsOf("f2"), ["n2", "n3"]);
});

Deno.test("selection: 10,000 blocks select all at once", () => {
  const board = Board.create();
  for (let at = 0; at < 10_000; at++) {
    board.addBlock({ id: `b${at}`, kind: "sticky", x: at, y: 0, w: 10, h: 10 });
  }
  board.commit();
  const plan = run(board, "board.selection.all", {});
  assertEquals(plan.selection.length, 10_000);
  assertEquals(run(board, "board.selection.clear", {}, plan.selection).selection, []);
});

Deno.test("selection: filter keeps the selected items of one kind, lines included", () => {
  const board = sampleBoard();
  const mixed = ["n1", "c1", "f1", "s1", "n4"];
  assertEquals(run(board, "board.selection.filter", { kind: "note" }, mixed), {
    selection: ["n1", "n4"],
    dropped: [],
    note: null,
  });
  assertEquals(run(board, "board.selection.filter", { kind: "connector" }, mixed).selection, [
    "c1",
  ]);
  assertEquals(run(board, "board.selection.filter", { kind: "sticky" }, mixed).selection, ["s1"]);
});

Deno.test("selection: filter by a kind the selection lacks keeps it and says so", () => {
  const board = sampleBoard();
  const kept = run(board, "board.selection.filter", { kind: "frame" }, ["n1", "gone"]);
  assertEquals(kept, {
    selection: ["n1"],
    dropped: [],
    note: "There are no frames in the selection",
  });
  // An empty selection stays empty.
  assertEquals(run(board, "board.selection.filter", { kind: "note" }).selection, []);
});

Deno.test("selection: filter keeps the blocks carrying a tag, whatever their kind (#231)", () => {
  const board = sampleBoard();
  board.addBlock({ id: "s2", kind: "sticky", x: 1200, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "s3", kind: "sticky", x: 1500, y: 0, w: 200, h: 200 });
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setBlockTag("s2", "t1", true);
  board.commit();
  const plan = run(board, "board.selection.filter", { tag: "t1" }, ["s2", "s3", "n4"]);
  assertEquals([plan.selection, plan.note], [["s2"], null]);
  // A tag nothing selected carries leaves the selection, saying so.
  const none = run(board, "board.selection.filter", { tag: "t1" }, ["s3", "n4"]);
  assertEquals(none.selection, ["s3", "n4"]);
  assert(none.note !== null);
  // A tag removed since reads as carried by nothing.
  board.removeTag("t1");
  board.commit();
  assertEquals(run(board, "board.selection.filter", { tag: "t1" }, ["s2"]).selection, ["s2"]);
  // A kind and a tag at once, a tag that is no id, and prototype words are refused by shape.
  for (const input of [{ kind: "note", tag: "t1" }, { tag: "t 1" }, { tag: "" }, { tag: 3 }]) {
    assertThrows(() => run(board, "board.selection.filter", input, ["s2"]), InputError);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(run(board, "board.selection.filter", { tag: word }, ["s2"]).selection, ["s2"]);
  }
});

Deno.test("selection: filter refuses a kind that is not one, by name", () => {
  const board = sampleBoard();
  for (const kind of ["hologram", "Note", "note ", "nоte", "", ...PROTOTYPE_WORDS, 3, null]) {
    const refused = assertThrows(
      () => run(board, "board.selection.filter", { kind }, ["n1"]),
      InputError,
    );
    assert(refused.path.includes("kind"), String(kind));
  }
  assertThrows(() => run(board, "board.selection.filter", {}), InputError);
});

Deno.test("selection: kind counts follow the protocol's order, lines last", () => {
  const source = boardSelectionSource(sampleBoard());
  assertEquals(
    kindCounts(source, ["c1", "n4", "s1", "n1", "f1", "gone", "n2", "n1"]),
    [
      { kind: "note", count: 2 },
      { kind: "sticky", count: 1 },
      { kind: "frame", count: 1 },
      { kind: "connector", count: 1 },
    ],
  );
  assertEquals(FILTER_KINDS.at(-1), "connector");
  assertEquals(kindCounts(source, []), []);
  assertEquals(pluralOf("sticky"), "stickies");
  assertEquals(pluralOf("connector"), "lines");
  assertEquals(pluralOf("__proto__"), "blocks");
});

Deno.test("selection: filter 10,000 selected blocks down to one kind", () => {
  const board = Board.create();
  const ids: string[] = [];
  for (let at = 0; at < 10_000; at++) {
    board.addBlock({
      id: `b${at}`,
      kind: at % 2 === 0 ? "sticky" : "note",
      x: at,
      y: 0,
      w: 10,
      h: 10,
    });
    ids.push(`b${at}`);
  }
  board.commit();
  const plan = run(board, "board.selection.filter", { kind: "sticky" }, ids);
  assertEquals(plan.selection.length, 5_000);
  assertEquals(plan.selection[0], "b0");
});

Deno.test("selection: area takes what a marquee would, touch or precise, never locked or hidden", () => {
  const board = sampleBoard();
  board.setFrameOptions("f2", { contentHidden: false });
  board.commit();
  // A rectangle round n1 (10..330 by 20..140) and over part of f1, not holding f1 whole.
  const around = { x: 0, y: 10, w: 340, h: 140 };
  const touch = run(board, "board.selection.area", { ...around, mode: "touch" });
  assertEquals([...touch.selection].sort(), ["n1"]);
  // A rectangle holding all of f1 takes it and what it holds, but never the locked sticky.
  const all = run(board, "board.selection.area", {
    x: -10,
    y: -10,
    w: 1_300,
    h: 1_000,
    mode: "touch",
  });
  assertEquals([...all.selection].sort(), ["c1", "c2", "f1", "f2", "n1", "n2", "n3", "n4"]);
  // Precise over n1 by two units only takes nothing; holding 95 percent takes it.
  const sliver = run(board, "board.selection.area", { x: 0, y: 0, w: 12, h: 22, mode: "precise" });
  assertEquals(sliver.selection, []);
  const most = run(board, "board.selection.area", { x: 26, y: 0, w: 400, h: 400, mode: "precise" });
  assert(most.selection.includes("n1"), most.selection.join());
});

Deno.test("selection: area adds with add, and an area of no size keeps the selection", () => {
  const board = sampleBoard();
  const added = run(
    board,
    "board.selection.area",
    { x: 890, y: 390, w: 400, h: 200, mode: "touch", add: true },
    ["n1"],
  );
  assertEquals(added.selection, ["n1", "n4"]);
  const none = run(board, "board.selection.area", { x: 5, y: 5, w: 0, h: 0, mode: "precise" }, [
    "n1",
  ]);
  assertEquals(none.selection, ["n1"]);
  assert(none.note !== null);
});

Deno.test("selection: area refuses sizes and modes that are not ones, by name", () => {
  const board = sampleBoard();
  const good = { x: 0, y: 0, w: 10, h: 10, mode: "touch" };
  const bad: [string, unknown][] = [
    ["x", NaN],
    ["y", Infinity],
    ["w", -1],
    ["h", -Infinity],
    ["w", 3e9],
    ["x", "0"],
    ["mode", "fuzzy"],
    ["mode", "Precise"],
    ["mode", "__proto__"],
    ["add", "yes"],
  ];
  for (const [field, value] of bad) {
    const refused = assertThrows(
      () => run(board, "board.selection.area", { ...good, [field]: value }),
      InputError,
    );
    assert(refused.path.includes(field), `${field} ${String(value)}`);
  }
  assertThrows(() => run(board, "board.selection.area", { x: 0, y: 0, w: 1, h: 1 }), InputError);
});

/**
 * A board with a frame holding two notes, a locked sticky and a nested frame holding a note, a
 * connector between the two notes, one leaving the frame, and two free notes.
 */
function frameBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 900, h: 600 });
  board.addBlock({ id: "a", kind: "note", x: 10, y: 10, w: 100, h: 100, parent: "f1" });
  board.addBlock({ id: "b", kind: "note", x: 200, y: 10, w: 100, h: 100, parent: "f1" });
  board.addBlock({ id: "s", kind: "sticky", x: 400, y: 10, w: 100, h: 100, parent: "f1" });
  board.setLocked("s", true, null);
  board.addBlock({ id: "f2", kind: "frame", x: 10, y: 200, w: 400, h: 300, parent: "f1" });
  board.addBlock({ id: "d", kind: "note", x: 20, y: 220, w: 100, h: 100, parent: "f2" });
  board.addBlock({ id: "x", kind: "note", x: 1000, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "y", kind: "note", x: 1000, y: 200, w: 100, h: 100 });
  board.addConnector("ab", "a", "b", "");
  board.addConnector("ax", "a", "x", "");
  board.commit();
  return board;
}

/**
 * The plan's selection sorted, for comparing sets.
 */
function sorted(plan: SelectionPlan): string[] {
  return [...plan.selection].sort();
}

Deno.test("select all: inside a frame, its direct children first, then the whole board", () => {
  const board = frameBoard();
  // One note in the frame: the frame's own blocks and the line between them, not the nested note.
  const first = run(board, "board.selection.all", {}, ["a"]);
  assertEquals(sorted(first), ["a", "ab", "b", "f2"]);
  // Pressed again, the whole board, locked blocks left out.
  assertEquals(sorted(run(board, "board.selection.all", {}, first.selection)), [
    "a",
    "ab",
    "ax",
    "b",
    "d",
    "f1",
    "f2",
    "x",
    "y",
  ]);
  // The nested frame's one note is all it holds, so a press there takes the board.
  assertEquals(sorted(run(board, "board.selection.all", {}, ["d"])).length, 9);
});

Deno.test("select all: the board for nothing, the top level, two frames or whole", () => {
  const board = frameBoard();
  const everything = sorted(run(board, "board.selection.all", {}));
  assertEquals(everything, ["a", "ab", "ax", "b", "d", "f1", "f2", "x", "y"]);
  assertEquals(sorted(run(board, "board.selection.all", {}, ["x"])), everything);
  // A selection across the frame and its nested frame falls back to the board.
  assertEquals(sorted(run(board, "board.selection.all", {}, ["a", "d"])), everything);
  // `whole` takes the board whatever is selected.
  assertEquals(sorted(run(board, "board.selection.all", { whole: true }, ["a"])), everything);
  // A connector alone says nothing of a frame; a selection of gone ids neither.
  assertEquals(sorted(run(board, "board.selection.all", {}, ["ab"])), everything);
  assertEquals(
    sorted(run(board, "board.selection.all", {}, ["gone", ...PROTOTYPE_WORDS])),
    everything,
  );
  assertThrows(() => run(board, "board.selection.all", { whole: "yes" }), InputError);
});

Deno.test("select all: a frame whose only child is locked or hidden selects the board", () => {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 400, h: 400 });
  board.addBlock({ id: "a", kind: "note", x: 10, y: 10, w: 100, h: 100, parent: "f" });
  board.addBlock({ id: "z", kind: "note", x: 900, y: 0, w: 100, h: 100 });
  board.commit();
  // The frame's one child is already selected, so a press takes the board.
  assertEquals(sorted(run(board, "board.selection.all", {}, ["a"])), ["a", "f", "z"]);
});

Deno.test("select inverse: the others in the same place, or every other thing", () => {
  const board = frameBoard();
  // In the frame: its other blocks and the lines between them, the locked sticky left out.
  assertEquals(sorted(run(board, "board.selection.invert", {}, ["a"])), ["b", "f2"]);
  // A line counts only when both its blocks are taken.
  assertEquals(sorted(run(board, "board.selection.invert", {}, ["b", "f2"])), ["a"]);
  // At the top of the board: the other top-level blocks.
  assertEquals(sorted(run(board, "board.selection.invert", {}, ["x"])), ["f1", "y"]);
  // Nothing selected: everything; across two places: everything not selected.
  assertEquals(sorted(run(board, "board.selection.invert", {})), [
    "a",
    "ab",
    "ax",
    "b",
    "d",
    "f1",
    "f2",
    "x",
    "y",
  ]);
  assertEquals(sorted(run(board, "board.selection.invert", {}, ["a", "x"])), [
    "ab",
    "ax",
    "b",
    "d",
    "f1",
    "f2",
    "y",
  ]);
});

Deno.test("select inverse: nothing left says so; hostile ids are passed over", () => {
  const board = frameBoard();
  const all = run(board, "board.selection.invert", {}, ["d"]);
  assertEquals(all.selection, []);
  assertEquals(all.note, NOTHING_ELSE);
  const hostile = run(board, "board.selection.invert", {}, [...PROTOTYPE_WORDS, "x"]);
  assertEquals(sorted(hostile), ["f1", "y"]);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("select all and inverse: 10,000 blocks in a frame, one walk of the board each", () => {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 100_000, h: 100_000 });
  for (let at = 0; at < 10_000; at++) {
    board.addBlock({ id: `n${at}`, kind: "note", x: at * 10, y: 0, w: 8, h: 8, parent: "f" });
  }
  board.commit();
  const started = performance.now();
  assertEquals(run(board, "board.selection.all", {}, ["n5"]).selection.length, 10_000);
  assertEquals(run(board, "board.selection.invert", {}, ["n5"]).selection.length, 9_999);
  // One walk of the board each: well under two seconds even on a busy machine.
  assertFasterThan(performance.now() - started, 2_000, "one walk of the board each");
});

/**
 * A board for Select similar: a frame holding yellow and pink stickies, a note and a nested frame
 * holding a yellow sticky; a yellow sticky and a locked yellow sticky outside.
 */
function similarBoard(): Board {
  // Stickies are added by id, color and frame; the frame, the note and the nested frame by hand.
  const board = Board.create();
  const sticky = (id: string, fill: string, parent?: string) =>
    board.addBlock({
      id,
      kind: "sticky",
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      style: { fill },
      ...(parent === undefined ? {} : { parent }),
    });
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 2000, h: 2000 });
  sticky("y1", "yellow", "f");
  sticky("y2", "yellow", "f");
  sticky("p1", "pink", "f");
  board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 100, h: 100, parent: "f" });
  board.addBlock({ id: "g", kind: "frame", x: 0, y: 0, w: 500, h: 500, parent: "f" });
  sticky("y3", "yellow", "g");
  sticky("yo", "yellow");
  sticky("yl", "yellow");
  board.setLocked("yl", true, null);
  board.addConnector("c", "y1", "y2", "");
  board.commit();
  return board;
}

Deno.test("select similar: kind and color by default, inside the first block's frame", () => {
  const board = similarBoard();
  // A yellow sticky in the frame: the yellow stickies in it, the nested frame's included.
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["y1"])), ["y1", "y2", "y3"]);
  // By kind alone: every sticky in the frame.
  assertEquals(sorted(run(board, "board.selection.similar", { by: ["kind"] }, ["y1"])), [
    "p1",
    "y1",
    "y2",
    "y3",
  ]);
  // A top-level sticky looks across the board; the locked one is left out.
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["yo"])), [
    "y1",
    "y2",
    "y3",
    "yo",
  ]);
  // A selection of two colors matches either.
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["y1", "p1"])), [
    "p1",
    "y1",
    "y2",
    "y3",
  ]);
});

Deno.test("select similar: a stamp finds the stamps of its own stamp (#1310)", () => {
  const board = Board.create();
  const stamp = (id: string, name?: Stamp) =>
    board.addBlock({
      id,
      kind: "stamp",
      x: 0,
      y: 0,
      w: 48,
      h: 48,
      ...(name === undefined ? {} : { style: { stamp: name } }),
    });
  // Two thumbs up (one with no stamp stored, read as a thumbs up), two hearts and a star.
  stamp("t1");
  stamp("t2", "thumbs_up");
  stamp("h1", "heart");
  stamp("h2", "heart");
  stamp("s1", "star");
  board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["t1"])), ["t1", "t2"]);
  assertEquals(sorted(run(board, "board.selection.similar", { by: ["kind"] }, ["h2"])), [
    "h1",
    "h2",
  ]);
  // A selection of two stamps matches either; a note beside them matches the notes too.
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["h1", "s1"])), [
    "h1",
    "h2",
    "s1",
  ]);
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["s1", "n"])), ["n", "s1"]);
});

Deno.test("select similar: a frame matches the frames of its color; connectors never match", () => {
  const board = similarBoard();
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["g"])), ["g"]);
  assertEquals(sorted(run(board, "board.selection.similar", {}, ["c", "g"])), ["g"]);
  // By color alone, the nested frame matches what shares its fill in the outer frame: a new frame
  // is white (#1952), as a note is, and the yellow and pink stickies are not.
  assertEquals(sorted(run(board, "board.selection.similar", { by: ["color"] }, ["g"])), ["g", "n"]);
});

Deno.test("select similar: nothing selected is refused; hostile input is refused or passed over", () => {
  const board = similarBoard();
  const refused = assertThrows(() => run(board, "board.selection.similar", {}, []), CommandError);
  assertEquals(refused.message, NOTHING_TO_MATCH);
  assertThrows(() => run(board, "board.selection.similar", {}, ["c"]), CommandError);
  assertThrows(() => run(board, "board.selection.similar", {}, [...PROTOTYPE_WORDS]), CommandError);
  assertThrows(() => run(board, "board.selection.similar", { by: ["shape"] }, ["y1"]), InputError);
  assertThrows(
    () => run(board, "board.selection.similar", { by: ["kind", "color", "kind"] }, ["y1"]),
    InputError,
  );
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("select similar: 10,000 stickies in one walk of the board", () => {
  const board = Board.create();
  for (let at = 0; at < 10_000; at++) {
    board.addBlock({
      id: `s${at}`,
      kind: "sticky",
      x: at * 10,
      y: 0,
      w: 8,
      h: 8,
      style: { fill: at % 2 === 0 ? "yellow" : "pink" },
    });
  }
  board.commit();
  // One walk of the board, as Select all makes: well under two seconds even on a busy machine,
  // where a walk per block would take minutes.
  const started = performance.now();
  assertEquals(run(board, "board.selection.similar", {}, ["s0"]).selection.length, 5_000);
  assertFasterThan(performance.now() - started, 2_000, "one walk of the board");
});
