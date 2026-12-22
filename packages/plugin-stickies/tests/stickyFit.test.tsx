/**
 * @module
 * Tests for a sticky's card fitting its text (#106, ../src/stickyFittedText.ts): the card keeps
 * the sticky's stored width and height, draws its text at the size the canvas fits it at, fades
 * text it clips, and shows a title bold over the text. Hostile sizes and text draw an honest
 * card, never a throw.
 */
import "#plugin-words";
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NUMERIC_EDGES, TEXT_EDGES } from "#test-kit";
import { FALLBACK_THEME, type SceneBlock } from "@notorious/canvas/plugin";
import { pageFonts } from "@notorious/app/plugin";
import { StickyCard } from "../src/stickyCard.tsx";
import { STICKY_INSET, stickyFit } from "../src/stickyDrawing.ts";
import { stickyBoxStyle, stickyScrollbar, stickyTextStyle } from "../src/stickyFittedText.ts";

/**
 * A sticky holding `text`, at the default size unless given another.
 */
function sticky(text: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The value of `attribute` on the first element of `markup` that has it.
 */
function attribute(markup: string, name: string): string | undefined {
  return new RegExp(`${name}="([^"]*)"`).exec(markup)?.[1];
}

Deno.test("sticky fit: with no page, the canvas's typefaces", () => {
  assertEquals(pageFonts().fontSans, FALLBACK_THEME.fontSans);
});

Deno.test("sticky fit: the card draws the size the canvas fits, at its stored height", () => {
  for (const words of [1, 10, 40]) {
    const block = sticky(Array(words).fill("word").join(" "));
    const markup = renderToStaticMarkup(<StickyCard block={block} results={[]} />);
    const fit = stickyFit(block, FALLBACK_THEME);
    assertEquals(attribute(markup, "data-font-size"), String(fit.fontSize));
    assertStringIncludes(markup, `font-size:${fit.fontSize}px`);
    assertStringIncludes(markup, "height:200px");
    assertEquals(attribute(markup, "data-fit"), "fits");
  }
});

Deno.test("sticky fit: text clipped at the smallest size fades, its whole text kept", () => {
  const text = Array(1_000).fill("word").join(" ");
  const markup = renderToStaticMarkup(<StickyCard block={sticky(text)} results={[]} />);
  assertEquals(attribute(markup, "data-fit"), "clipped");
  assertStringIncludes(markup, "mask-image:linear-gradient");
  assertStringIncludes(markup, text, "the card holds the whole text, clipped by its box");
});

Deno.test("sticky fit: a title is a bold first line over the text", () => {
  const markup = renderToStaticMarkup(
    <StickyCard block={sticky("Ship it", { title: "Plan" })} results={[]} />,
  );
  assertStringIncludes(markup, `<span class="font-semibold">Plan</span>`);
  assertStringIncludes(markup, "\nShip it");
});

Deno.test("sticky fit: the box keeps the stored size; an editor's text scrolls, never fades", () => {
  assertEquals(stickyBoxStyle({ w: 300, h: 250 }).height, 250);
  assertEquals(stickyBoxStyle({ w: 1_000, h: 250 }).width, 1_000, "past the kit's 800 cap");
  const clipped = stickyFit(sticky(Array(1_000).fill("word").join(" ")), FALLBACK_THEME);
  const editing = stickyTextStyle(clipped, 200, true);
  assertEquals(editing.overflow, "auto");
  assertEquals(editing.maskImage, undefined);
  assertEquals(stickyTextStyle(clipped, 200).maxHeight, 200 - STICKY_INSET * 2);
});

Deno.test("sticky fit: an editor never shows a native scroll bar while the text fits (#1814)", () => {
  // Four short lines in a 200 sticky: the fit takes them, and the bar stays hidden even if the
  // page lays them out a few pixels taller, so the box never narrows and rewraps.
  const short = stickyFit(sticky("one\ntwo\nthree\nfour"), FALLBACK_THEME);
  assert(short.fits);
  assertEquals(stickyTextStyle(short, 200, true).scrollbarWidth, "none");
  assertEquals(stickyTextStyle(short, 200).scrollbarWidth, undefined, "a card never scrolls");
  // A trailing new line, as Enter leaves it, still fits and still shows no bar.
  const entered = stickyFit(sticky("one\ntwo\nthree\n"), FALLBACK_THEME);
  assertEquals(stickyTextStyle(entered, 200, true).scrollbarWidth, "none");
  // Only text clipped at the smallest size scrolls, with the thin bar.
  const clipped = stickyFit(sticky(Array(1_000).fill("word").join(" ")), FALLBACK_THEME);
  assertEquals(stickyTextStyle(clipped, 200, true).scrollbarWidth, "thin");
  assertEquals(stickyScrollbar({ fits: true }), "none");
});

Deno.test("sticky fit: hostile text in an editor shows no native bar while it fits", () => {
  const cases = [...TEXT_EDGES, "\n".repeat(200), "x".repeat(10_000), "a".repeat(400)];
  for (const text of cases) {
    for (const h of [200, 40, 1, Number.NaN]) {
      const fit = stickyFit(sticky(text, { h }), FALLBACK_THEME);
      const bar = stickyTextStyle(fit, h, true).scrollbarWidth;
      assertEquals(bar, fit.fits ? "none" : "thin", JSON.stringify(text.slice(0, 20)));
    }
  }
});

Deno.test("sticky fit: hostile sizes and text draw a card, never a throw", () => {
  for (const edge of NUMERIC_EDGES) {
    const box = stickyBoxStyle({ w: edge, h: edge });
    assert(typeof box.height === "number" && box.height >= 0 && Number.isFinite(box.height));
    const markup = renderToStaticMarkup(
      <StickyCard block={sticky("text", { w: edge, h: edge })} results={[]} />,
    );
    assertStringIncludes(markup, "data-fit=");
  }
  for (const text of TEXT_EDGES) {
    const markup = renderToStaticMarkup(<StickyCard block={sticky(text)} results={[]} />);
    assertStringIncludes(markup, "data-font-size=");
  }
});
