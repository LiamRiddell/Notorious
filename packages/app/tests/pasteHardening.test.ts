/**
 * @module
 * The page's clipboard and drop readers hold up against hostile and unusual input (#806 to
 * #809): an HTML table is read in time linear in its size and with each cell where it was, even
 * beside letters whose lowercase is longer (`asciiLower`), and HTML past the paste's limit is no
 * table; a copy of text holding a long run of whitespace is quick; dropped text past a note's
 * limit is cut on a whole character (`wholeCharacters`); and a CSV keeps a last row holding one
 * empty quoted cell. Boundary: the limits exactly, an emoji across the cut, CRLF and a trailing
 * line break. Hostile: prototype words, tags without a `>`, megabytes of one cell.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_PASTED_HTML } from "@notorious/commands";
import { type Block, NO_STYLE } from "@notorious/model/blocks";
import { fragmentOf, plainFragmentSource } from "@notorious/model/fragment";
import { MAX_OPERATION_TEXT } from "@notorious/protocol";
import { handleDrop, wholeCharacters } from "../src/boardDrop.ts";
import { externalContent } from "../src/externalContent.ts";
import { fragmentMarkdown } from "../src/clipboardFormats.ts";
import { asciiLower, commaSeparated, htmlTable, tabSeparated } from "../src/clipboardTables.ts";

/**
 * How long `run` takes, in milliseconds.
 */
function timed(run: () => unknown): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

Deno.test("ascii lower: only A to Z change, so every position stays where it was", () => {
  assertEquals(asciiLower("<TD Class=X>"), "<td class=x>");
  assertEquals(asciiLower("İSTANBUL"), "İstanbul");
  for (const text of ["İ".repeat(40), "ẞ ǅ Σ", "\u{1D400}", ""]) {
    assertEquals(asciiLower(text).length, text.length, text);
  }
  assertEquals(asciiLower("ÀÉ"), "ÀÉ", "letters past ASCII are left as they are");
});

Deno.test("html table: Turkish cells stay in their columns (#806)", () => {
  const html =
    "<TABLE><TR><TD>İİİİİİİİİİ</TD><TD>x</TD></TR><tr><td>Veli</td><td>y</td></tr></TABLE>";
  assertEquals(htmlTable(html), [["İİİİİİİİİİ", "x"], ["Veli", "y"]]);
  const before = "<p>" + "İ".repeat(40) + "</p>";
  assertEquals(htmlTable(`${before}<table><tr><td>a</td></tr></table>`), [["a"]]);
});

Deno.test("html table: boundary: HTML at the paste's limit is read, past it is no table", () => {
  const table = "<table><tr><td>a</td></tr></table>";
  const exactly = table + " ".repeat(MAX_PASTED_HTML - table.length);
  assertEquals(htmlTable(exactly), [["a"]]);
  assertEquals(htmlTable(exactly + " "), null);
});

Deno.test("html table: hostile: a row of tags without a `>` is read in linear time", () => {
  const open = "<table><tr" + " <td ".repeat(400_000);
  let rows: string[][] | null = null;
  const took = timed(() => {
    rows = htmlTable(open);
  });
  assertEquals(rows, [[]]);
  assertFasterThan(took, 1_000, `400,000 open cells took ${took} ms`);
  // One `>` at the very end: every cell reaches it, found once.
  const closed = "<table><tr>" + "<td ".repeat(200_000) + ">x";
  assert(timed(() => htmlTable(closed)) < 2_000);
});

Deno.test("html table: hostile: prototype words and markup are cell text", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(htmlTable(`<table><tr><td>${word}</td></tr></table>`), [[word]]);
    }
  });
  const scripted = htmlTable("<table><tr><td><script>alert(1)</script>ok</td></tr></table>");
  assertEquals(scripted, [["ok"]]);
});

Deno.test("csv: a last row holding one empty quoted cell is kept (#809)", () => {
  assertEquals(commaSeparated('a\n""'), [["a"], [""]]);
  assertEquals(commaSeparated('""'), [[""]]);
  assertEquals(commaSeparated('a,""'), [["a", ""]]);
  assertEquals(commaSeparated('"",b'), [["", "b"]]);
  assertEquals(tabSeparated('a\tb\n""\t""'), [["a", "b"], ["", ""]]);
});

Deno.test("csv: boundary: a trailing line break, CRLF, and a quote inside a cell", () => {
  assertEquals(commaSeparated("a,b\n"), [["a", "b"]]);
  assertEquals(commaSeparated("a,b\r\nc,d\r\n"), [["a", "b"], ["c", "d"]]);
  assertEquals(commaSeparated('a"b,"c""d"'), [['a"b', 'c"d']]);
  assertEquals(commaSeparated(""), []);
  assertEquals(commaSeparated(","), [["", ""]]);
});

Deno.test("csv: hostile: thirty megabytes in one cell are read in one slice", async () => {
  const huge = "x".repeat(30_000_000);
  let rows: string[][] = [];
  const took = timed(() => {
    rows = commaSeparated(huge);
  });
  assertEquals(rows[0]?.[0]?.length, huge.length);
  assertFasterThan(took, 1_500, `thirty megabytes took ${took} ms`);
  await expectPrototypeUntouched(() => {
    const line = PROTOTYPE_WORDS.join(",");
    assertEquals(commaSeparated(`${line}\n${line}`), [[...PROTOTYPE_WORDS], [...PROTOTYPE_WORDS]]);
  });
});

/**
 * The Markdown a copy of one note holding `text` writes.
 */
function copied(text: string): string {
  const note: Block = {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 120,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "a0",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
  const fragment = fragmentOf(plainFragmentSource([note], []), ["n1"], null);
  assert(fragment.ok, JSON.stringify(fragment));
  return fragmentMarkdown(fragment.fragment);
}

Deno.test("copy: text holding a long run of whitespace copies quickly (#807)", () => {
  const text = "x" + " \t".repeat(100_000) + "x";
  let markdown = "";
  const took = timed(() => {
    markdown = copied(text);
  });
  assertEquals(markdown, text);
  assertFasterThan(took, 500, `copying took ${took} ms`);
  assertEquals(copied("ends here \t\n　"), "ends here", "trailing whitespace is still left off");
});

Deno.test("whole characters: a cut never splits a character in two (#808)", () => {
  assertEquals(wholeCharacters("abc", 5), "abc");
  assertEquals(wholeCharacters("abc", 3), "abc");
  assertEquals(wholeCharacters("abcd", 3), "abc");
  assertEquals(wholeCharacters("a\u{1F600}", 2), "a", "the emoji across the cut is left off");
  assertEquals(wholeCharacters("a\u{1F600}b", 3), "a\u{1F600}");
  assertEquals(wholeCharacters("\u{1F600}", 1), "");
});

Deno.test("whole characters: boundary and hostile limits and text", () => {
  assertEquals(wholeCharacters("abc", 0), "");
  assertEquals(wholeCharacters("abc", -4), "");
  assertEquals(wholeCharacters("abc", 1.7), "a");
  assertEquals(wholeCharacters("abc", Number.NaN), "");
  // A lone low half left by the text itself is kept as it was; only the cut is checked.
  assertEquals(wholeCharacters("\uDE00ab", 2), "\uDE00a");
});

Deno.test("drop: sixty thousand emoji become one note of whole characters (#808)", async () => {
  const added: string[] = [];
  // One letter, then emoji of two units each, so the limit falls in the middle of one.
  const text = "a" + "\u{1F600}".repeat(60_000);
  await handleDrop(
    // A drop of that text alone, on the empty board.
    {
      types: ["text/plain"],
      files: [],
      dropEffect: "none",
      getData: (format) => format === "text/plain" ? text : "",
    },
    { point: { x: 0, y: 0 }, frame: null },
    // Ports that keep the notes added and do nothing else.
    {
      ready: () => true,
      boardPoint: (x, y) => ({ x, y }),
      frameAt: () => null,
      show: () => {},
      add: (items) => {
        for (const item of items) if ("note" in item) added.push(item.note);
        return Promise.resolve();
      },
      pasteTable: () => Promise.resolve(),
      pasteContent: () => Promise.resolve(),
      say: () => {},
    },
  );
  const [note = ""] = added;
  assert(note.isWellFormed(), "no broken character");
  assertEquals(note.length, MAX_OPERATION_TEXT - 1);
});

Deno.test("html table: a cell too large for a note makes no table, and the paste refuses it (#805)", () => {
  const huge = "<table><tr><td>" + "<blockquote>".repeat(32) + "<br>x".repeat(900_000) +
    "</td></tr></table>";
  assertEquals(htmlTable(huge), null);
  const data = {
    getData: (type: string) => type === "text/html" ? huge : "",
    setData: () => {},
  };
  // The page sends the HTML on unread, and the command refuses it by name.
  assertEquals(externalContent(data), { html: huge });
  assertEquals(htmlTable("<table><tr><td>a</td><td>b</td></tr></table>"), [["a", "b"]]);
});
