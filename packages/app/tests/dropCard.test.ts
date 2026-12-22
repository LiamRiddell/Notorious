/**
 * @module
 * The files card (#1739): what a drag of files will become, told from the types a browser gives
 * before the drop, and the sentence the card says. Hostile: items that are no items, types in
 * capitals, script-shaped or prototype-named types, a drag of a hostile number of files, and text
 * or links, which are not files and say nothing.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { dropCardText, MOST_COUNTED, summarizeDrag } from "../src/dropCard.ts";

/**
 * Words that say what a message id and its values make, in English, as the catalog does.
 */
function say(id: string, values?: Readonly<Record<string, string | number>>): string {
  const count = Number(values?.["count"] ?? 0);
  const one = (single: string, many: string) => `${count} ${count === 1 ? single : many}`;
  switch (id) {
    case "drop.card":
      return `Drop to add ${values?.["things"]}`;
    case "drop.pictures":
      return one("picture", "pictures");
    case "drop.tables":
      return one("table", "tables");
    case "drop.notes":
      return one("note", "notes");
    case "drop.unknown":
      return one("file to check", "files to check");
    case "drop.join":
      return `${values?.["head"]}, ${values?.["tail"]}`;
    case "drop.joinLast":
      return `${values?.["head"]} and ${values?.["tail"]}`;
    default:
      return id;
  }
}

/**
 * Files of the given types, as a drag carries them.
 */
function files(...types: string[]): { kind: string; type: string }[] {
  return types.map((type) => ({ kind: "file", type }));
}

Deno.test("drop card: pictures, tables and notes are told from their types", () => {
  assertEquals(
    summarizeDrag(files("image/png", "image/jpeg", "text/csv", "text/markdown", "text/plain")),
    { pictures: 2, tables: 1, notes: 2, unknown: 0 },
  );
  assertEquals(summarizeDrag(files("image/gif", "image/webp", "text/tab-separated-values")), {
    pictures: 2,
    tables: 1,
    notes: 0,
    unknown: 0,
  });
});

Deno.test("drop card: a type in capitals is read as its lower case", () => {
  assertEquals(summarizeDrag(files("IMAGE/PNG", "Text/CSV")).pictures, 1);
  assertEquals(summarizeDrag(files("IMAGE/PNG", "Text/CSV")).tables, 1);
});

Deno.test("drop card: an empty or unknown type is a file to check, never a guess", () => {
  assertEquals(summarizeDrag(files("", "application/x-msdownload", "image/svg+xml")), {
    pictures: 0,
    tables: 0,
    notes: 0,
    unknown: 3,
  });
});

Deno.test("drop card: text and links, which are not files, count for nothing", () => {
  const items = [{ kind: "string", type: "text/plain" }, { kind: "string", type: "text/uri-list" }];
  assertEquals(summarizeDrag(items), { pictures: 0, tables: 0, notes: 0, unknown: 0 });
  assertEquals(dropCardText(summarizeDrag(items), say), null);
});

Deno.test("drop card: no items, or none that are items, is a drag of no files", () => {
  assertEquals(dropCardText(summarizeDrag(undefined), say), null);
  assertEquals(dropCardText(summarizeDrag([]), say), null);
  assertEquals(dropCardText(summarizeDrag([undefined, null, 5, "x", [], {}]), say), null);
});

Deno.test("drop card: types named like prototype words or script are checked files, nothing runs", () => {
  const types = [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "image/png; onerror=1"];
  const summary = summarizeDrag(files(...types));
  assertEquals(summary.unknown, types.length);
  assertEquals(summary.pictures + summary.tables + summary.notes, 0);
  assertEquals(Object.getPrototypeOf(summary), Object.prototype);
});

Deno.test("drop card: a drag of a hostile number of files is counted to a bound", () => {
  const huge = { length: 10 ** 9, 0: { kind: "file", type: "image/png" } };
  const counted = summarizeDrag(huge);
  assertEquals(counted.pictures, 1);
  assertEquals(counted.pictures + counted.unknown <= MOST_COUNTED, true);
  assertEquals(summarizeDrag(files(...Array(5_000).fill("image/png"))).pictures, MOST_COUNTED);
});

Deno.test("drop card: the card says what each file becomes, joined as a sentence", () => {
  assertEquals(
    dropCardText({ pictures: 2, tables: 1, notes: 0, unknown: 0 }, say),
    "Drop to add 2 pictures and 1 table",
  );
  assertEquals(
    dropCardText({ pictures: 1, tables: 0, notes: 0, unknown: 0 }, say),
    "Drop to add 1 picture",
  );
  assertEquals(
    dropCardText({ pictures: 3, tables: 2, notes: 1, unknown: 0 }, say),
    "Drop to add 3 pictures, 2 tables and 1 note",
  );
  assertEquals(
    dropCardText({ pictures: 1, tables: 1, notes: 1, unknown: 4 }, say),
    "Drop to add 1 picture, 1 table, 1 note and 4 files to check",
  );
  assertEquals(
    dropCardText({ pictures: 0, tables: 0, notes: 0, unknown: 1 }, say),
    "Drop to add 1 file to check",
  );
});

Deno.test("drop card: a spreadsheet file is called what it becomes, stickies, never a table", () => {
  // The real catalog's words: a dropped .csv or .tsv adds stickies (dropFiles.ts), so the card must
  // not promise a table the board does not make.
  const one = dropCardText({ pictures: 0, tables: 1, notes: 0, unknown: 0 });
  const many = dropCardText({ pictures: 1, tables: 2, notes: 0, unknown: 0 });
  assertEquals(one, "Drop to add 1 spreadsheet as stickies");
  assertEquals(many, "Drop to add 1 picture and 2 spreadsheets as stickies");
});
