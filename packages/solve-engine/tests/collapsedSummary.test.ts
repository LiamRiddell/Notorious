/**
 * @module
 * What a collapsed note's header says follows the note as Solve Engine works it out
 * (docs/features/collapsible-cards.md, #1509): when a name a line depends on changes, the last
 * result the header shows changes with it; its Total, when the note has one, changes the same way;
 * a line Solve cannot answer is not an answer; and a note whose first line is an expression is
 * named by that line. Hostile: dependency names that are inherited property names and a chain of
 * a thousand dependent lines, worked out inside a frame's budget.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { foldedSummary, foldedTitle } from "@notorious/model/blocks";
import { evaluateNote, makeEngine, noteTotal, parseNote } from "../engine.ts";
import { NOW } from "./ratesFixture.ts";

/**
 * The header answer for `text`: the last result the collapsed note worked out, and its Total.
 */
function headerOf(text: string): { summary: string | undefined; total: string | undefined } {
  const engine = makeEngine();
  try {
    const results = evaluateNote(engine, text);
    const { parsed, state } = parseNote(engine, text);
    return {
      summary: foldedSummary(results),
      total: noteTotal(engine, parsed, state, NOW) ?? undefined,
    };
  } finally {
    engine.clear();
  }
}

Deno.test("collapsed summary: the last result follows a name its line depends on", () => {
  const before = headerOf("rent = 1200 GBP\nfood = 300 GBP\nrent + food");
  assertEquals(before.summary, "£1,500.00");
  // A line built on names has no Total: its amount is already counted in the lines it reads.
  assertEquals(before.total, undefined);
  const after = headerOf("rent = 1200 GBP\nfood = 450 GBP\nrent + food");
  assertEquals(after.summary, "£1,650.00", "the summary moves with the name it depends on");
  const moved = headerOf("rent = 900 GBP\nfood = 450 GBP\nrent + food");
  assertEquals(moved.summary, "£1,350.00");
});

Deno.test("collapsed summary: a Total follows the amounts it adds", () => {
  assertEquals(headerOf("2 km\n300 m").total, "2.30 km");
  assertEquals(headerOf("2 km\n500 m").total, "2.50 km");
  // The summary is the last answered line in either case; the card shows the Total first.
  assertEquals(headerOf("2 km\n500 m").summary, "500.00 m");
});

Deno.test("collapsed summary: a dependency that stops answering leaves no stale answer", () => {
  assertEquals(headerOf("price = 10 GBP\nprice * 3").summary, "£30.00");
  // Break the name the last line reads: the header falls back to the last line that answers.
  const broken = headerOf("price = \nsome words\nprice * 3");
  assert(broken.summary === undefined || broken.summary !== "£30.00", String(broken.summary));
  assertEquals(headerOf("just words\nmore words").summary, undefined);
});

Deno.test("collapsed title: a note whose first line is an expression is named by that line", () => {
  assertEquals(foldedTitle("", "2 + 3 * 4\nsecond"), "2 + 3 * 4");
  assertEquals(
    foldedTitle("", "flights = 2 * 640 GBP\nhotel = 5 * 120 GBP"),
    "flights = 2 * 640 GBP",
  );
  assertEquals(foldedTitle("", "- 2 + 3\nnext"), "- 2 + 3");
  assertEquals(foldedTitle("", "(((1)))"), "(((1)))");
  // A heading further down still names the note before any expression does; an own title wins.
  assertEquals(foldedTitle("", "2 + 3\n# Costs\n4 + 5"), "Costs");
  assertEquals(foldedTitle("My costs", "2 + 3"), "My costs");
  // The name does not change as the expression's answer does, only as its text does.
  const first = foldedTitle("", "price = 10 GBP\nprice * 3");
  const second = foldedTitle("", "price = 20 GBP\nprice * 3");
  assertEquals([first, second], ["price = 10 GBP", "price = 20 GBP"]);
});

Deno.test("collapsed title: an expression is cut at 80 characters and never shown as markup", () => {
  const long = foldedTitle("", `${"1 + ".repeat(60)}1`);
  assertEquals(Array.from(long).length <= 80, true);
  assertEquals(foldedTitle("", "<b>1</b> + <script>2</script>"), "<b>1</b> + <script>2</script>");
});

Deno.test("collapsed summary: hostile: inherited property names as dependencies read as names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(each))) {
      const header = headerOf(`${word} = 2 GBP\n${word} * 3`);
      assert(
        header.summary === undefined || header.summary === "£6.00",
        `${word}: ${header.summary}`,
      );
    }
  });
});

Deno.test("collapsed summary: hostile: a chain of a thousand dependent lines is worked out within a frame", () => {
  const lines = ["v0 = 1 GBP"];
  for (let each = 1; each <= 1_000; each++) lines.push(`v${each} = v${each - 1} + 1 GBP`);
  lines.push("v1000");
  const started = performance.now();
  const header = headerOf(lines.join("\n"));
  assertEquals(header.summary, "£1,001.00");
  assertFasterThan(performance.now() - started, 1_000, "far from a stall");
});
