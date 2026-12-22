/**
 * @module
 * What a collapsed note's header says (#770, ADR-0159): the title falls back from the note's own
 * title to its first heading to its first line, cut at 80 characters; the summary is the last
 * result the note worked out. Hostile text (inherited property names, marks that draw nothing or
 * turn text around, markup, a million characters on one line) reads as text, safely and quickly.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { FOLDED_TEXT_LIMIT, foldedSummary, foldedTitle, shownText } from "../blocks.ts";

const ZERO_WIDTH = String.fromCodePoint(0x200b);
const RIGHT_TO_LEFT_OVERRIDE = String.fromCodePoint(0x202e);
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);
const FACE = String.fromCodePoint(0x1f600);

Deno.test("folded title: the note's own title wins, as written", () => {
  assertEquals(foldedTitle("Trip budget", "# Heading\nflights = 640"), "Trip budget");
  assertEquals(foldedTitle("  spaced  ", "x"), "  spaced  ", "an own title is never rewritten");
});

Deno.test("folded title: with no title, the first heading, then the first line", () => {
  assertEquals(foldedTitle("", "rent = 1200\n## Monthly costs\nfood = 300"), "Monthly costs");
  assertEquals(foldedTitle("", "\n\n  rent = 1200\nfood = 300"), "rent = 1200");
  assertEquals(foldedTitle("", "#Tight heading"), "Tight heading");
  assertEquals(foldedTitle("", "  ###   Indented  "), "Indented");
  // A heading with nothing on it does not win and is not a line to show.
  assertEquals(foldedTitle("", "#\n##   \nrent = 1200"), "rent = 1200");
  assertEquals(foldedTitle("", "#"), "");
  assertEquals(foldedTitle("", ""), "");
  assertEquals(foldedTitle("", " \n\t\n "), "");
});

Deno.test("folded title: Windows line ends and lone carriage returns read as text", () => {
  assertEquals(foldedTitle("", "rent = 1200\r\n# Costs\r\nfood"), "Costs");
  assertEquals(foldedTitle("", "\r\n\r\nfirst\r\n"), "first");
  assertEquals(foldedTitle("", "# A\rB"), "A B", "a lone carriage return is a space");
  assertEquals(foldedTitle("", "# A B"), "A B", "a line separator is a space");
});

Deno.test("folded title: a title from the text is cut at 80 characters, never mid character", () => {
  assertEquals(FOLDED_TEXT_LIMIT, 80);
  assertEquals(foldedTitle("", "a".repeat(200)), "a".repeat(80));
  const faces = foldedTitle("", FACE.repeat(100));
  assertEquals(Array.from(faces).length, 80);
  assert(faces.isWellFormed(), "no half of a surrogate pair is left");
  // Cutting at a space leaves no trailing space.
  assertEquals(foldedTitle("", `${"a".repeat(79)} bcd`), "a".repeat(79));
});

Deno.test("folded title: marks that draw nothing or turn text around are taken out", () => {
  assertEquals(foldedTitle(ZERO_WIDTH, "real"), "real", "an invisible title is no title");
  assertEquals(foldedTitle(`${RIGHT_TO_LEFT_OVERRIDE}${BYTE_ORDER_MARK}`, "real"), "real");
  assertEquals(foldedTitle("", `${ZERO_WIDTH}\n# ${ZERO_WIDTH}\nnext`), "next");
  assertEquals(foldedTitle("", `${RIGHT_TO_LEFT_OVERRIDE}gnp.exe`), "gnp.exe");
  assertEquals(shownText(`a${ZERO_WIDTH}b`), "ab");
});

Deno.test("folded title: markup, scripts and inherited names stay text", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) foldedTitle(word, word);
  });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(foldedTitle("", word), word.trim(), word);
    assertEquals(foldedTitle("", `# ${word}`), word.trim(), word);
  }
  assertEquals(
    foldedTitle("", "<script>alert(1)</script>"),
    "<script>alert(1)</script>",
  );
  for (const edge of TEXT_EDGES) {
    const shown = foldedTitle("", edge);
    assert(Array.from(shown).length <= FOLDED_TEXT_LIMIT, JSON.stringify(edge.slice(0, 20)));
    assertEquals(shown, shown.trim());
  }
});

Deno.test("folded title: a huge note is read only as far as a title needs", () => {
  const huge = "x".repeat(1_000_000);
  const started = performance.now();
  assertEquals(foldedTitle("", huge), "x".repeat(80));
  assertEquals(foldedTitle("", `${"\n".repeat(500_000)}late`), "");
  assertEquals(foldedTitle("", `first\n${"y\n".repeat(500_000)}# Late heading`), "first");
  assertEquals(foldedTitle("", `${"line\n".repeat(10)}# Heading`), "Heading");
  assertFasterThan(performance.now() - started, 200, "far under a frame per call");
});

Deno.test("folded summary: the last result the note worked out, errors skipped", () => {
  assertEquals(
    foldedSummary([
      { line: 0, text: "£1,200.00", error: false },
      { line: 4, text: "£1,500.00", error: false },
      { line: 6, text: "Unknown name", error: true },
      { line: 2, text: "£300.00", error: false },
    ]),
    "£1,500.00",
  );
  assertEquals(foldedSummary([]), undefined);
  assertEquals(foldedSummary([{ line: 0, text: "Unknown name", error: true }]), undefined);
  assertEquals(foldedSummary([{ line: 0, text: "  ", error: false }]), undefined);
});

Deno.test("folded summary: line numbers that are not lines, and long results", () => {
  for (const line of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, 2 ** 60, -0.5]) {
    assertEquals(
      foldedSummary([{ line: 0, text: "1", error: false }, { line, text: "bad", error: false }]),
      "1",
      String(line),
    );
  }
  assertEquals(foldedSummary([{ line: 0, text: "9".repeat(200), error: false }]), "9".repeat(80));
  assertEquals(
    foldedSummary([{ line: 0, text: `${RIGHT_TO_LEFT_OVERRIDE}<b>5</b>`, error: false }]),
    "<b>5</b>",
  );
});
