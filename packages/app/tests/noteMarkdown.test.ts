/**
 * @module
 * Tests of Copy as Markdown (#1840): one note copied as the Markdown export writes it, with its
 * results; several a blank line apart; a selection with no note copying nothing and saying so; a
 * refused clipboard said; the HTML beside the text showing it as written; the command's input
 * held to its schema; and prototype names and markup kept as text.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { NOTE_MARKDOWN_INPUT } from "@notorious/commands";
import { cardMarkdown } from "@notorious/model/blocks";
import { copyNoteMarkdown, type NoteMarkdownCopy, plainHtml } from "../src/noteMarkdown.ts";

/**
 * Two notes and a sticky, as the board draws them, with the first note's results.
 */
const NOTES: Readonly<Record<string, { title: string; text: string }>> = Object.freeze({
  n1: { title: "Trip", text: "flights = 400\nhotel = 3 * 120\nflights + hotel" },
  n2: { title: "", text: "**bold** idea" },
});

/**
 * The first note's results, as Solve gives them.
 */
const RESULTS = Object.freeze([
  { line: 0, text: "400", error: false },
  { line: 2, text: "760", error: false },
]);

/**
 * A copy over the notes above, recording what it writes and says.
 */
function recorder(selection: readonly string[], accepts = true) {
  const written: { text: string; html: string }[] = [];
  const said: string[] = [];
  const copy: NoteMarkdownCopy = {
    selection,
    markdown: (id) => {
      const note = Object.hasOwn(NOTES, id) ? NOTES[id] : undefined;
      return note === undefined ? null : cardMarkdown(note, id === "n1" ? RESULTS : []);
    },
    write: (text, html) => {
      written.push({ text, html });
      return Promise.resolve(accepts);
    },
    say: (message) => void said.push(messageText(message)),
  };
  return { copy, written, said };
}

Deno.test("copy as Markdown: one note is what the export writes, with its results", async () => {
  const { copy, written, said } = recorder(["n1"]);
  assert(await copyNoteMarkdown(copy));
  const note = NOTES["n1"];
  assert(note !== undefined);
  assertEquals(written[0]?.text, cardMarkdown(note, RESULTS));
  assertStringIncludes(written[0]?.text ?? "", "# Trip");
  assertStringIncludes(written[0]?.text ?? "", "760");
  assertEquals(said, ["Copied as Markdown"]);
});

Deno.test("copy as Markdown: several notes a blank line apart, and a named one alone", async () => {
  const both = recorder(["n1", "s1", "n2"]);
  assert(await copyNoteMarkdown(both.copy));
  const text = both.written[0]?.text ?? "";
  assertEquals(text.split("\n\n").at(-1), "**bold** idea\n", "the second note last");
  assert(!text.includes("sticky"), "a sticky is no note");
  const named = recorder(["n1"]);
  assert(await copyNoteMarkdown(named.copy, "n2"));
  assertEquals(named.written[0]?.text, "**bold** idea\n");
});

Deno.test("copy as Markdown: no note copies nothing, and a refused clipboard says so", async () => {
  const none = recorder(["s1"]);
  assertEquals(await copyNoteMarkdown(none.copy), false);
  assertEquals(none.written, []);
  assertEquals(none.said, ["Select a note to copy it as Markdown"]);
  const empty = recorder([]);
  assertEquals(await copyNoteMarkdown(empty.copy), false);
  const refused = recorder(["n1"], false);
  assertEquals(await copyNoteMarkdown(refused.copy), false);
  assertEquals(refused.said, ["The clipboard refused the copy"]);
});

Deno.test("hostile: markup is kept as text, prototype names are no notes, the input is held", async () => {
  assertEquals(
    plainHtml('<script>alert("x")</script>\n& more'),
    "<p>&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;<br>&#38; more</p>",
  );
  const odd = recorder(PROTOTYPE_WORDS);
  assertEquals(await copyNoteMarkdown(odd.copy), false);
  assertEquals(NOTE_MARKDOWN_INPUT.read({}, "input"), {});
  assertEquals(NOTE_MARKDOWN_INPUT.read({ id: "n1" }, "input").id, "n1");
  for (const input of [{ id: "" }, { id: "x".repeat(65) }, { id: 4 }, { id: "n1", extra: true }]) {
    assertThrows(
      () => NOTE_MARKDOWN_INPUT.read(input, "input"),
      Error,
      undefined,
      JSON.stringify(input),
    );
  }
});
