/**
 * `board.note.read` (#1742, note.md section 13): the lines of a note with their kinds, and the
 * results and Total a worker gave them. The input is an id and nothing else; a block that is not
 * there or is no note is refused with its code; a hostile text reads as lines and nothing runs.
 */
import { assert, assertEquals } from "@std/assert";
import type { BlocksMessage } from "@notorious/protocol";
import { cardMarkdown } from "@notorious/model/blocks";
import {
  MAX_NOTE_READ_LINES,
  NOTE_READ_INPUT,
  noteReadAnswer,
  type NoteReadLine,
  notesToWork,
} from "../src/noteReadPlans.ts";
import { createRegistry } from "../module.ts";

/**
 * A read holding a note `n` with `text`, and a sticky `s`.
 */
function reply(text: string): BlocksMessage {
  const base = {
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
  return {
    type: "blocks",
    id: 1,
    board: "01JB8Q00000000000000000BRD",
    seq: 3,
    blocks: [
      { ...base, id: "n", kind: "note", title: "Trip", text },
      { ...base, id: "s", kind: "sticky", title: "", text },
    ],
    connectors: [],
  };
}

/**
 * The value of an answer that is not a refusal.
 */
function valueOf(answer: ReturnType<typeof noteReadAnswer>): Record<string, unknown> {
  assert(answer.ok, "the answer is a note");
  return { ...answer.value };
}

Deno.test("board.note.read: is a registered read named for its tool", () => {
  const command = createRegistry().get("board.note.read");
  assert(command !== undefined && command.kind === "request" && command.effect === "read");
  assertEquals(command.works?.({ id: "n" }, reply("a")), [{ id: "n", text: "a" }]);
  assertEquals(command.request({ id: "n" }), { type: "read", blocks: ["n"] });
});

Deno.test("board.note.read: each line's kind, level, check state and words", () => {
  const text = "# Plan\n**bold** words\n- [ ] one\n- [x] two\n> said\n---\n\n- item\n1. first";
  const value = valueOf(noteReadAnswer({ id: "n" }, reply(text), undefined));
  const lines = linesOf(value);
  assertEquals(
    lines.map((line) => line.kind),
    ["heading", "prose", "check", "check", "quote", "divider", "blank", "bullet", "ordered"],
  );
  assertEquals(lines[0]?.level, 1);
  assertEquals(lines[1]?.words, "bold words");
  assertEquals([lines[2]?.checked, lines[3]?.checked], [false, true]);
  assertEquals(lines[4]?.words, "said");
  assertEquals(value["solve"], false);
  assertEquals(value["truncated"], false);
  assertEquals(value["total"], undefined);
});

Deno.test("board.note.read: worked results join their lines and the Total comes with them", () => {
  const worked = {
    lines: [{ line: 1, text: "680 GBP", error: false }, { line: 2, text: "Error", error: true }],
    total: "680 GBP",
  };
  const answer = noteReadAnswer({ id: "n" }, reply("title\nflights = 680 GBP\n1 / 0"), worked);
  const value = valueOf(answer);
  assertEquals(value["solve"], true);
  assertEquals(value["total"], "680 GBP");
  const lines = linesOf(value);
  assertEquals(lines[0]?.result, undefined);
  assertEquals([lines[1]?.result, lines[1]?.error], ["680 GBP", false]);
  assertEquals([lines[2]?.result, lines[2]?.error], ["Error", true]);
  assert(answer.ok && answer.summary === "Note, Trip, 3 lines, Total 680 GBP");
});

Deno.test("board.note.read: a result for a line the note lacks is left out, never read past the text", () => {
  const worked = { lines: [{ line: 99, text: "1", error: false }] };
  const value = valueOf(noteReadAnswer({ id: "n" }, reply("one"), worked));
  const lines = linesOf(value);
  assertEquals(lines.length, 1);
  assertEquals(lines[0]?.result, undefined);
});

Deno.test("board.note.read: a block that is missing or no note is refused with its code", () => {
  const missing = noteReadAnswer({ id: "gone" }, reply("a"), undefined);
  assert(!missing.ok && missing.code === "missing");
  const sticky = noteReadAnswer({ id: "s" }, reply("a"), undefined);
  assert(!sticky.ok && sticky.code === "bad_block");
  assertEquals(notesToWork({ id: "s" }, reply("a")), []);
  assertEquals(notesToWork({ id: "gone" }, reply("a")), []);
});

Deno.test("board.note.read: a note of thousands of lines is cut at the most, and says so", () => {
  const long = "x\n".repeat(MAX_NOTE_READ_LINES + 10);
  const value = valueOf(noteReadAnswer({ id: "n" }, reply(long), undefined));
  const lines = linesOf(value);
  assertEquals(lines.length, MAX_NOTE_READ_LINES);
  assertEquals(value["truncated"], true);
});

Deno.test("board.note.read: script-shaped and look-alike text reads as words, never as markup", () => {
  const text = "<script>alert(1)</script>\n[x](javascript:alert(1))\n‮- [x] reversed\n__proto__";
  const value = valueOf(noteReadAnswer({ id: "n" }, reply(text), undefined));
  const lines = linesOf(value);
  assertEquals(lines[0]?.words, "<script>alert(1)</script>");
  assertEquals(lines[1]?.kind, "prose");
  // A right to left mark before the dash makes it prose, not a checklist item.
  assertEquals(lines[2]?.kind, "prose");
  // Double underscores are bold in Markdown: the words are read, and no object is touched.
  assertEquals(lines[3]?.words, "proto");
});

Deno.test("board.note.read: the input is one id, and anything else is refused", () => {
  assertEquals(NOTE_READ_INPUT.read({ id: "n1" }, "input"), { id: "n1" });
  for (
    const bad of [{}, { id: "" }, { id: "a b" }, { id: "x".repeat(65) }, { id: 4 }, {
      id: "n",
      z: 1,
    }]
  ) {
    let refused = false;
    try {
      NOTE_READ_INPUT.read(bad, "input");
    } catch (error) {
      refused = error instanceof Error;
    }
    assert(refused, JSON.stringify(bad));
  }
});

/**
 * The lines an answer's value holds.
 */
function linesOf(value: Record<string, unknown>): NoteReadLine[] {
  const lines = value["lines"];
  assert(Array.isArray(lines), "the answer lists lines");
  return lines;
}

Deno.test("board.note.read: the markdown is what the export writes for the note, with its results", () => {
  const text = "flights = 680 GBP\nhotel = 560 GBP\nnotes";
  const worked = {
    lines: [{ line: 0, text: "680 GBP", error: false }, { line: 1, text: "Error", error: true }],
    total: "680 GBP",
  };
  const answer = noteReadAnswer({ id: "n" }, reply(text), worked);
  const markdown = answer.ok ? answer.value["markdown"] : undefined;
  // The same text the Markdown export writes: the title a heading, a result after its line, an
  // error's result left out.
  assertEquals(markdown, cardMarkdown({ title: "Trip", text }, worked.lines));
  assert(typeof markdown === "string" && markdown.startsWith("# Trip\n\n"), String(markdown));
  assert(markdown.includes("680 GBP"), "the result sits after its line");
  // With no Solve the Markdown is the title and the text alone.
  assertEquals(
    valueOf(noteReadAnswer({ id: "n" }, reply(text), undefined))["markdown"],
    "# Trip\n\n" + text + "\n",
  );
});
