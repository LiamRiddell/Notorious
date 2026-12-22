/**
 * @module
 * The board link in the model (ADR-0072, #416): its definition, its `target` as the board
 * stores, reads and refuses it, two replicas re-pointing one card at once, a target resolved
 * against the vault in each state, the fragment carrying it, its exports and their reading
 * back, and an older build refusing a board that holds one by name.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  type Block,
  blockDefinition,
  Board,
  BOARD_COLOR_LIGHT,
  BOARD_LINK,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  exportCollection,
  type ExportedLink,
  exportLinks,
  FRAGMENT_VERSION,
  fragmentOf,
  HIDDEN_BOARD_TEXT,
  importJsonCanvas,
  isBoardId,
  LINK_STATES,
  NO_EXPORT_LINKS,
  NO_STYLE,
  NO_VAULT_BOARDS,
  readFragment,
  resolveLink,
  scopedVaultBoards,
  vaultBoardsOf,
} from "../module.ts";
import { plainFragmentSource } from "../fragment.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * Board ids, 26 characters of Crockford's base 32.
 */
const HOME = "01JB8Q00000000000000000HME";
const BUDGET = "01JB8Q00000000000000000BGT";
const FLIGHTS = "01JB8Q00000000000000000FTS";
const GONE = "01JB8Q00000000000000000GNE";

/**
 * Targets that are no board id: prototype words, the wrong length, lower case, letters base 32
 * leaves out, a Cyrillic look-alike, a zero-width space, script-shaped text and empty text.
 */
const BAD_TARGETS: readonly string[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  BUDGET.slice(1),
  `${BUDGET}0`,
  BUDGET.toLowerCase(),
  "01JB8Q00000000000000000OIL",
  "01JB8Q00000000000000000BGТ",
  `01JB8Q0000000000000000​BGT`,
  "<script>alert(1)</script>",
];

/**
 * A vault holding Home and Budget in the Plans project, and Flights in Recently deleted.
 */
const VAULT = vaultBoardsOf([
  { id: HOME, name: "Home", project: "Plans", deleted: false },
  { id: BUDGET, name: "Budget plan", project: "Plans", deleted: false },
  { id: FLIGHTS, name: "Flights", project: null, deleted: true },
]);

/**
 * A board link card to `target`.
 */
function card(target: string | undefined, extra: Partial<Block> = {}): Block {
  return {
    id: "l1",
    kind: "boardLink",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
    ...(target === undefined ? {} : { target }),
    ...extra,
  };
}

/**
 * A board holding one board link to `target`.
 */
function boardWithLink(target: string = BUDGET): Board {
  const board = Board.create();
  board.addBlock({ id: "l1", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target });
  board.commit();
  return board;
}

Deno.test("board link: the definition resizes freely from 200 by 140 and starts at 320 by 220", () => {
  assertEquals(BOARD_LINK.kind, "boardLink");
  assertEquals(BOARD_LINK.defaultSize, { w: 320, h: 220 });
  assertEquals(BOARD_LINK.minimumSize, { w: 200, h: 140 });
  assertEquals([BOARD_LINK.resize, BOARD_LINK.layer, BOARD_LINK.canContain], [
    "free",
    "card",
    false,
  ]);
  assertEquals(BOARD_LINK.fields, { title: "none", body: false, collapsible: false, target: true });
  // Its one style field is the frame's fill: the board palette, a custom color or none.
  assertEquals(Object.keys(BOARD_LINK.style), ["fill"]);
  assertEquals(BOARD_LINK.noun, {
    bare: "board link",
    indefinite: "a board link",
    plural: "board links",
  });
  assert(Object.isFrozen(BOARD_LINK.fields));
});

Deno.test("board link: a target is a vault id, checked by value", async () => {
  assert(isBoardId(BUDGET));
  await expectPrototypeUntouched(() => {
    for (const target of BAD_TARGETS) assert(!isBoardId(target), JSON.stringify(target));
    for (const value of VALUE_EDGES) assert(!isBoardId(value), typeof value);
  });
});

Deno.test("board link: the board stores the target, reads it back and re-points it", () => {
  const board = boardWithLink();
  assertEquals(board.block("l1")?.target, BUDGET);
  board.setTarget("l1", HOME);
  assertEquals(board.blocks().get("l1")?.target, HOME);
  // Null takes the target away, which is what an undo of a target never had sets.
  board.setTarget("l1", null);
  assertEquals(board.block("l1")?.target, undefined);
  // A link added without one is kept, and reads as missing.
  board.addBlock({ id: "l2", kind: "boardLink", x: 0, y: 0, w: 320, h: 220 });
  assertEquals(board.block("l2")?.target, undefined);
});

Deno.test("board link: a target is refused by name on the wrong kind or as no id", async () => {
  const board = boardWithLink();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  // Each refusal is bad_block with its message, and leaves the board as it was.
  const refused = (run: () => void, message: string) => {
    const error = assertThrows(run, BoardError);
    assertEquals(error.problem, "bad_block");
    assertEquals(error.message, message);
  };
  refused(() => board.setTarget("n1", BUDGET), "target: a note links to no board");
  refused(() => board.setTarget("n1", null), "target: a note links to no board");
  refused(
    () => board.addBlock({ id: "n2", kind: "sticky", x: 0, y: 0, w: 9, h: 9, target: BUDGET }),
    "target: a sticky links to no board",
  );
  assertEquals(board.block("n2"), undefined, "a refused block leaves nothing behind");
  await expectPrototypeUntouched(() => {
    for (const target of BAD_TARGETS) {
      const malformed = target;
      refused(
        () => board.setTarget("l1", malformed),
        "target: must be a board's 26 character document id",
      );
    }
  });
  assertEquals(board.block("l1")?.target, BUDGET, "the card keeps its target");
  assertThrows(() => board.setTarget("nothing", BUDGET), BoardError, "no block nothing");
});

Deno.test("board link: a stored target that is no id, or on another kind, reads as none", () => {
  const board = boardWithLink();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  const blocks = loroOf(board.document).getMap("blocks");
  const link = blocks.get("l1");
  const note = blocks.get("n1");
  assert(link instanceof LoroMap && note instanceof LoroMap);
  link.set("target", "__proto__");
  note.set("target", BUDGET);
  board.commit();
  assertEquals(board.block("l1")?.target, undefined);
  assertEquals(board.block("n1")?.target, undefined);
  assertEquals(resolveLink(board.block("l1")?.target, HOME, VAULT), { targetState: "missing" });
  // The stored value is never rewritten by a read.
  assertEquals(link.get("target"), "__proto__");
});

Deno.test("board link: two writers re-pointing one card at once agree", () => {
  const first = boardWithLink();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = Board.open(document);
  first.setTarget("l1", HOME);
  second.setTarget("l1", FLIGHTS);
  first.commit();
  second.commit();
  second.document.import(first.document.exportSince(null));
  first.document.import(second.document.exportSince(null));
  const target = first.block("l1")?.target;
  assertEquals(second.block("l1")?.target, target);
  assert(target === HOME || target === FLIGHTS, String(target));
});

Deno.test("board link: a target resolves against the vault in each state", () => {
  assertEquals([...LINK_STATES], ["ok", "deleted", "missing", "self", "hidden"]);
  assertEquals(resolveLink(BUDGET, HOME, VAULT), {
    targetState: "ok",
    targetName: "Budget plan",
    targetProject: "Plans",
  });
  assertEquals(resolveLink(FLIGHTS, HOME, VAULT), {
    targetState: "deleted",
    targetName: "Flights",
    targetProject: null,
  });
  assertEquals(resolveLink(GONE, HOME, VAULT), { targetState: "missing" });
  assertEquals(resolveLink(undefined, HOME, VAULT), { targetState: "missing" });
  assertEquals(resolveLink(HOME, HOME, VAULT), {
    targetState: "self",
    targetName: "Home",
    targetProject: "Plans",
  });
  // A card pasted from another vault names a board this vault does not hold.
  assertEquals(resolveLink(BUDGET, HOME, NO_VAULT_BOARDS), { targetState: "missing" });
});

Deno.test("board link: a board outside the reader's scope resolves hidden with nothing of it", async () => {
  // A reader allowed Home alone: Budget (held), Flights (deleted) and Gone (not held) all read the
  // same, so a card never tells whether the vault holds a board the reader may not see.
  const scoped = scopedVaultBoards(VAULT, (id) => id === HOME);
  for (const target of [BUDGET, FLIGHTS, GONE]) {
    assertEquals(resolveLink(target, HOME, scoped), { targetState: "hidden" }, target);
  }
  // The board a card is on is the reader's own: it reads self, and a board allowed reads as ever.
  assertEquals(resolveLink(HOME, HOME, scoped), {
    targetState: "self",
    targetName: "Home",
    targetProject: "Plans",
  });
  const both = scopedVaultBoards(VAULT, (id) => id === HOME || id === BUDGET);
  assertEquals(resolveLink(BUDGET, HOME, both), {
    targetState: "ok",
    targetName: "Budget plan",
    targetProject: "Plans",
  });
  assertEquals(both.board(FLIGHTS), undefined);
  assertEquals(both.hides?.(FLIGHTS), true);
  assertEquals(both.hides?.(BUDGET), false);
  // No target, and text that is no id, read missing whatever the scope: there is no board to hide.
  assertEquals(resolveLink(undefined, HOME, scoped), { targetState: "missing" });
  await expectPrototypeUntouched(() => {
    for (const word of BAD_TARGETS) {
      assertEquals(resolveLink(word, HOME, scoped), { targetState: "missing" }, word);
    }
  });
  // A reader with no scope leaves hides out and sees every board.
  assertEquals(VAULT.hides, undefined);
  assertEquals(resolveLink(BUDGET, HOME, NO_VAULT_BOARDS), { targetState: "missing" });
});

Deno.test("board link: a scoped reader's export says a hidden board is not available", () => {
  const scoped = scopedVaultBoards(VAULT, (id) => id === HOME);
  const links = exportLinks(scoped);
  assertEquals(links(BUDGET), { state: "hidden", name: null, canvas: null, markdown: null });
  assertEquals(links(GONE), links(BUDGET));
  const home = {
    name: "Home",
    id: HOME,
    blocks: [card(BUDGET)],
    connectors: [],
    results: new Map(),
  };
  const canvas = boardToJsonCanvas({ ...home, links });
  const markdown = boardToMarkdown({ ...home, links }, blockDefinition);
  const csv = BOARD_LINK.formats.csv;
  assert("row" in csv);
  const written = [canvas, JSON.stringify(markdown), JSON.stringify(csv.row(card(BUDGET), links))];
  for (const text of written) {
    assert(!text.includes("Budget plan"), text);
    assert(!text.includes("Plans"), text);
    assert(text.includes(HIDDEN_BOARD_TEXT), text);
  }
  assertEquals(JSON.parse(canvas).nodes[0].type, "text");
});

Deno.test("board link: a vault's boards are found by id only, never by an inherited name", async () => {
  await expectPrototypeUntouched(() => {
    const vault = vaultBoardsOf([
      { id: "__proto__", name: "Hostile", project: null, deleted: false },
      { id: BUDGET, name: "Old", project: null, deleted: true },
      { id: BUDGET, name: "Budget", project: "Plans", deleted: false },
    ]);
    for (const word of PROTOTYPE_WORDS.filter((word) => word !== "__proto__")) {
      assertEquals(vault.board(word), undefined, word);
    }
    // A board in the tree wins over the same id in Recently deleted.
    assertEquals(vault.board(BUDGET), { name: "Budget", project: "Plans", deleted: false });
    assertEquals(resolveLink("__proto__", HOME, vault), { targetState: "missing" });
  });
});

Deno.test("board link: a copy carries the target, and a fragment without one still reads", () => {
  const board = boardWithLink();
  const source = plainFragmentSource([...board.blocks().values()], []);
  const made = fragmentOf(source, ["l1"], HOME);
  assert(made.ok);
  assertEquals(made.fragment.version, FRAGMENT_VERSION);
  assertEquals(made.fragment.blocks[0]?.target, BUDGET);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.blocks[0]?.target, BUDGET);
  // A fragment with no board link reads as it was.
  const older = readFragment({ ...made.fragment, blocks: [] });
  assertEquals(older.ok, false, "a fragment still needs a block");
  const { z: _z, locked: _locked, lockedBy: _lockedBy, ...fields } = card(undefined);
  const note = { ...fields, kind: "note", id: "n1", text: "Trip" };
  assert(readFragment({ ...made.fragment, blocks: [note] }).ok);
});

Deno.test("board link: a fragment's target is refused on another kind or as no id", () => {
  const board = boardWithLink();
  const source = plainFragmentSource([...board.blocks().values()], []);
  const made = fragmentOf(source, ["l1"], HOME);
  assert(made.ok);
  const onNote = readFragment({
    ...made.fragment,
    blocks: [{ ...made.fragment.blocks[0], kind: "note" }],
  });
  assertEquals(onNote, {
    ok: false,
    code: "bad_block",
    message: "fragment.blocks[0].target: note links to no board",
  });
  for (const target of BAD_TARGETS) {
    const read = readFragment({
      ...made.fragment,
      blocks: [{ ...made.fragment.blocks[0], target }],
    });
    assertEquals(read.ok, false, JSON.stringify(target));
  }
});

Deno.test("board link: JSON Canvas writes a file node naming the board's canvas", () => {
  const links = exportLinks(VAULT);
  const write = BOARD_LINK.formats.jsonCanvas.write;
  assertEquals(write(card(BUDGET, { style: { fill: "light_blue" } }), [], links), {
    type: "file",
    file: "Budget plan.canvas",
    color: BOARD_COLOR_LIGHT.light_blue,
    notorious: { kind: "boardLink", style: { fill: "light_blue" }, target: BUDGET },
  });
  // A board that is gone is written as what the card shows, with its target kept.
  assertEquals(write(card(FLIGHTS), [], links), {
    type: "text",
    text: "This board was deleted (Flights)",
    notorious: { kind: "boardLink", style: {}, target: FLIGHTS },
  });
  assertEquals(write(card(GONE), [], links), {
    type: "text",
    text: `Board not found (${GONE})`,
    notorious: { kind: "boardLink", style: {}, target: GONE },
  });
  assertEquals(write(card(undefined), []), {
    type: "text",
    text: "Board not found",
    notorious: { kind: "boardLink", style: {} },
  });
});

Deno.test("board link: a node Notorious wrote reads back as the card, and no other does", () => {
  const place = { id: "l9", x: 1, y: 2, w: 300, h: 200 };
  const read = BOARD_LINK.formats.jsonCanvas.read;
  for (const target of [BUDGET, GONE]) {
    const node = BOARD_LINK.formats.jsonCanvas.write(card(target), [], exportLinks(VAULT));
    assertEquals(read(node, place), { ...place, kind: "boardLink", target });
  }
  // Another tool's file node, a note's node and a node with a hostile target are not cards.
  assertEquals(read({ type: "file", file: "Budget.canvas" }, place), null);
  assertEquals(read({ type: "text", text: "a" }, place), null);
  assertEquals(read({ type: "link", url: "https://example.com" }, place), null);
  for (const target of BAD_TARGETS) {
    const node = {
      type: "file" as const,
      file: "x.canvas",
      notorious: { kind: "boardLink" as const, style: {}, target },
    };
    assertEquals(read(node, place), null, JSON.stringify(target));
  }
});

Deno.test("board link: Markdown lists linked boards, names escaped and paths encoded", () => {
  const entry = BOARD_LINK.formats.markdown;
  assert("section" in entry);
  assertEquals(entry.section, "Linked boards");
  const links = (name: string): ExportedLink => ({
    state: "ok",
    name,
    canvas: `${name}.canvas`,
    markdown: `${name}.md`,
  });
  assertEquals(entry.entry(card(BUDGET), [], () => links("Budget")), "- [Budget](Budget.md)");
  assertEquals(
    entry.entry(card(BUDGET), [], () => links("Plan (v2) [draft]")),
    "- [Plan (v2) \\[draft\\]](Plan%20%28v2%29%20%5Bdraft%5D.md)",
  );
  // Markup in a name stays text: the label cannot end early, the address cannot change.
  assertEquals(
    entry.entry(card(BUDGET), [], () => links("](javascript:alert(1))")),
    "- [\\](javascript:alert(1))](%5D%28javascript%3Aalert%281%29%29.md)",
  );
  assertEquals(entry.entry(card(GONE), [], exportLinks(VAULT)), `- Board not found (${GONE})`);
  assertEquals(
    entry.entry(card(FLIGHTS), [], exportLinks(VAULT)),
    "- This board was deleted (Flights)",
  );
  const files = boardToMarkdown({
    name: "Home",
    blocks: [card(BUDGET), card(GONE, { id: "l2", y: 300 })],
    connectors: [],
    results: new Map(),
    links: exportLinks(VAULT),
  });
  assertEquals(files, [{
    name: "Linked boards.md",
    text: `# Linked boards\n\n- [Budget plan](Budget%20plan.md)\n- Board not found (${GONE})`,
  }]);
});

Deno.test("board link: CSV writes a row with the board's name and id", () => {
  const csv = BOARD_LINK.formats.csv;
  assert("row" in csv);
  assertEquals(csv.row(card(BUDGET), exportLinks(VAULT)), ["Budget plan", BUDGET]);
  assertEquals(csv.row(card(FLIGHTS), exportLinks(VAULT)), [
    "This board was deleted (Flights)",
    FLIGHTS,
  ]);
  assertEquals(csv.row(card(GONE)), [`Board not found (${GONE})`, GONE]);
  assertEquals(csv.row(card(undefined), NO_EXPORT_LINKS), ["Board not found", ""]);
});

Deno.test("board link: a project export names the file each linked board is written to", () => {
  const home = {
    name: "Home",
    id: HOME,
    blocks: [card(BUDGET)],
    connectors: [],
    results: new Map(),
  };
  const budget = {
    name: "Budget plan",
    id: BUDGET,
    blocks: [],
    connectors: [],
    results: new Map(),
  };
  const files = exportCollection(
    "Plans",
    [{ folders: ["Trips"], board: home }, { folders: [], board: budget }],
    "canvas",
    VAULT,
  );
  assertEquals(files.map((file) => file.name), [
    "Plans/Trips/Home.canvas",
    "Plans/Budget plan.canvas",
  ]);
  const canvas = JSON.parse(files[0]?.text ?? "{}");
  // The path is from the export's own folder, as Obsidian reads a canvas inside a canvas.
  assertEquals(canvas.nodes[0].file, "Budget plan.canvas");
  const single = JSON.parse(boardToJsonCanvas({ ...home, links: exportLinks(VAULT) }));
  assertEquals(single.nodes[0].file, "Budget plan.canvas");
  // Markdown keeps the link by the board's name.
  const markdown = exportCollection("Plans", [{ folders: [], board: home }], "markdown", VAULT);
  assertEquals(markdown, [{
    name: "Plans/Home/Linked boards.md",
    text: "# Linked boards\n\n- [Budget plan](Budget%20plan.md)",
  }]);
});

Deno.test("board link: a JSON Canvas export imports back as the same card", () => {
  const text = boardToJsonCanvas({
    name: "Home",
    blocks: [card(BUDGET, { style: { fill: "pink" } }), card(GONE, { id: "l2", x: 400 })],
    connectors: [],
    results: new Map(),
    links: exportLinks(VAULT),
  });
  const imported = importJsonCanvas(text);
  assert(imported.ok);
  assertEquals(
    imported.blocks.map((
      block,
    ) => [block.kind, block.target, block.title, block.text, block.style]),
    [["boardLink", BUDGET, "", "", { fill: "pink" }], ["boardLink", GONE, "", "", {}]],
  );
  // A node that says it is a card but names no board comes in as a note with its text.
  const hostile = JSON.stringify({
    nodes: [{
      id: "a",
      type: "text",
      text: "hi",
      notorious: { kind: "boardLink", target: "__proto__" },
    }],
  });
  const read = importJsonCanvas(hostile);
  assert(read.ok);
  assertEquals([read.blocks[0]?.kind, read.blocks[0]?.target], ["note", undefined]);
});
