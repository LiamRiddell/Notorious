/**
 * @module
 * Tests for a note's height on the page (ADR-0087, ../src/blocks/note/card.tsx): its card is
 * at least its stored height, which its handles set, and grows past it with its content; a
 * folded note is only its header; a height that is no size holds the card to nothing.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import { assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NUMERIC_EDGES } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NoteCard, noteHeight } from "../src/blocks/note/card.tsx";
import { drawnBlock } from "../src/kitCards/kitCard.tsx";

/**
 * A note at its default width, `h` high.
 */
function note(h: number, collapsed = false): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h,
    title: "Trip",
    text: "flights = 420\nhotel = 3 * 95",
    parent: null,
    collapsed,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("note height: the card is at least its stored height", () => {
  assertEquals(noteHeight(note(400)), { minHeight: 400 });
  assertStringIncludes(
    renderToStaticMarkup(<NoteCard block={note(400)} results={[]} />),
    "min-height:400px",
  );
});

Deno.test("note header: the card's own header row is hidden by a box round the kit item", () => {
  const open = renderToStaticMarkup(<NoteCard block={note(200)} results={[]} />);
  // The classes reach the page on our own box, since the kit drops a class name holding `>`.
  assertStringIncludes(open, 'data-under-header="true"');
  assertStringIncludes(open, "nui-item\\_\\_header]:hidden");
  assertStringIncludes(open, "nui-note\\_\\_body]:border-t-0");
  // The kit's sheet sits under Tailwind's utilities (`@layer kit`, #2026), so neither needs `!`.
  assertStringIncludes(open, "header]:hidden ");
  assertStringIncludes(open, 'border-t-0"');
  const folded = renderToStaticMarkup(<NoteCard block={note(200, true)} results={[]} />);
  assertStringIncludes(folded, "nui-item\\_\\_heading]:invisible");
  assertEquals(folded.includes("nui-item\\_\\_header]:hidden"), false, "the strip stays");
});

Deno.test("note height: a folded note is only its header", () => {
  assertEquals(noteHeight(note(400, true)), {});
});

Deno.test("note height: a height that is no size holds the card to nothing", () => {
  for (const edge of [...NUMERIC_EDGES, Number.NaN, 0, -1]) {
    const height = noteHeight(note(edge));
    if (Number.isFinite(edge) && edge > 0) assertEquals(height, { minHeight: edge });
    else assertEquals(height, {}, String(edge));
  }
});

Deno.test("note height: a dragged handle draws the card at the scene's height", () => {
  // A card whose height is a minimum is drawn at the height the scene draws, not measured.
  assertEquals(drawnBlock(note(180), { w: 320, h: 500 }, false).h, 500);
});

Deno.test("note card: a folded untitled note is named by its text and shows its last answer", () => {
  const folded = {
    ...note(400, true),
    title: "",
    text: "# Monthly costs\nrent = 1200\nrent + 300",
  };
  const results = [
    { line: 1, text: "1,200", error: false },
    { line: 2, text: "£1,500.00", error: false },
  ];
  const markup = renderToStaticMarkup(<NoteCard block={folded} results={results} />);
  assertStringIncludes(markup, "Monthly costs");
  assertStringIncludes(markup, "£1,500.00");
  assertEquals(markup.includes("Untitled note"), false);
  // Open, the same note keeps its own empty title: its text is on show below it.
  const open = renderToStaticMarkup(
    <NoteCard block={{ ...folded, collapsed: false }} results={results} />,
  );
  assertStringIncludes(open, "Untitled note");
});

Deno.test("note card: a folded note with a Total shows the Total, not its last answer", () => {
  const folded = { ...note(400, true), text: "rent = 1200\nfood = 300\nTotal: rent + food" };
  const results = [
    { line: 0, text: "1,200", error: false },
    { line: 1, text: "300", error: false },
    { line: 2, text: "1,500", error: false },
  ];
  const markup = renderToStaticMarkup(<NoteCard block={folded} results={results} />);
  assertStringIncludes(markup, "1,500");
  assertStringIncludes(markup, "Total");
});

Deno.test("note card: a folded note with hostile text names itself as text", () => {
  const folded = { ...note(400, true), title: "", text: "<script>alert(1)</script>\nx = 1" };
  const markup = renderToStaticMarkup(<NoteCard block={folded} results={[]} />);
  assertStringIncludes(markup, "&lt;script&gt;alert(1)&lt;/script&gt;");
  assertEquals(markup.includes("<script>"), false);
});

Deno.test("note card: a folded note someone else edited shows the activity dot, an open one never", () => {
  const dot = "Changed since you looked";
  const folded = renderToStaticMarkup(<NoteCard block={note(400, true)} results={[]} activity />);
  assertStringIncludes(folded, dot);
  // Open, its content is on show, so there is nothing to catch up on.
  const open = renderToStaticMarkup(<NoteCard block={note(400)} results={[]} activity />);
  assertEquals(open.includes(dot), false);
  const quiet = renderToStaticMarkup(<NoteCard block={note(400, true)} results={[]} />);
  assertEquals(quiet.includes(dot), false);
});
