/**
 * @module
 * A sticky's author and its Show author switch in the model (#206, ADR-0185): the server stamps the
 * author with `stampAuthor` and nothing else sets it; only a sticky keeps one; a stored author that
 * is malformed reads as none; `showAuthor` is true or false, taken by stickies alone; the step to
 * schema 26 changes nothing; and the exports carry it: Markdown appends `(by Name)` while it is
 * shown, CSV writes an `author` column, JSON Canvas keeps the switch in the sticky's style.
 */
import { STICKY } from "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  Board,
  BoardError,
  boardToCsv,
  boardToJsonCanvas,
  boardToMarkdown,
  importJsonCanvas,
} from "../module.ts";
import { LoroMap } from "loro-crdt";
import { loroOf } from "../src/crdt.ts";
import { block, boardOf } from "./kindSamples.ts";

/**
 * A board with a sticky `s`, a note `n` and a frame `f`.
 */
function setup(): Board {
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Rail pass" });
  board.addBlock({ id: "n", kind: "note", x: 400, y: 0, w: 320, h: 180 });
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 800, w: 720, h: 460 });
  board.commit();
  return board;
}

/**
 * Calls `stampAuthor` with a value the types forbid, as code reading JSON could.
 */
function stampUnchecked(board: Board, id: string, by: unknown): boolean {
  return Reflect.apply(board.stampAuthor, board, [id, by]);
}

Deno.test("sticky author: a new sticky has none until the server stamps one", () => {
  const board = setup();
  assertEquals(board.block("s")?.author, undefined);
  assert(board.stampAuthor("s", { kind: "person", name: "Ana" }));
  board.commit();
  assertEquals(board.block("s")?.author, { kind: "person", name: "Ana" });
  assert(board.stampAuthor("s", { kind: "agent", name: "Scout" }));
  assertEquals(board.block("s")?.author, { kind: "agent", name: "Scout" });
});

Deno.test("sticky author: a block of another kind keeps none, and a missing one is refused", () => {
  const board = setup();
  assertEquals(board.stampAuthor("n", { kind: "person", name: "Ana" }), false);
  assertEquals(board.stampAuthor("f", { kind: "person", name: "Ana" }), false);
  assertEquals(board.block("n")?.author, undefined);
  assertEquals(board.block("f")?.author, undefined);
  assertThrows(() => board.stampAuthor("gone", { kind: "person", name: "Ana" }), BoardError);
});

Deno.test("sticky author: an author that is not a person or an agent with a name is refused", () => {
  const board = setup();
  const bad: unknown[] = [
    null,
    undefined,
    "Ana",
    {},
    { kind: "person" },
    { name: "Ana" },
    { kind: "robot", name: "Ana" },
    { kind: "person", name: 7 },
    { kind: "person", name: "x".repeat(81) },
    { kind: "person", name: "Ana", extra: true },
  ];
  for (const by of bad) assertThrows(() => stampUnchecked(board, "s", by), BoardError);
  assertEquals(board.block("s")?.author, undefined, "refusals change nothing");
});

Deno.test("sticky author: the same writer again writes nothing", () => {
  const board = setup();
  board.stampAuthor("s", { kind: "person", name: "Ana" });
  board.commit();
  const before = board.document.exportSince(null).length;
  for (let index = 0; index < 50; index++) {
    board.stampAuthor("s", { kind: "person", name: "Ana" });
  }
  board.commit();
  assertEquals(board.document.exportSince(null).length, before, "no further change stored");
  // The same name as an agent is a different author.
  board.stampAuthor("s", { kind: "agent", name: "Ana" });
  assertEquals(board.block("s")?.author, { kind: "agent", name: "Ana" });
});

/**
 * The map a block is stored in.
 */
function storedOf(board: Board, id: string): LoroMap {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap);
  return stored;
}

Deno.test("sticky author: a stored author that is malformed reads as none", () => {
  const board = setup();
  const bad: unknown[] = [
    "Ana",
    7,
    true,
    [],
    {},
    { kind: "robot", name: "Ana" },
    { kind: "person", name: "x".repeat(500) },
    { kind: "person", name: 3 },
  ];
  for (const value of bad) {
    storedOf(board, "s").set("author", value);
    board.commit();
    assertEquals(board.block("s")?.author, undefined, JSON.stringify(value));
  }
  // An author stored on a note is not read: only a sticky records one.
  storedOf(board, "n").set("author", { kind: "person", name: "Ana" });
  board.commit();
  assertEquals(board.block("n")?.author, undefined);
});

Deno.test("sticky author: names that look like prototype words or markup are stored as text", async () => {
  await expectPrototypeUntouched(() => {
    const board = setup();
    const names = [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES.filter((edge) =>
        edge.length > 0 && edge.length <= 80 && edge.trim() !== "" && edge.isWellFormed()
      ),
    ];
    for (const name of names) {
      for (const kind of ["person", "agent"] as const) {
        board.stampAuthor("s", { kind, name });
        assertEquals(board.block("s")?.author, { kind, name });
      }
    }
  });
});

Deno.test("sticky author: a name with a broken character is refused, not stored", () => {
  const board = setup();
  assertThrows(() => board.stampAuthor("s", { kind: "person", name: "\uD800" }), BoardError);
  assertEquals(board.block("s")?.author, undefined);
});

Deno.test("sticky author: showAuthor is true or false on a sticky and refused on other kinds", () => {
  const board = setup();
  // Set, cleared and reset: each reads back as the sticky's own value or its default.
  assertEquals(board.block("s")?.style.showAuthor, undefined, "off unless set");
  board.setStyle("s", { showAuthor: true });
  assertEquals(board.block("s")?.style.showAuthor, true);
  board.setStyle("s", { showAuthor: false });
  assertEquals(board.block("s")?.style.showAuthor, false);
  board.setStyle("s", { showAuthor: null });
  assertEquals(board.block("s")?.style.showAuthor, undefined, "reset to its default");
  for (const id of ["n", "f"]) {
    assertThrows(
      () => board.setStyle(id, { showAuthor: true }),
      BoardError,
      "no style field showAuthor",
    );
  }
  for (const bad of ["true", "yes", 1, 0, [], {}, "", "false"]) {
    assertThrows(
      () => Reflect.apply(board.setStyle, board, ["s", { showAuthor: bad }]),
      BoardError,
      undefined,
      JSON.stringify(bad),
    );
  }
  assertEquals(STICKY.style.showAuthor?.default, false);
  assertEquals(STICKY.fields.author, true);
});

Deno.test("sticky author: toggling 500 stickies is one change that reads back", () => {
  const board = Board.create();
  for (let index = 0; index < 500; index++) {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 10, y: 0, w: 200, h: 200 });
  }
  board.commit();
  const started = performance.now();
  for (let index = 0; index < 500; index++) board.setStyle(`s${index}`, { showAuthor: true });
  board.commit();
  const took = performance.now() - started;
  assertFasterThan(took, 1_000, `500 toggles took ${took.toFixed(0)} ms`);
  assertEquals(
    [...board.blocks().values()].every((each) => each.style.showAuthor === true),
    true,
  );
});

Deno.test("sticky author: Markdown appends (by Name) while it is shown, and not otherwise", () => {
  // Four stickies: a shown person, a hidden author, a shown agent and a shown sticky with none.
  const person = block({
    id: "s1",
    kind: "sticky",
    text: "Rail pass",
    author: { kind: "person", name: "Ana" },
    style: { showAuthor: true },
  });
  const hidden = block({
    id: "s2",
    kind: "sticky",
    y: 400,
    title: "Hidden",
    text: "Not shown",
    author: { kind: "person", name: "Ana" },
  });
  const agent = block({
    id: "s3",
    kind: "sticky",
    y: 800,
    title: "Agent",
    text: "Plan",
    author: { kind: "agent", name: "Scout" },
    style: { showAuthor: true },
  });
  const none = block({
    id: "s4",
    kind: "sticky",
    y: 1200,
    title: "None",
    text: "Old",
    style: { showAuthor: true },
  });
  const files = boardToMarkdown(boardOf([person, hidden, agent, none]));
  const texts = files.map((file) => file.text);
  const all = texts.join("\n=====\n");
  assert(all.includes("Rail pass\n\n(by Ana)\n"), all);
  assert(all.includes("Plan\n\n(by Agent: Scout)\n"), all);
  assertEquals(all.includes("(by Ana)"), true);
  assertEquals((all.match(/\(by /g) ?? []).length, 2, "hidden and unknown add nothing");
});

Deno.test("sticky author: Markdown escapes a name that would read as markup", () => {
  const sticky = block({
    id: "s1",
    kind: "sticky",
    text: "Plan",
    author: { kind: "person", name: "[x](javascript:alert(1)) *b* <i>" },
    style: { showAuthor: true },
  });
  const all = boardToMarkdown(boardOf([sticky])).map((file) => file.text).join("\n");
  assert(all.includes("(by \\[x\\](javascript:alert(1)) \\*b\\* \\<i\\>)"), all);
  assertEquals(all.includes("(by [x]"), false);
});

Deno.test("sticky author: CSV has an author column that is empty for none", () => {
  const files = boardToCsv(boardOf([
    block({ id: "a", kind: "sticky", text: "One", author: { kind: "person", name: "Ana" } }),
    block({
      id: "b",
      kind: "sticky",
      y: 10,
      text: "Two",
      author: { kind: "agent", name: "Scout" },
    }),
    block({ id: "c", kind: "sticky", y: 20, text: "Three" }),
    block({
      id: "d",
      kind: "sticky",
      y: 30,
      text: "Four",
      author: { kind: "person", name: 'A, "B"' },
    }),
  ]));
  const stickies = files.find((file) => file.name === "Stickies.csv");
  assert(stickies !== undefined);
  const lines = stickies.text.trim().split(/\r?\n/);
  const header = lines[0] ?? "";
  assert(header.includes('"text","author"'), header);
  // The author sits after the text and before the tags and reactions columns.
  assert(lines[1]?.endsWith('"One","Ana","",""'), lines[1]);
  assert(lines[2]?.endsWith('"Two","Agent: Scout","",""'), lines[2]);
  assert(lines[3]?.endsWith('"Three","","",""'), lines[3]);
  assert(lines[4]?.endsWith('"A, ""B""","",""'), lines[4]);
});

Deno.test("sticky author: JSON Canvas keeps the switch in the sticky's style and reads it back", () => {
  const sticky = block({
    id: "s1",
    kind: "sticky",
    text: "Rail pass",
    author: { kind: "person", name: "Ana" },
    style: { showAuthor: true },
  });
  const file = boardToJsonCanvas(boardOf([sticky]));
  assert(file.includes('"showAuthor": true') || file.includes('"showAuthor":true'), file);
  assertEquals(file.includes("Ana"), false, "the author is not part of the file's text");
  const imported = importJsonCanvas(file);
  assert(imported.ok);
  assertEquals(imported.blocks[0]?.style?.showAuthor, true);
});
