/**
 * @module
 * The rules of a note's quote and divider lines on the canvas (`noteRules.ts`, #1742, #1839): a
 * divider's 1 pixel hairline across the middle of its 24 row and a quote's 2 pixel bar down its row,
 * at the card's side padding, for the rows that fit and no other. Boundary: no text, a collapsed
 * note, rows past the card's bottom. Hostile: a million characters, markers with no text, script and
 * prototype words as lines, a width too small to hold a rule.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import type { ShapePen } from "../src/blocks/drawing.ts";
import { NOTE_BODY_INSET, noteTextStyle } from "../src/blocks/note.ts";
import { drawNoteRules, noteRules } from "../src/noteRules.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A note of `text`, `w` by `h`.
 */
function note(text: string, w = 320, h = 180, collapsed = false): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w,
    h,
    title: "",
    text,
    parent: null,
    collapsed,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * The rules of `block` in the fallback theme.
 */
function rulesOf(block: SceneBlock) {
  return noteRules(block, noteTextStyle(block, FALLBACK_THEME), NOTE_BODY_INSET);
}

Deno.test("note rules: a divider is a hairline across the middle of its row, a quote a bar down its row", () => {
  const rules = rulesOf(note("intro\n---\n> said\nafter"));
  // Rows start 9 down, each 24 high: the divider is row 1, the quote row 2.
  assertEquals(rules, [
    { kind: "divider", x: 17, y: 9 + 24 + 11, w: 320 - 34, h: 1 },
    { kind: "quote", x: 17, y: 9 + 48, w: 2, h: 24 },
  ]);
});

Deno.test("note rules: no text, a collapsed note and prose have no rule", () => {
  assertEquals(rulesOf(note("")), []);
  assertEquals(rulesOf(note("---\n> q", 320, 180, true)), []);
  assertEquals(rulesOf(note("plain\n- item\n**bold**\n- [ ] task")), []);
});

Deno.test("note rules: only the rows that fit in the card have a rule", () => {
  // 80 high holds three rows (80 less the 9 above and below, 62 over 24).
  const rules = rulesOf(note("a\n---\nb\n---\n> q", 320, 80));
  assertEquals(rules.length, 1);
  assertEquals(rules[0]?.kind, "divider");
});

/**
 * A pen that keeps each rect and the color it is filled with, and draws nothing else.
 */
function recordingPen(drawn: string[]): ShapePen {
  const pen: ShapePen = {
    rect: (x, y, w, h) => {
      drawn.push(`${x},${y},${w},${h}`);
      return pen;
    },
    roundRect: () => pen,
    circle: () => pen,
    ellipse: () => pen,
    poly: () => pen,
    moveTo: () => pen,
    lineTo: () => pen,
    fill: (paint) => {
      drawn.push(`color ${String(paint.color)}`);
      return pen;
    },
    stroke: () => pen,
  };
  return pen;
}

Deno.test("note rules: drawn into the pen as one rect each, in the theme's border colors", () => {
  const drawn: string[] = [];
  const block = note("---\n> q");
  // The divider takes the border color, the quote the strong border color.
  drawNoteRules(
    recordingPen(drawn),
    block,
    noteTextStyle(block, FALLBACK_THEME),
    NOTE_BODY_INSET,
    FALLBACK_THEME,
  );
  assertEquals(drawn, [
    `17,${9 + 11},286,1`,
    `color ${FALLBACK_THEME.border}`,
    `17,${9 + 24},2,24`,
    `color ${FALLBACK_THEME.frameBorder}`,
  ]);
});

Deno.test("note rules: hostile text and sizes give rules or none, never a crash", () => {
  for (
    const text of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "<script>---</script>", "> ".repeat(500)]
  ) {
    for (const rule of rulesOf(note(text))) {
      assert(rule.w >= 0 && rule.h > 0 && Number.isFinite(rule.y));
    }
  }
  // A card too narrow for a divider's inset gives it no width, not a negative one.
  assertEquals(rulesOf(note("---", 10, 100))[0]?.w ?? 0, 0);
  // A million lines are placed by the rows that fit, so it is cheap.
  const started = performance.now();
  assert(rulesOf(note("---\n".repeat(1_000_000), 320, 180)).length <= 7);
  assertFasterThan(performance.now() - started, 500, "a huge note costs only the rows that fit");
});
