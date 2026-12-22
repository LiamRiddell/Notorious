/**
 * @module
 * Every kind of block in every export format (#87): a board holding one block of each kind the
 * protocol lists is exported to each of `EXPORT_FORMATS`, and a kind missing from a format, or
 * written empty, fails here. The JSON Canvas file is checked against the JSON Canvas 1.0 spec,
 * the CSV tables against RFC 4180, and hostile titles and texts are exported to every format.
 */
import "#sticky-kind";
import { definitionOf, KNOWN_KINDS } from "./knownKinds.ts";
import { ArgumentError } from "@notorious/validation/errors";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BLOCK_DEFINITIONS,
  type BlockDefinition,
  type BlockKind,
  CSV_PLACE_COLUMNS,
  CSV_STYLE_COLUMNS,
  defineBlock,
  NOTE,
} from "../blocks.ts";
import {
  boardToCsv,
  csvCell,
  csvTable,
  EXPORT_FORMATS,
  type ExportBoard,
  exportBoard,
  exportCollection,
  type ExportFile,
  MAX_FILE_STEM,
  REACTIONS_COLUMN,
  TAGS_COLUMN,
} from "../module.ts";
import { jsonCanvasProblem } from "./jsonCanvasSpecification.ts";
import { block, boardOf, everyKind } from "./kindSamples.ts";

/**
 * The columns every CSV row starts with, before the kind's own: its place, then its style.
 */
const LEADING = CSV_PLACE_COLUMNS.length + CSV_STYLE_COLUMNS.length;

/**
 * A CSV file's rows, read back by RFC 4180's rules (quoted cells, doubled quotes, CRLF), after
 * its byte order mark.
 */
function readCsv(text: string): string[][] {
  assert(text.startsWith("\uFEFF"), "a CSV file starts with a byte order mark");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = text.slice(1);
  // One character at a time: inside quotes only a doubled quote is special; outside, a comma ends
  // a cell, CRLF ends a row, and anything else unquoted is a fault in the writer.
  for (let index = 0; index < body.length; index++) {
    const character = body[index];
    if (quoted) {
      if (character === '"' && body[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"') quoted = true;
    else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\r" && body[index + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      index++;
    } else throw new Error(`an unquoted ${JSON.stringify(character)} at ${index}`);
  }
  assertEquals([row, cell], [[], ""], "the last row ends with CRLF");
  return rows;
}

/**
 * The CSV table a kind writes, read back.
 */
function tableOf(files: readonly ExportFile[], definition: BlockDefinition): string[][] {
  const name = definition.noun.plural.charAt(0).toUpperCase() + definition.noun.plural.slice(1);
  const file = files.find((item) => item.name === `${name}.csv`);
  assert(file !== undefined, `no table for ${definition.kind}`);
  return readCsv(file.text);
}

Deno.test("export every kind: each kind is written to every format, none missing or empty", () => {
  const board = boardOf(everyKind());
  for (const format of EXPORT_FORMATS) {
    const files = exportBoard(board, format);
    assert(files.length > 0, format);
    // A picture's copy is read from the vault by the core (ADR-0117); every other file has text.
    for (const file of files) {
      if (file.asset !== undefined) {
        assertEquals(file.name, `images/${file.asset}`, format);
        continue;
      }
      assert(file.text.trim() !== "", `${format}: ${file.name} is empty`);
    }
    const all = files.map((file) => file.text).join("\n");
    for (const definition of Object.values(BLOCK_DEFINITIONS)) {
      const id = `${definition.kind}-1`;
      if (format === "canvas") assert(all.includes(`"id": "${id}"`), `${format}: ${id}`);
      if (format === "csv" && !("none" in definition.formats.csv)) {
        const rows = tableOf(files, definition);
        // A kind that carries tags has their column (ADR-0123); every kind ends with reactions
        // (ADR-0184).
        const tagged = definition.fields.tags === true ? [TAGS_COLUMN] : [];
        assertEquals(rows[0], [
          ...CSV_PLACE_COLUMNS,
          ...CSV_STYLE_COLUMNS,
          ...definition.formats.csv.columns,
          ...tagged,
          REACTIONS_COLUMN,
        ]);
        assertEquals(rows.slice(1).map((row) => row[0]), [id]);
        assert(rows[1]?.slice(LEADING).some((cell) => cell !== ""), id);
      }
    }
  }
});

Deno.test("export every kind: Markdown writes each kind that says it writes, with its words", () => {
  const files = exportBoard(boardOf(everyKind()), "markdown");
  const all = files.map((file) => file.text).join("\n");
  for (const kind of KNOWN_KINDS) {
    const markdown = definitionOf(kind).formats.markdown;
    if ("none" in markdown) continue;
    assert(all.includes(MARKDOWN_MARKS[kind]), kind);
  }
});

/**
 * What each kind's sample writes to Markdown that no other kind's does, keyed by kind: the board
 * link's target, as the export knows no board for it, and a drawing's SVG.
 */
const MARKDOWN_MARKS: { readonly [K in BlockKind]: string } = {
  note: "flights = 2 * 640",
  sticky: "Adapter",
  frame: "Week one",
  boardLink: "01JB8Q00000000000000000BGT",
  shape: "Decide",
  textBlock: "A heading",
  stroke: "<svg",
  image: "A cliff",
  // A group writes no Markdown of its own.
  group: "",
  linkCard: "[Ferry times](https://example.com/ferry)",
  stamp: "- \u2764\uFE0F Heart (by Ana)",
  table: "| Tent | 2.4 |",
  mermaid: "```mermaid\nflowchart LR\n  pack[Pack] --> go[Go]\n```",
};

Deno.test("export every kind: the JSON Canvas file is valid JSON Canvas 1.0", () => {
  const [file] = exportBoard(boardOf(everyKind()), "canvas");
  assertEquals(jsonCanvasProblem(file?.text ?? ""), null);
  // The check itself refuses what the spec refuses.
  assert(jsonCanvasProblem("{") !== null);
  assert(
    jsonCanvasProblem(
      '{"nodes":[{"id":"a","type":"text","x":0.5,"y":0,"width":1,"height":1,"text":""}]}',
    ) !== null,
  );
  assert(
    jsonCanvasProblem('{"nodes":[{"id":"a","type":"note","x":0,"y":0,"width":1,"height":1}]}') !==
      null,
  );
  assert(jsonCanvasProblem('{"edges":[{"id":"e","fromNode":"a","toNode":"b"}]}') !== null);
  assert(
    jsonCanvasProblem(
      '{"nodes":[{"id":"a","type":"group","x":0,"y":0,"width":1,"height":1,"color":"7"}]}',
    ) !== null,
  );
});

Deno.test("export every kind: a project of boards exports to CSV as a folder of tables per board", () => {
  const files = exportCollection("Trip", [
    { folders: [], board: boardOf(everyKind(), "Plan") },
    { folders: ["Later"], board: boardOf([block({ id: "s", kind: "sticky", text: "x" })], "Plan") },
  ], "csv");
  const names = files.map((file) => file.name);
  assert(names.includes("Trip/Plan/Stickies.csv"), names.join());
  assert(names.includes("Trip/Later/Plan/Stickies.csv"), names.join());
  // Beside the tables, a board's folder holds only the pictures its rows name. An image's picture
  // is the images plugin's kind's, exported with the app's composition (imageModel.test.ts there).
  assert(names.every((name) => name.endsWith(".csv") || /\/images\/[0-9a-f]{64}\./.test(name)));
});

Deno.test("export every kind: a CSV cell is quoted, its quotes doubled, a formula made text", () => {
  assertEquals(csvCell(""), '""');
  assertEquals(csvCell('say "hi", then go'), '"say ""hi"", then go"');
  assertEquals(csvCell("line one\r\nline two"), '"line one\r\nline two"');
  for (const formula of ["=1+1", "+1", "@SUM(A1)", "-cmd", "\t=1", "\r=1", '=HYPERLINK("x")']) {
    assert(csvCell(formula).startsWith(`"'`), formula);
  }
  // Numbers the export writes stay numbers.
  for (const number of ["-12", "0", "3.25", "-0.5"]) assertEquals(csvCell(number), `"${number}"`);
  assertEquals(csvCell("a\uD800b"), '"a\uFFFDb"');
  assertEquals(csvTable([["a", "b"], ["1", "2"]]), '\uFEFF"a","b"\r\n"1","2"\r\n');
  assertEquals(csvTable([]), "\uFEFF");
});

Deno.test("export every kind: a kind's CSV row is fitted to its columns, short or long", () => {
  const short: BlockDefinition = {
    ...NOTE,
    formats: { ...NOTE.formats, csv: { columns: ["a", "b", "c"], row: () => ["1"] } },
  };
  const long: BlockDefinition = {
    ...NOTE,
    formats: { ...NOTE.formats, csv: { columns: ["a"], row: () => ["1", "2", "3"] } },
  };
  for (const [definition, expected] of [[short, ["1", "", "", ""]], [long, ["1", ""]]] as const) {
    const files = exportBoardWith(definition);
    const rows = readCsv(files[0]?.text ?? "");
    assertEquals(rows[1]?.slice(LEADING), [...expected]);
  }
});

/**
 * A note's CSV written with `definition` in place of the note's.
 */
function exportBoardWith(definition: BlockDefinition): ExportFile[] {
  const board = boardOf([block({ id: "n", kind: "note" })]);
  return boardToCsv(board, (kind) => kind === "note" ? definition : undefined);
}

Deno.test("export every kind: defineBlock refuses a CSV table it could not write", () => {
  const withCsv = (csv: unknown) => () =>
    Reflect.apply(defineBlock, undefined, [{ ...NOTE, formats: { ...NOTE.formats, csv } }]);
  const row = () => [];
  assertThrows(withCsv({ columns: [], row }), ArgumentError, "no columns");
  assertThrows(withCsv({ columns: ["a", "a"], row }), ArgumentError, "twice");
  assertThrows(withCsv({ columns: ["id"], row }), ArgumentError, "twice");
  assertThrows(withCsv({ columns: [" "], row }), ArgumentError, "unnamed");
  assertThrows(withCsv({ columns: [1], row }), ArgumentError, "unnamed");
  assertThrows(withCsv({ none: "" }), ArgumentError, "no reason");
  assertEquals(withCsv({ none: "a reason" })().formats.csv, { none: "a reason" });
});

/**
 * Titles a person or an agent could type that mean something to Markdown, a file system, a
 * spreadsheet or a terminal.
 */
const HOSTILE_TITLES: readonly string[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  ...PATH_ESCAPES,
  "# Heading\n\n# Another",
  "[link](javascript:alert(1))",
  "a\u0000b\u0007c\u001bd",
  "evil\u202Egnp.exe",
  "=cmd|' /C calc'!A0",
  "lone \uD800 surrogate",
  "CON",
  "../../etc/passwd",
  "..\\..\\Windows",
];

/**
 * A board of a note, a sticky and a frame for each hostile title, the title in its text too.
 */
function hostileBoard(): ExportBoard {
  return boardOf(HOSTILE_TITLES.flatMap((title, index) => [
    block({ id: `n${index}`, kind: "note", title, text: title, y: index }),
    block({ id: `s${index}`, kind: "sticky", title, text: title, y: index, x: 400 }),
    block({ id: `f${index}`, kind: "frame", title, y: index, x: 800 }),
  ]));
}

/**
 * Checks a file name stays in the folder it is written to, on every system.
 */
function assertSafeName(name: string): void {
  assertFalse(/[<>:"/\\|?*]/.test(name), name);
  assertFalse([...name].some((character) => (character.codePointAt(0) ?? 0) < 0x20), name);
  assertFalse(name.startsWith("."), name);
  assert(name.isWellFormed(), name);
  assert(name.length <= MAX_FILE_STEM + ".canvas".length + 8, name);
}

Deno.test("export every kind: hostile titles export to every format with names that stay put", () => {
  const board = hostileBoard();
  for (const format of EXPORT_FORMATS) {
    const files = exportBoard(board, format);
    const names = files.map((file) => file.name.toLowerCase());
    assertEquals(new Set(names).size, names.length, `${format}: a name used twice`);
    for (const file of files) {
      assertSafeName(file.name);
      assert(file.text.isWellFormed(), `${format}: ${file.name}`);
    }
    if (format === "canvas") assertEquals(jsonCanvasProblem(files[0]?.text ?? ""), null);
    if (format === "csv") {
      for (const file of files) {
        for (const row of readCsv(file.text).slice(1)) {
          for (const cell of row) assertFalse(/^[=+@\t\r]/.test(cell), cell);
        }
      }
    }
  }
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("export every kind: a 1,000,000 character text exports whole, its name cut", () => {
  const long = "x".repeat(1_000_000);
  const board = boardOf([
    block({ id: "n", kind: "note", title: long, text: long }),
    block({ id: "t", kind: "textBlock", text: long }),
  ]);
  for (const format of EXPORT_FORMATS) {
    const files = exportBoard(board, format);
    for (const file of files) assert(file.name.length <= MAX_FILE_STEM + ".canvas".length);
    assert(files.some((file) => file.text.includes(long)), format);
  }
});

Deno.test("export every kind: a frame inside itself through a corrupt parent is written once", () => {
  const board = boardOf([
    block({ id: "f1", kind: "frame", title: "Loop", parent: "f1" }),
    block({ id: "f2", kind: "frame", title: "A", parent: "f3" }),
    block({ id: "f3", kind: "frame", title: "B", parent: "f2" }),
    block({ id: "n", kind: "note", text: "inside", parent: "f1" }),
  ]);
  for (const format of EXPORT_FORMATS) {
    const all = exportBoard(board, format).map((file) => file.text).join("\n");
    for (const id of ["f1", "f2", "f3"]) {
      if (format === "canvas") assertEquals(all.split(`"id": "${id}"`).length, 2, id);
      if (format === "csv") assertEquals(all.split(`"${id}",`).length, 2, id);
    }
  }
  assertEquals(jsonCanvasProblem(exportBoard(board, "canvas")[0]?.text ?? ""), null);
});
