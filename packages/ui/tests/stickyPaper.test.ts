/**
 * @module
 * Tests for the sticky papers (ADR-0442, ../src/stickyPaper.ts, ../src/kitSticky.ts): the reference
 * whiteboard's sixteen measured pastels in light, the same hues as papers in dark, every ink
 * readable on its paper, the tokens declared beside the board palette in both themes, and the kit's
 * Sticky drawn as paper in every state from tokens alone.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  boardPaletteCss,
  KIT_AMENDMENTS_CSS,
  STICKY_EDGE,
  STICKY_PALETTE_NAMES,
  STICKY_PAPER,
  stickyPaperEdgeToken,
  stickyPaperInkToken,
  stickyPaperToken,
} from "../module.ts";
import { STICKY_PAPER_CSS, STICKY_SWATCH_EDGE_CSS } from "../src/kitSticky.ts";

Deno.test("sticky paper: the reference whiteboard's measured pastels in light, light yellow #fff79e first among them", () => {
  assertEquals(STICKY_PAPER.light.light_yellow.fill, "#fff79e");
  assertEquals(STICKY_PAPER.light.yellow.fill, "#ffe86d");
  assertEquals(STICKY_PAPER.light.black, { fill: "#151515", ink: "#ffffff" });
  assertEquals(Object.keys(STICKY_PAPER.light).sort(), [...STICKY_PALETTE_NAMES].sort());
  assertEquals(Object.keys(STICKY_PAPER.dark).sort(), [...STICKY_PALETTE_NAMES].sort());
});

Deno.test("sticky paper: every ink reads 4.5:1 or better on its paper in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const name of STICKY_PALETTE_NAMES) {
      const { fill, ink } = STICKY_PAPER[theme][name];
      const ratio = contrastRatio(fill, ink);
      assert(ratio >= 4.5, `${theme} ${name} ${ratio}`);
    }
  }
});

Deno.test("sticky paper: a dark paper is still a paper, never a dark tile", () => {
  // Every colored paper stays light enough to read as paper on the dark board (#111113).
  for (const name of STICKY_PALETTE_NAMES) {
    if (name === "black") continue;
    assert(contrastRatio(STICKY_PAPER.dark[name].fill, "#111113") >= 4.5, name);
    assertEquals(STICKY_PAPER.dark[name].ink, "#1a1a1a", name);
  }
});

Deno.test("sticky paper: its tokens are declared beside the palette in both themes", () => {
  assertEquals(stickyPaperToken("light_yellow"), "board-sticky-light-yellow");
  assertEquals(stickyPaperInkToken("dark_blue"), "board-sticky-dark-blue-ink");
  const css = boardPaletteCss({ followSystem: true });
  assertStringIncludes(css, "--board-sticky-light-yellow: #fff79e;");
  assertStringIncludes(css, "--board-sticky-light-yellow: #d9d286;");
  assertStringIncludes(css, "--board-sticky-black-ink: #f4f4f1;");
  // The palette's own tokens are unchanged by the papers.
  assertStringIncludes(css, "--board-color-light-yellow: #fef5d6;");
  for (const word of PROTOTYPE_WORDS) assert(!css.includes(`--board-sticky-${word}:`), word);
});

Deno.test("sticky paper: the kit's Sticky is paper in every state, from tokens alone", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, STICKY_PAPER_CSS);
  for (const state of ["", ":hover", '[data-selected="true"]', '[data-editing="true"]']) {
    assertStringIncludes(STICKY_PAPER_CSS, `:root .nui-sticky.nui-item${state}`);
  }
  assertStringIncludes(STICKY_PAPER_CSS, "box-shadow: var(--shadow-sticky)");
  assertStringIncludes(STICKY_PAPER_CSS, "--nui-item-radius: var(--radius-sticky)");
  assertStringIncludes(STICKY_PAPER_CSS, "border-width: 0");
  // Forced colors keep an edge, as the canvas's forced theme draws one (#2176).
  assertStringIncludes(STICKY_PAPER_CSS, "@media (forced-colors: active)");
  assertStringIncludes(STICKY_PAPER_CSS, "border: 1px solid CanvasText");
  assertStringIncludes(STICKY_PAPER_CSS, "padding: var(--sticky-padding)");
  assertStringIncludes(STICKY_PAPER_CSS, "var(--sticky-wash)");
  assert(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(STICKY_PAPER_CSS));
});

Deno.test("sticky paper: each flyout swatch has an edge of its own hue in both themes (ADR-0461)", () => {
  // Light: the reference whiteboard's measured edges; each is darker than its paper, so the swatch
  // reads as paper.
  for (const name of STICKY_PALETTE_NAMES) {
    for (const theme of ["light", "dark"] as const) {
      const edge = STICKY_EDGE[theme][name];
      assert(/^#[0-9a-f]{6}$/.test(edge), `${theme} ${name}: ${edge}`);
      const fill = STICKY_PAPER[theme][name].fill;
      assert(contrastRatio(edge, "#ffffff") !== contrastRatio(fill, "#ffffff"), name);
    }
  }
  assertEquals(STICKY_EDGE.light.light_yellow, "#ba8a12");
  assertEquals(stickyPaperEdgeToken("dark_green"), "board-sticky-dark-green-edge");
  const css = boardPaletteCss({ followSystem: true });
  assertStringIncludes(css, "--board-sticky-light-yellow-edge: #ba8a12;");
  assertStringIncludes(css, "--board-sticky-light-yellow-edge: #98935e;");
  // One rule a color keys on the swatch cell's data-color, reading its own edge token.
  assertEquals(STICKY_SWATCH_EDGE_CSS.split("\n").length, STICKY_PALETTE_NAMES.length);
  assertStringIncludes(
    STICKY_SWATCH_EDGE_CSS,
    '[data-color="board-sticky-pink"] .nui-tool-flyout__swatch { box-shadow: inset 0 0 0 1px var(--board-sticky-pink-edge); }',
  );
  assertStringIncludes(KIT_AMENDMENTS_CSS, STICKY_SWATCH_EDGE_CSS);
});
