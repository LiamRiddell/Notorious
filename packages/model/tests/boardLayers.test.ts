/**
 * @module
 * Layers on a board (#135, ADR-0134): the board's layers from the bottom up with Default always
 * among them, a block naming its layer by id and a block in a frame or a group on its outermost
 * holder's layer. The refusals (a name another layer reads as, hidden characters, a bad key,
 * Default hidden, locked or removed, a 201st layer), a layer removed reading its blocks as on
 * Default and back on it with the layer, two replicas removing a layer while one moves a block onto
 * it, prototype words, a board never given a layer keeping its bytes, and 200 layers over 10,000
 * blocks read quickly. The parts: `layersOfBlocks`, `drawOrder` by layer, the locked layer rule,
 * the JSON Canvas and Markdown exports, and a copy keeping its layer only where the board has it.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type BoardOperation,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  type Layer,
  MAX_LAYERS,
} from "@notorious/protocol";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  layerLockRefusal,
  type LayerLookup,
  layersOfBlocks,
} from "../module.ts";
import { drawOrder } from "../blocks.ts";
import { copyOperations, fragmentOf, plainFragmentSource } from "../fragment.ts";

/**
 * A layer named `name` with key `z`, shown and unlocked unless said.
 */
function layer(id: string, name: string, z: string, flags: Partial<Layer> = {}): Layer {
  return { id, name, z, hidden: false, locked: false, ...flags };
}

/**
 * A board with stickies s1 and s2, frame f holding note n, and the layers Back (below Default
 * once Default is moved up), Notes and Top.
 */
function layered(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Plan" });
  board.addBlock({ id: "s2", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Ship" });
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 400, w: 600, h: 400 });
  board.addBlock({ id: "n", kind: "note", x: 20, y: 440, w: 320, h: 180, parent: "f" });
  board.setLayer(layer("notes", "Notes", "V1"));
  board.setLayer(layer("top", "Top", "V2"));
  board.commit();
  return board;
}

/**
 * The problem a board edit is refused with.
 */
function refusal(run: () => void): string {
  return assertThrows(run, BoardError).problem;
}

Deno.test("layers: Default always, from the bottom up, and a block on the layer it names", () => {
  const plain = Board.create();
  assertEquals(plain.layers(), [DEFAULT_LAYER]);
  assertEquals(plain.layerOf("missing"), undefined);
  const board = layered();
  assertEquals(board.layers().map((one) => one.name), ["Default", "Notes", "Top"]);
  assertEquals(board.layerOf("s1")?.id, DEFAULT_LAYER_ID);
  board.setBlockLayer("s1", "notes");
  assertEquals([board.block("s1")?.layer, board.layerOf("s1")?.name], ["notes", "Notes"]);
  assertEquals(board.blocks().get("s1")?.layer, "notes");
  // Default named, or null, takes the key away: a block on Default stores nothing.
  board.setBlockLayer("s1", DEFAULT_LAYER_ID);
  assertEquals([board.block("s1")?.layer, board.storedLayerOf("s1")], [undefined, null]);
  board.setBlockLayer("s1", "top");
  board.setBlockLayer("s1", null);
  assertEquals(board.storedLayerOf("s1"), null);
  // Default renamed and moved above Notes reads so, still shown and unlocked.
  board.setLayer(layer(DEFAULT_LAYER_ID, "Base", "V1V"));
  assertEquals(board.layers().map((one) => one.name), ["Notes", "Base", "Top"]);
});

Deno.test("layers: a block in a frame is on its outermost holder's layer, whatever it names", () => {
  const board = layered();
  board.setBlockLayer("n", "top");
  assertEquals(board.layerOf("n")?.id, DEFAULT_LAYER_ID, "the frame is on Default");
  board.setBlockLayer("f", "notes");
  assertEquals([board.layerOf("f")?.id, board.layerOf("n")?.id], ["notes", "notes"]);
  assertEquals(board.outermostOf("n"), "f");
  // Taken out of the frame, the note is on the layer it names.
  board.setParent("n", null);
  assertEquals(board.layerOf("n")?.id, "top");
});

Deno.test("layers: names, keys, Default and the count are refused by name", () => {
  const board = layered();
  for (const name of ["NOTES", "Nоtes", "Ｎｏｔｅｓ"]) {
    assertEquals(refusal(() => board.setLayer(layer("x", name, "W1"))), "exists", name);
  }
  // The layer itself may keep its name in another case.
  board.setLayer(layer("notes", "NOTES", "V1"));
  for (const name of ["", " Notes", "No​tes", "‮ston", "x".repeat(101)]) {
    assertEquals(refusal(() => board.setLayer(layer("x", name, "W1"))), "bad_text", name);
  }
  assertEquals(refusal(() => board.setLayer(layer("x", "Ok", "not a key"))), "bad_z");
  for (const flags of [{ hidden: true }, { locked: true }]) {
    const problem = refusal(() => board.setLayer(layer(DEFAULT_LAYER_ID, "Default", "", flags)));
    assertEquals(problem, "bad_layer");
  }
  assertEquals(refusal(() => board.removeLayer(DEFAULT_LAYER_ID)), "bad_layer");
  assertEquals(refusal(() => board.removeLayer("nope")), "missing");
  assertEquals(refusal(() => board.setBlockLayer("s1", "nope")), "missing");
  assertEquals(refusal(() => board.setBlockLayer("nope", "notes")), "missing");
  assertEquals(refusal(() => board.setBlockLayer("s1", "bad id!")), "bad_id");
  // A block added naming a layer the board lacks keeps the id, which reads as Default.
  board.addBlock({ id: "s9", kind: "sticky", x: 0, y: 0, w: 9, h: 9, layer: "gone" });
  assertEquals([board.block("s9")?.layer, board.layerOf("s9")?.id], ["gone", DEFAULT_LAYER_ID]);
  assertEquals(refusal(() => board.addBlock({ ...base("s8"), layer: "bad id!" })), "bad_id");
});

/**
 * A plain sticky's fields.
 */
function base(id: string) {
  return { id, kind: "sticky" as const, x: 0, y: 0, w: 9, h: 9 };
}

Deno.test("layers: a board holds MAX_LAYERS, Default counted, and a 201st is refused", () => {
  const board = Board.create();
  for (let index = 1; index < MAX_LAYERS; index++) {
    board.setLayer(layer(`l${index}`, `Layer ${index}`, `V${index % 10}${index}`));
  }
  assertEquals(board.layers().length, MAX_LAYERS);
  assertEquals(refusal(() => board.setLayer(layer("extra", "Extra", "W1"))), "bad_layer");
  // An existing layer can still be changed at the limit.
  board.setLayer(layer("l1", "First", "V11", { hidden: true }));
  assertEquals(board.layer("l1")?.hidden, true);
});

Deno.test("layers: a layer removed puts its blocks on Default, and back with it", () => {
  const board = layered();
  board.setBlockLayer("s1", "notes");
  board.setBlockLayer("s2", "notes");
  const notes = board.layer("notes");
  assert(notes !== undefined);
  board.removeLayer("notes");
  assertEquals([board.layerOf("s1")?.id, board.layerOf("s2")?.id], ["default", "default"]);
  assertEquals(board.storedLayerOf("s1"), "notes", "the block still names it");
  board.setLayer(notes);
  assertEquals([board.layerOf("s1")?.id, board.layerOf("s2")?.id], ["notes", "notes"]);
});

Deno.test("layers: one replica removes a layer while another moves a block onto it", () => {
  const first = layered();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.removeLayer("notes");
  first.commit();
  second.setBlockLayer("s1", "notes");
  second.setLayer(layer("later", "Later", "W1"));
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.layerOf("s1")?.id, DEFAULT_LAYER_ID);
  assertEquals(second.layerOf("s1")?.id, DEFAULT_LAYER_ID);
  assertEquals(first.layers(), second.layers());
  assertEquals(first.layers().map((one) => one.name), ["Default", "Top", "Later"]);
});

Deno.test("layers: two replicas adding past the limit keep the same lowest ones", () => {
  const first = Board.create();
  // One short of the limit, Default counted, so each replica may add one.
  for (let index = 1; index < MAX_LAYERS - 1; index++) {
    first.setLayer(layer(`l${index}`, `Layer ${index}`, `V${index}`));
  }
  first.commit();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.setLayer(layer("a", "A", "W1"));
  first.commit();
  second.setLayer(layer("b", "B", "W2"));
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.layers(), second.layers());
  assertEquals(first.layers().length, MAX_LAYERS);
  // The highest is left out on both, and Default stays.
  assertEquals(first.layers().some((one) => one.id === "b"), false);
  assertEquals(first.layers()[0]?.id, DEFAULT_LAYER_ID);
});

Deno.test("hostile: prototype words as layer ids and names are ordinary layers", async () => {
  await expectPrototypeUntouched(() => {
    const board = layered();
    for (const [index, word] of PROTOTYPE_WORDS.entries()) {
      board.setLayer(layer(word, `${word} ${index}`, `W${index}`, { locked: index % 2 === 0 }));
      board.setBlockLayer("s1", word);
      assertEquals(board.layerOf("s1")?.id, word);
    }
    board.setLayer(layer("p", "__proto__", "X1"));
    assertEquals(board.layer("p")?.name, "__proto__");
    assertEquals(board.layer("__proto__")?.id, "__proto__");
  });
});

Deno.test("layers: a board never given one keeps its bytes; 200 layers on 10,000 blocks read fast", () => {
  const plain = Board.create();
  const before = plain.document.exportSnapshot().length;
  assertEquals([plain.layers().length, plain.layer("x"), plain.layer(DEFAULT_LAYER_ID)?.name], [
    1,
    undefined,
    "Default",
  ]);
  assertEquals(plain.document.exportSnapshot().length, before, "reading made no root");
  const layers = [DEFAULT_LAYER];
  for (let index = 1; index < MAX_LAYERS; index++) {
    layers.push(layer(`l${index}`, `Layer ${index}`, `V${String(index).padStart(3, "0")}`));
  }
  // Work is counted, not timed: a wall-clock limit fails on a loaded machine. Every read of a
  // block's parent is one step up a chain, so linear work is at most two steps per block.
  let parentReads = 0;
  const blocks = Array.from({ length: 10_000 }, (_, index) => {
    const parent = index % 10 === 0 ? null : `b${index - (index % 10)}`;
    return {
      id: `b${index}`,
      get parent(): string | null {
        parentReads++;
        return parent;
      },
      layer: `l${index % MAX_LAYERS}`,
    };
  });
  const found = layersOfBlocks(blocks, layers);
  assert(
    parentReads <= 2 * blocks.length,
    `linear work on 10,000 blocks, read ${parentReads} steps`,
  );
  // Each block is on its group's head's layer.
  assertEquals(found.get("b15")?.id, "l10");
  assertEquals(found.get("b0")?.id, DEFAULT_LAYER_ID, "l0 is no layer: Default");
});

Deno.test("layersOfBlocks: a missing holder, a loop and an unknown layer", () => {
  const layers = [DEFAULT_LAYER, layer("a", "A", "V1")];
  const found = layersOfBlocks([
    { id: "x", parent: "missing", layer: "a" },
    { id: "y", parent: "z", layer: "a" },
    { id: "z", parent: "y" },
    { id: "w", parent: null, layer: "gone" },
    { id: "v", parent: null },
  ], layers);
  assertEquals(found.get("x")?.id, "a", "a holder not among the blocks is no holder");
  assertEquals(found.get("w")?.id, DEFAULT_LAYER_ID);
  assertEquals(found.get("v")?.id, DEFAULT_LAYER_ID);
  // A loop answers each block from what it names, and never hangs.
  assert(found.has("y") && found.has("z"));
  assertEquals(layersOfBlocks([], layers).size, 0);
});

Deno.test("drawOrder: layer by layer from the bottom, then the frame rule and keys", () => {
  const blocks = [
    { id: "card-top", kind: "sticky", z: "V1", parent: null },
    { id: "frame-top", kind: "frame", z: "V9", parent: null },
    { id: "card-low", kind: "sticky", z: "Z9", parent: null },
    { id: "frame-low", kind: "frame", z: "V1", parent: null },
  ];
  const rank = (id: string) => (id.endsWith("top") ? 1 : 0);
  assertEquals(drawOrder(blocks, rank), ["frame-low", "card-low", "frame-top", "card-top"]);
  assertEquals(drawOrder(blocks), ["frame-low", "frame-top", "card-top", "card-low"]);
  assertEquals(drawOrder([], rank), []);
});

/**
 * A layer lookup over fixed answers.
 */
function lookupOf(layers: readonly Layer[], on: Record<string, string>): LayerLookup {
  const byId = new Map(layers.map((one) => [one.id, one]));
  return {
    layerOf: (id) => (Object.hasOwn(on, id) ? byId.get(on[id] ?? "") : undefined),
    layer: (id) => byId.get(id ?? DEFAULT_LAYER_ID),
  };
}

Deno.test("layerLockRefusal: a change on a locked layer, and a block put on one", () => {
  const layers = [
    DEFAULT_LAYER,
    layer("open", "Open", "V1"),
    layer("shut", "Shut", "V2", {
      locked: true,
    }),
  ];
  const lookup = lookupOf(layers, { a: "open", b: "shut", f: "shut", d: DEFAULT_LAYER_ID });
  const refused = (operation: BoardOperation) => layerLockRefusal(operation, 0, lookup)?.code;
  assertEquals(refused({ action: "move", id: "b", x: 1, y: 1 }), "locked_block");
  assertEquals(refused({ action: "remove", id: "b" }), "locked_block");
  assertEquals(refused({ action: "move", id: "a", x: 1, y: 1 }), undefined);
  assertEquals(refused({ action: "blockLayer", id: "a", layer: "shut" }), "locked_block");
  assertEquals(refused({ action: "blockLayer", id: "b", layer: null }), "locked_block");
  assertEquals(refused({ action: "blockLayer", id: "a", layer: null }), undefined);
  assertEquals(refused({ action: "parent", id: "a", parent: "f" }), "locked_block");
  assertEquals(refused({ action: "parent", id: "a", parent: null }), undefined);
  const sticky = { id: "new", kind: "sticky" as const, x: 0, y: 0, w: 9, h: 9 };
  assertEquals(refused({ action: "add", block: { ...sticky, layer: "shut" } }), "locked_block");
  assertEquals(refused({ action: "add", block: { ...sticky, parent: "f" } }), "locked_block");
  assertEquals(refused({ action: "add", block: sticky }), undefined);
  // The layers' own edits never are, so a locked layer can be unlocked or removed.
  const shut = layers[2];
  assert(shut !== undefined);
  assertEquals(refused({ action: "layer", layer: { ...shut, locked: false } }), undefined);
  assertEquals(refused({ action: "layerRemove", id: "shut" }), undefined);
  // A connector to a block on a locked layer is drawn, as to a locked block.
  assertEquals(refused({ action: "connect", id: "c", from: "b", to: "a" }), undefined);
  const message = layerLockRefusal({ action: "title", id: "b", title: "x" }, 2, lookup)?.message;
  assertEquals(
    message,
    "Block b is on the locked layer Shut. Unlock the layer to change what is on it (edit 3)",
  );
});

Deno.test("exports: JSON Canvas names each block's layer and draws layer by layer", () => {
  const board = layered();
  board.setBlockLayer("s1", "top");
  board.setBlockLayer("f", "notes");
  board.setLayer(layer("notes", "Notes", "V1", { hidden: true }));
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
    layers: board.layers(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const nodes: { id: string; notoriousLayer?: string }[] = file.nodes;
  assertEquals(nodes.map((node) => node.id), ["s2", "f", "n", "s1"]);
  assertEquals(nodes.map((node) => node.notoriousLayer), [undefined, "Notes", "Notes", "Top"]);
  // Without the layers every block is on Default and named none.
  const { layers: _layers, ...unlayered } = exported;
  const plain = JSON.parse(boardToJsonCanvas(unlayered));
  assertEquals(plain.nodes.some((node: object) => Object.hasOwn(node, "notoriousLayer")), false);
});

Deno.test("exports: Markdown heads each layer from the top when blocks are on several", () => {
  // Text blocks share one Markdown file, which is what a layer heading divides; a sticky is a
  // file of its own.
  const board = layered();
  board.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 900, w: 200, h: 40, text: "Low" });
  board.addBlock({ id: "t2", kind: "textBlock", x: 0, y: 1000, w: 200, h: 40, text: "High" });
  board.setBlockLayer("t2", "top");
  board.setLayer(layer("top", "#1 <b>Top</b>  layer", "V2", { hidden: true }));
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
    layers: board.layers(),
  };
  const text = boardToMarkdown(exported).map((file) => file.text).join("\n");
  const top = text.indexOf("## \\#1 <b>Top</b> layer (hidden)");
  const base = text.indexOf("## Default");
  assert(top >= 0 && base > top, text);
  assert(text.indexOf("High") > top && text.indexOf("Low") > base, text);
  // On one layer, no heading is written.
  board.setBlockLayer("t2", null);
  const single = boardToMarkdown({ ...exported, blocks: [...board.blocks().values()] });
  assertEquals(single.some((file) => file.text.includes("## ")), false);
});

Deno.test("copies: a copy names its layer, kept only on a board that has it", () => {
  const board = layered();
  board.setBlockLayer("s1", "notes");
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  assertEquals(made.fragment.blocks[0]?.layer, "notes");
  let next = 0;
  const placement = (has: boolean) => ({
    dx: 10,
    dy: 10,
    frameFor: () => null,
    newId: (prefix: "b" | "c") => `${prefix}${next++}`,
    hasLayer: () => has,
  });
  const kept = copyOperations(made.fragment, placement(true));
  const dropped = copyOperations(made.fragment, placement(false));
  assert(kept.ok && dropped.ok);
  const layerOf = (operation: BoardOperation | undefined) =>
    operation?.action === "add" ? operation.block.layer : "not an add";
  assertEquals(layerOf(kept.operations[0]), "notes");
  assertEquals(layerOf(dropped.operations[0]), undefined);
});
