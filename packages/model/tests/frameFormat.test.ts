/**
 * @module
 * Frame formats in the model (ADR-0090): a frame's preset, hidden content and clipping as the
 * board stores, reads and refuses them, the preset sizes, a resize that makes a preset frame
 * custom, the schema step that brought them, two replicas setting them at once, a fragment and a
 * copy carrying them, the history reading them, and JSON Canvas and Markdown exporting hidden
 * content whole.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { FRAME_PRESETS, readPreset } from "@notorious/protocol";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import { FRAME_PRESET_SIZES, keepsPreset } from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with a frame f holding a note n, and a sticky s outside it.
 */
function framed(): Board {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 720, h: 460, title: "Plan" });
  board.addBlock({
    id: "n",
    kind: "note",
    x: 40,
    y: 40,
    w: 320,
    h: 180,
    text: "Secret",
    parent: "f",
  });
  board.addBlock({ id: "s", kind: "sticky", x: 900, y: 0, w: 220, h: 200 });
  board.commit();
  return board;
}

/**
 * Frame f's format as the board reads it.
 */
function format(board: Board): unknown[] {
  const frame = board.block("f");
  return [frame?.preset, frame?.contentHidden, frame?.clip];
}

Deno.test("frame format: each preset has one size, and the table matches the flyout's", () => {
  // The flyout's order, then each preset's size from the one table (ADR-0090).
  assertEquals(FRAME_PRESETS, [
    "custom",
    "a4",
    "letter",
    "ratio_16_9",
    "ratio_4_3",
    "ratio_1_1",
    "mobile",
    "tablet",
    "desktop",
  ]);
  assertEquals(
    FRAME_PRESETS.map((
      preset,
    ) => [preset, FRAME_PRESET_SIZES[preset].w, FRAME_PRESET_SIZES[preset].h]),
    [
      ["custom", 720, 460],
      ["a4", 794, 1123],
      ["letter", 816, 1056],
      ["ratio_16_9", 1280, 720],
      ["ratio_4_3", 1024, 768],
      ["ratio_1_1", 1080, 1080],
      ["mobile", 390, 844],
      ["tablet", 834, 1194],
      ["desktop", 1440, 1024],
    ],
  );
  assert(Object.isFrozen(FRAME_PRESET_SIZES) && Object.isFrozen(FRAME_PRESET_SIZES.a4));
});

Deno.test("frame format: a new frame is custom, shown and not clipped, and stores none of it", () => {
  const board = framed();
  assertEquals(format(board), ["custom", false, false]);
  const stored = loroOf(board.document).getMap("blocks").get("f");
  assert(stored instanceof LoroMap);
  const keys = [...stored.keys()];
  assertEquals(keys.filter((key) => ["preset", "contentHidden", "clip"].includes(key)), []);
  // Every other kind reads none of the three.
  for (const id of ["n", "s"]) {
    const block = board.block(id);
    assertEquals([block?.preset, block?.contentHidden, block?.clip], [
      undefined,
      undefined,
      undefined,
    ]);
  }
});

Deno.test("frame format: a frame added or set with options reads them back, defaults as no key", () => {
  const board = Board.create();
  board.addBlock({
    id: "f",
    kind: "frame",
    x: 0,
    y: 0,
    w: 794,
    h: 1123,
    preset: "a4",
    contentHidden: true,
    clip: true,
  });
  assertEquals(format(board), ["a4", true, true]);
  board.setFrameOptions("f", { contentHidden: false });
  assertEquals(format(board), ["a4", false, true], "a field left out stays as it is");
  board.setFrameOptions("f", { preset: "custom", clip: false });
  assertEquals(format(board), ["custom", false, false]);
  assertEquals(board.fieldOf("f", "preset"), null);
  assertEquals(board.fieldOf("f", "clip"), null);
  board.setFrameOptions("f", {});
  assertEquals(format(board), ["custom", false, false], "an empty set changes nothing");
});

Deno.test("frame format: a resize keeping a preset's proportions keeps it; any other makes it custom", () => {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 1280, h: 720, preset: "ratio_16_9" });
  board.resizeBlock("f", 640, 360);
  assertEquals(board.block("f")?.preset, "ratio_16_9");
  // Rounded to whole units, as a handle with Shift leaves it.
  board.resizeBlock("f", 641, 361);
  assertEquals(board.block("f")?.preset, "ratio_16_9");
  board.resizeBlock("f", 641, 400);
  assertEquals(board.block("f")?.preset, "custom");
  assertEquals(board.fieldOf("f", "preset"), null);
  // A note's resize knows nothing of presets.
  board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  board.resizeBlock("n", 100, 100);
  assertEquals(board.block("n")?.preset, undefined);
  assertEquals(keepsPreset("custom", 1, 1_000_000), true);
  assertEquals(keepsPreset("ratio_1_1", 500, 500), true);
  assertEquals(keepsPreset("ratio_1_1", 500, 510), false);
  assertEquals(keepsPreset("a4", 794 / 2, 1123 / 2), true);
});

Deno.test("frame format: a preset this build does not list reads custom and is kept", () => {
  const board = framed();
  const map = loroOf(board.document).getMap("blocks").get("f");
  assert(map instanceof LoroMap);
  map.set("preset", "slides");
  board.commit();
  assertEquals(board.block("f")?.preset, "custom");
  // A resize does not rewrite what this build cannot read.
  board.resizeBlock("f", 100, 900);
  assertEquals(board.fieldOf("f", "preset"), "slides");
  assertEquals(readPreset("slides"), "custom");
  assertEquals(readPreset("__proto__"), "custom");
});

Deno.test("hostile: preset look-alikes, flags as text and options on other kinds are refused by name", () => {
  const board = framed();
  const looks: unknown[] = [
    "A4",
    "a4 ",
    " a4",
    "а4",
    "16:9",
    "ratio-16-9",
    "Custom",
    "",
    ...PROTOTYPE_WORDS,
    ...VALUE_EDGES,
  ];
  for (const preset of looks) {
    if (preset === undefined) continue;
    const error = assertThrows(
      () => Reflect.apply(board.setFrameOptions, board, ["f", { preset }]),
      BoardError,
    );
    assertEquals(error.problem, "bad_block", typeof preset);
  }
  // A flag is true or false, never text or a number that looks like one.
  for (const flag of ["true", "false", 1, 0, null, {}, []]) {
    for (const field of ["contentHidden", "clip"]) {
      const error = assertThrows(
        () => Reflect.apply(board.setFrameOptions, board, ["f", { [field]: flag }]),
        BoardError,
      );
      assertEquals(error.problem, "bad_number", `${field} ${JSON.stringify(flag)}`);
    }
  }
  // Every other kind refuses all three, from a set and from an add.
  for (const id of ["n", "s"]) {
    const error = assertThrows(() => board.setFrameOptions(id, { clip: true }), BoardError);
    assertEquals(error.problem, "bad_block");
    assertEquals(error.message.endsWith("has no frame options"), true, error.message);
  }
  const added = assertThrows(
    () => board.addBlock({ id: "x", kind: "note", x: 0, y: 0, w: 1, h: 1, preset: "a4" }),
    BoardError,
  );
  assertEquals([added.problem, added.message], [
    "bad_block",
    "preset: a note has no frame options",
  ]);
  assertEquals(board.hasBlock("x"), false, "a refused block leaves nothing behind");
  // What is not on the board is missing, prototype words included.
  const gone = assertThrows(() => board.setFrameOptions("gone", { clip: true }), BoardError);
  assertEquals(gone.problem, "missing");
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => board.setFrameOptions(word, { clip: true }), BoardError);
  }
  assertEquals(format(board), ["custom", false, false]);
  assertEquals(Object.hasOwn(Object.prototype, "preset"), false);
});

Deno.test("frame format: two replicas setting different options at once both keep their change", () => {
  const first = framed();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.setFrameOptions("f", { contentHidden: true });
  first.commit();
  second.setFrameOptions("f", { preset: "a4", clip: true });
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(format(first), ["a4", true, true]);
  assertEquals(format(second), format(first));
  // The same field set both ways at once settles on one value everywhere.
  first.setFrameOptions("f", { clip: false });
  first.commit();
  second.setFrameOptions("f", { clip: true });
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(format(second), format(first));
});

Deno.test("frame format: a fragment and its copy keep the frame's format", () => {
  const board = framed();
  board.setFrameOptions("f", { preset: "a4", contentHidden: true, clip: true });
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["f"],
    null,
  );
  assert(made.ok);
  const frame = made.fragment.blocks.find((block) => block.id === "f");
  assertEquals([frame?.preset, frame?.contentHidden, frame?.clip], ["a4", true, true]);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  let next = 0;
  const copied = copyOperations(read.fragment, {
    dx: 10,
    dy: 10,
    newId: (letter) => `${letter}${next++}`,
    frameFor: () => null,
  });
  assert(copied.ok);
  const target = Board.create();
  for (const operation of copied.operations) {
    if (operation.action === "add") target.addBlock(operation.block);
  }
  const copy = [...target.blocks().values()].find((block) => block.kind === "frame");
  assertEquals([copy?.preset, copy?.contentHidden, copy?.clip], ["a4", true, true]);
  // A fragment with no frame format still reads.
  const plain = framed();
  const old = fragmentOf(
    plainFragmentSource([...plain.blocks().values()], []),
    ["f"],
    null,
  );
  assert(old.ok);
  const blocks = old.fragment.blocks.map(({ preset: _p, contentHidden: _h, clip: _c, ...rest }) =>
    rest
  );
  assert(readFragment({ ...old.fragment, blocks }).ok);
});

Deno.test("hostile: a fragment's note with frame options, or a preset that is none, is refused", () => {
  const board = framed();
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], []),
    ["f"],
    null,
  );
  assert(made.ok);
  const withNote = made.fragment.blocks.map((block) =>
    block.kind === "note" ? { ...block, clip: true } : block
  );
  const note = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks: withNote })));
  assert(!note.ok);
  assertEquals(note.code, "bad_block");
  for (const preset of ["A4", "__proto__", "slides", 4]) {
    const blocks = made.fragment.blocks.map((block) =>
      block.kind === "frame" ? { ...block, preset } : block
    );
    const read = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks })));
    assert(!read.ok, String(preset));
    assertEquals(read.code, "invalid", String(preset));
  }
});

Deno.test("frame format: exports write hidden content whole, and JSON Canvas keeps the format", () => {
  const board = framed();
  board.setFrameOptions("f", { preset: "letter", contentHidden: true, clip: true });
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const group = file.nodes.find((node: { id: string }) => node.id === "f");
  assertEquals(group.notoriousFrame, { preset: "letter", contentHidden: true, clip: true });
  // Hiding is a presentation aid: the hidden note is in both exports.
  assert(file.nodes.some((node: { id: string; text?: string }) => node.text?.includes("Secret")));
  const markdown = boardToMarkdown(exported);
  assert(markdown.some((written) => written.text.includes("Secret")));
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const frame = imported.blocks.find((block) => block.kind === "frame");
  assertEquals([frame?.preset, frame?.contentHidden, frame?.clip], ["letter", true, true]);
  // A default frame writes nothing new, so files from before formats are unchanged.
  const plain = JSON.parse(
    boardToJsonCanvas({ ...exported, blocks: [...framed().blocks().values()] }),
  );
  assertEquals(Object.hasOwn(plain.nodes[0], "notoriousFrame"), false);
  // What other tools or hostile files write there reads as the default.
  for (const value of [...PROTOTYPE_WORDS, "a4", 7, null, [], { preset: "A4", clip: "true" }]) {
    group.notoriousFrame = value;
    const read = importJsonCanvas(JSON.stringify(file));
    assert(read.ok);
    const again = read.blocks.find((block) => block.kind === "frame");
    assertEquals([again?.preset, again?.contentHidden, again?.clip], [
      undefined,
      undefined,
      undefined,
    ]);
  }
  assertEquals(Object.hasOwn(Object.prototype, "preset"), false);
});

Deno.test("frame format: an untitled frame exports as Untitled frame and reads back with no name (#1791)", () => {
  const board = Board.create();
  board.addBlock({ id: "u", kind: "frame", x: 0, y: 0, w: 720, h: 460, title: "" });
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  assertEquals(file.nodes[0].label, "Untitled frame");
  const read = importJsonCanvas(JSON.stringify(file));
  assert(read.ok);
  assertEquals(read.blocks.find((block) => block.kind === "frame")?.title, "");
  // Another name is kept as it is, even one that only looks like the word.
  for (const name of ["Plan", "untitled frame", "Untitled frames"]) {
    file.nodes[0].label = name;
    const named = importJsonCanvas(JSON.stringify(file));
    assert(named.ok);
    assertEquals(named.blocks.find((block) => block.kind === "frame")?.title, name);
  }
  // Prototype names read as ordinary names, and touch no prototype.
  for (const name of PROTOTYPE_WORDS) {
    file.nodes[0].label = name;
    const named = importJsonCanvas(JSON.stringify(file));
    assert(named.ok);
  }
  assertEquals(Object.hasOwn(Object.prototype, "title"), false);
});
