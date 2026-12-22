/**
 * @module
 * The command palette's rows and search (commandPalette.ts, #493): which commands are listed
 * (only those that run now with no input, never the palette's own), how their keys read on each
 * keyboard, how typed words narrow and rank them, and hostile text: words that name inherited
 * properties, pattern characters and look-alike letters are only words.
 */
import { assert, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  helpOf,
  MAX_PALETTE_QUERY,
  MAX_PALETTE_ROWS,
  MAX_ROW_KEYS,
  narrowRows,
  type PaletteRow,
  paletteRows,
  paletteWords,
  stepRow,
} from "../src/commandPalette.ts";
import { PAGE_REGISTRY, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A row with the given title.
 */
const row = (
  title: string,
  name = `app.${title.toLowerCase().replaceAll(" ", "_")}`,
): PaletteRow => ({
  name,
  title,
  help: "",
  keys: [],
});

Deno.test("paletteRows: lists runnable view and selection commands by title, never the palette itself", () => {
  // As the board's palette asks: a command is listed when it runs now with no input.
  const commands = new PageCommands(recordingPort({ selection: ["n1"] }).port);
  const rows = paletteRows(PAGE_REGISTRY, (name) => commands.available(name, {}), "windows");
  const names = rows.map((each) => each.name);
  assert(names.includes("app.view.fit"), "Fit to screen");
  assert(names.includes("app.find.open"), "Find on the board");
  assert(names.includes("board.history.undo"), "Undo");
  assert(!names.includes("app.command_bar.open"), "not itself");
  // A command that needs a value is left to keys and agents; an edit command changes board data.
  assert(!names.includes("app.view.pan"));
  assert(!names.includes("app.find.set"));
  assert(!names.includes("board.block.move"));
  assertEquals(new Set(names).size, names.length, "each command once");
  const titles = rows.map((each) => each.title);
  assertEquals(titles, [...titles].sort((left, right) => left.localeCompare(right, "en")));
});

Deno.test("paletteRows: only what is available now, and an empty registry answer is an empty list", () => {
  assertEquals(paletteRows(PAGE_REGISTRY, () => false, "windows"), []);
  const some = paletteRows(PAGE_REGISTRY, (name) => name === "app.view.fit", "windows");
  assertEquals(some.map((each) => each.name), ["app.view.fit"]);
});

Deno.test("paletteRows: keys read as the keyboard writes them, at most two", () => {
  const windows = paletteRows(PAGE_REGISTRY, (name) => name === "app.find.open", "windows");
  assertEquals(windows[0]?.keys, ["Ctrl F"]);
  const mac = paletteRows(PAGE_REGISTRY, (name) => name === "app.find.open", "macos");
  assertEquals(mac[0]?.keys.length, 1);
  assert(mac[0]?.keys[0] !== windows[0]?.keys[0], "the Mac writes its own modifier");
  for (const each of paletteRows(PAGE_REGISTRY, () => true, "windows")) {
    assert(each.keys.length <= MAX_ROW_KEYS, each.name);
  }
});

Deno.test("paletteRows: every row has a title and a one-sentence help", () => {
  for (const each of paletteRows(PAGE_REGISTRY, () => true, "windows")) {
    assert(each.title.length > 0, each.name);
    assert(each.help.length <= 160, each.name);
    assert(!/\(#\d+\)/.test(each.help), `${each.name} names an issue`);
  }
});

Deno.test("helpOf: the first sentence, issue numbers dropped, cut at 160 characters", () => {
  assertEquals(
    helpOf("Opens the bar (#210) with a field. Then more."),
    "Opens the bar with a field.",
  );
  // Every developer reference in brackets goes, issues and ADRs alone or together (parity pass 8).
  assertEquals(
    helpOf("Follows a link (#993, ADR-0240) to its block."),
    "Follows a link to its block.",
  );
  assertEquals(helpOf("Opens it (ADR-0278)."), "Opens it.");
  assertEquals(helpOf("Moves it (#1; #2, ADR-0001)."), "Moves it.");
  assertEquals(
    helpOf("Keeps words (like this) and #hashtags."),
    "Keeps words (like this) and #hashtags.",
  );
  assertEquals(helpOf("No full stop here"), "No full stop here");
  assertEquals(helpOf("Is it? Yes."), "Is it?");
  assertEquals(helpOf("a".repeat(500)).length, 160);
  assertEquals(helpOf(""), "");
  for (const value of VALUE_EDGES) assertEquals(typeof helpOf(value), "string");
});

Deno.test("helpOf: markup and ids an agent reads are left out of what a person reads", () => {
  assertEquals(
    helpOf("Copies the selection beside it with board.block.duplicate and selects the copies."),
    "Copies the selection beside it and selects the copies.",
  );
  assertEquals(
    helpOf("Shows a vault in a window of its own with `app.vault.open_in_window`: `vault` by id."),
    "Shows a vault in a window of its own.",
  );
  assertEquals(
    helpOf("Opens the find bar with the field focused, or with `query` typed into it."),
    "Opens the find bar with the field focused.",
  );
  assertEquals(
    helpOf("Keeps blocks of one kind, or (as board_block_read lists) a tag."),
    "Keeps blocks of one kind.",
  );
  // A first clause an agent's words fill gives no help rather than help that reads wrong.
  assertEquals(helpOf("Adds a block of `kind` with its middle at `at`."), "");
  assertEquals(helpOf("Runs board.block.move now."), "");
  assertEquals(
    helpOf("Renames the board, with `vault.entry.rename`, as typing does."),
    "Renames the board, as typing does.",
  );
  assertEquals(
    helpOf("Puts it back, from the trash, with `vault.entry.restore`."),
    "Puts it back, from the trash.",
  );
  // Dotted words that are not ids stay: a version, a decimal, an address.
  assertEquals(helpOf("Opens version 1.2.3 of it."), "Opens version 1.2.3 of it.");
});

Deno.test("paletteRows: no row shows a backtick or a command id", () => {
  const marked =
    /`|\b[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){2,}\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+){2,}\b/;
  const rows = paletteRows(PAGE_REGISTRY, () => true, "windows");
  assert(rows.length > 50, `${rows.length} rows`);
  for (const each of rows) {
    assert(!marked.test(each.help), `${each.name} help: ${each.help}`);
    assert(!marked.test(each.title), `${each.name} title: ${each.title}`);
  }
});

Deno.test("paletteWords: lower case, accents folded, split on anything that is not a letter or digit", () => {
  assertEquals(paletteWords("Café-au-lait, 12!"), ["cafe", "au", "lait", "12"]);
  assertEquals(paletteWords("  "), []);
  assertEquals(paletteWords(undefined), []);
  assertEquals(paletteWords("ＦＩＴ"), ["fit"], "full-width letters read as plain ones (NFKC)");
  assertEquals(paletteWords("a".repeat(500))[0]?.length, MAX_PALETTE_QUERY);
  assertEquals(paletteWords("\uD800"), [], "a lone surrogate is not a word");
});

Deno.test("narrowRows: every word must be found, a word starting the title ranks first", () => {
  const rows = [row("Show or hide the grid"), row("Grid snapping"), row("Fit to screen")];
  assertEquals(narrowRows(rows, "grid").map((each) => each.title), [
    "Grid snapping",
    "Show or hide the grid",
  ]);
  assertEquals(narrowRows(rows, "hide grid").map((each) => each.title), ["Show or hide the grid"]);
  assertEquals(narrowRows(rows, "grid fit"), [], "every word must be found");
  assertEquals(narrowRows(rows, "FIT").map((each) => each.title), ["Fit to screen"]);
  assertEquals(narrowRows(rows, "").length, 3, "no words: every row, in order");
  assertEquals(narrowRows(rows, "  ").length, 3);
});

Deno.test("narrowRows: a word inside a title word, or in the command's name, still finds it", () => {
  const rows = [row("Zoom in", "app.view.zoom_in"), row("Undo", "board.history.undo")];
  assertEquals(narrowRows(rows, "oom").map((each) => each.title), ["Zoom in"]);
  assertEquals(narrowRows(rows, "history").map((each) => each.title), ["Undo"]);
});

Deno.test("narrowRows: at most 50 rows, and a long query is cut", () => {
  const many = Array.from({ length: 200 }, (_, at) => row(`Command ${at}`, `app.c${at}`));
  assertEquals(narrowRows(many, "").length, MAX_PALETTE_ROWS);
  assertEquals(narrowRows(many, "command").length, MAX_PALETTE_ROWS);
  assertEquals(narrowRows(many, "x".repeat(100_000)).length, 0);
});

Deno.test("narrowRows: pattern characters and look-alike letters are only words", () => {
  const rows = [row("Fit to screen"), row("Find on the board")];
  for (const query of [".*", "(", "[zq-", "zq|zx", "\\qz+", "^$", "<script>alert(1)</script>"]) {
    assertEquals(narrowRows(rows, query), [], query);
  }
  // A Cyrillic "і" in "Fіnd" is not the Latin letter: no confident wrong match.
  assertEquals(narrowRows(rows, "F\u0456nd"), []);
  assertEquals(
    narrowRows(rows, "fi\u200Bt").length,
    2,
    "a zero-width character only splits the word",
  );
});

Deno.test("narrowRows: prototype words and hostile values leave Object.prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    const rows = paletteRows(PAGE_REGISTRY, () => true, "windows");
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...VALUE_EDGES]) {
      const found = narrowRows(rows, word);
      assert(found.length <= MAX_PALETTE_ROWS);
    }
    return Promise.resolve();
  });
});

Deno.test("narrowRows: 1,000 keystrokes over every command stay fast", () => {
  const rows = paletteRows(PAGE_REGISTRY, () => true, "windows");
  const started = performance.now();
  for (let at = 0; at < 1000; at++) narrowRows(rows, ["fit", "grid", "undo", "zoom"][at % 4]);
  assertFasterThan(performance.now() - started, 1000, "under 1 ms a keystroke");
});

Deno.test("stepRow: wraps at both ends, and starts at an end from nowhere", () => {
  assertEquals(stepRow(0, 1, 3), 1);
  assertEquals(stepRow(2, 1, 3), 0);
  assertEquals(stepRow(0, -1, 3), 2);
  assertEquals(stepRow(1, -1, 3), 0);
  assertEquals(stepRow(5, 1, 3), 0, "past the end starts again at the top");
  assertEquals(stepRow(-1, -1, 3), 2);
  assertEquals(stepRow(0, 1, 0), 0, "an empty list");
});

Deno.test("stepRow: hostile numbers answer a place in the list", () => {
  for (const at of NUMERIC_EDGES) {
    for (const count of [0, 1, 3, ...NUMERIC_EDGES.filter((edge) => edge > 0 && edge < 100)]) {
      const stepped = stepRow(at, 1, count);
      assert(Number.isInteger(stepped) && stepped >= 0 && (count === 0 || stepped < count));
    }
  }
});
