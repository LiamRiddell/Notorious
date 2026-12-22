/**
 * @module
 * The header's summary slot (design specification §3.4, #1742): a note's Total after its title,
 * the slot and its gap absent when the kind has none or Solve worked none out, the width a summary
 * adds to the full pill, and a hostile summary kept to the room it is given.
 */
import { assert, assertEquals } from "@std/assert";
import { NOTE_DRAWING } from "../src/blocks/note.ts";
import { canvasWords, setCanvasWords } from "../src/canvasWords.ts";
import { shownLabel } from "../src/drawnLabels.ts";
import {
  ESTIMATED_SUMMARY_CHARACTER_PIXELS,
  fullHeaderWidth,
  HEADER_FIXED_PIXELS,
  HEADER_SUMMARY_GAP,
  HEADER_SUMMARY_ROOM,
} from "../src/headerWidths.ts";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "../src/blocks/drawing.ts";
import { NO_STYLE } from "@notorious/model/blocks";

/**
 * A note with a title.
 */
function note(): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 400,
    h: 200,
    title: "Budget",
    text: "Flights: 2 * 420",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The label the scene would draw for the note at zoom 1, given its Total.
 */
function drawn(total: string | undefined) {
  const block = note();
  const label = NOTE_DRAWING.nameLabel;
  assert(label !== null);
  const shown = shownLabel(block.id, label, block, block, 1, false, undefined, total);
  assert(shown !== null);
  return shown;
}

Deno.test("header summary: a note shows its Total after its title, and none without one", () => {
  assertEquals(drawn("1,240.00").summary, "Total 1,240.00");
  assertEquals(drawn(undefined).summary, "");
  assertEquals(drawn("").summary, "");
  assertEquals(drawn("   ").summary, "");
});

Deno.test("header summary: the same Total gives the same label, another Total another", () => {
  const first = drawn("10");
  assert(drawn("10") === first, "a cull hands back the label it drew before");
  assert(drawn("11") !== first);
});

Deno.test("header summary: the words come from the catalog the app hands in", () => {
  try {
    setCanvasWords({ total: (value) => `Gesamt ${value}` });
    assertEquals(drawn("5").summary, "Gesamt 5");
    assertEquals(canvasWords().total("5"), "Gesamt 5");
  } finally {
    setCanvasWords();
  }
  assertEquals(canvasWords().total("5"), "Total 5");
});

Deno.test("header summary: the pill is wider by the gap and the summary, at most the summary's room", () => {
  const plain = fullHeaderWidth("abc");
  assertEquals(plain, fullHeaderWidth("abc", ""));
  const short = fullHeaderWidth("abc", "12");
  assertEquals(short, plain + HEADER_SUMMARY_GAP + 2 * ESTIMATED_SUMMARY_CHARACTER_PIXELS);
  const long = fullHeaderWidth("abc", "9".repeat(500));
  assertEquals(long, plain + HEADER_SUMMARY_GAP + HEADER_SUMMARY_ROOM);
  assert(HEADER_FIXED_PIXELS < plain);
});

Deno.test("header summary: hostile summaries are widths, never a crash", () => {
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "<script>x</script>"]) {
    const width = fullHeaderWidth("t", word);
    assert(Number.isFinite(width) && width >= fullHeaderWidth("t"), word);
    assert(width <= fullHeaderWidth("t") + HEADER_SUMMARY_GAP + HEADER_SUMMARY_ROOM, word);
  }
  // Not a string: no summary and no width.
  assertEquals(fullHeaderWidth("t", Reflect.get({}, "none")), fullHeaderWidth("t"));
});
