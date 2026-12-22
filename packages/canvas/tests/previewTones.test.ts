/**
 * @module
 * A board link's preview is painted with the card's own tone tokens (#1838), so a tile has the same
 * fill, edge color and edge width at 34% (the canvas's texture) and at 36% (the card's SVG). The
 * canvas's fallbacks are the light tokens, a dark theme reads the dark ones, and a tone that is not
 * one of the three reads as the plain one.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FALLBACK_LINK_TOKENS, readLinkTokens } from "../module.ts";
import {
  paintPreviewTiles,
  TILE_EDGE_WIDTH,
  type TilesContext,
  toneColor,
} from "../src/previewTiles.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import type { LinkPreview } from "../src/linkLook.ts";

const css = await Deno.readTextFile(new URL("../../ui/tokens/tokens.css", import.meta.url));

/**
 * The nth declaration of a token in the stylesheet (0 the light theme's, 1 the dark's), or an empty
 * string where it is not declared that many times, which the reader answers with its fallback.
 */
function declared(token: string, nth: number): string {
  const found = [...css.matchAll(new RegExp(String.raw`--${token}:\s*([^;]+);`, "g"))][nth]?.[1];
  return found === undefined ? "" : found.trim();
}

const THEME = { ...FALLBACK_THEME, link: FALLBACK_LINK_TOKENS };

Deno.test("preview tones: the fallbacks are the light tone tokens, the dark theme reads the dark ones", () => {
  for (
    const [nth, theme] of [0, 1].map((at) =>
      [at, readLinkTokens((token) => declared(token.replace(/^--/, ""), at))] as const
    )
  ) {
    for (const tone of ["neutral", "amber", "blue"] as const) {
      assertEquals(declared(`tone-${tone}-bg`, nth) === "", false, `${tone} is declared`);
      const fill = declared(`tone-${tone}-bg`, nth).replace("#", "");
      const edge = declared(`tone-${tone}-border`, nth).replace("#", "");
      assertEquals(theme.tones[tone].fill, Number.parseInt(fill, 16), `${tone} fill, theme ${nth}`);
      assertEquals(theme.tones[tone].edge, Number.parseInt(edge, 16), `${tone} edge, theme ${nth}`);
    }
  }
  assertEquals(
    readLinkTokens((token) => declared(token.replace(/^--/, ""), 0)).tones,
    FALLBACK_LINK_TOKENS.tones,
  );
  assertEquals(readLinkTokens(() => "").tones, FALLBACK_LINK_TOKENS.tones);
});

Deno.test("preview tones: a tone not named reads as the plain one, prototype names too", () => {
  const plain = toneColor("neutral", THEME);
  for (const word of [...PROTOTYPE_WORDS, "", "green", "AMBER"]) {
    assertEquals(toneColor(word, THEME), plain);
  }
});

Deno.test("preview tones: the canvas paints each tile in the card's fill, edge and edge width", async () => {
  const calls: string[] = [];
  const context: TilesContext = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 0,
    fillRect() {
      calls.push(`fill ${String(this.fillStyle)} ${this.globalAlpha}`);
    },
    beginPath() {},
    rect(x, y, w, h) {
      calls.push(`edge ${String(this.strokeStyle)} ${this.lineWidth} ${x},${y},${w},${h}`);
    },
    stroke() {},
  };
  const preview: LinkPreview = { key: "k", tiles: [{ x: 4, y: 5, w: 30, h: 20, tone: "blue" }] };
  paintPreviewTiles(context, preview, THEME);
  assertEquals(calls[1], "fill #e6f0fd 1");
  assertEquals(calls[2], `edge #a9c8f5 ${TILE_EDGE_WIDTH} 4,5,30,20`);
  // The card's SVG paints the same width from the same number.
  const card = await Deno.readTextFile(
    new URL("../../app/src/blocks/boardLink/preview.tsx", import.meta.url),
  );
  assertStringIncludes(card, "strokeWidth={TILE_EDGE_WIDTH}");
  assertStringIncludes(card, `export const TILE_EDGE_WIDTH = ${TILE_EDGE_WIDTH};`);
  assertStringIncludes(card, 'fill: "var(--tone-blue-bg)"');
  assertStringIncludes(card, 'edge: "var(--tone-blue-border)"');
});

Deno.test("preview tones: a deleted board's preview keeps the tones and dims the whole texture", () => {
  const alphas: number[] = [];
  const context: TilesContext = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 0,
    fillRect() {
      alphas.push(this.globalAlpha);
    },
    beginPath() {},
    rect() {},
    stroke() {},
  };
  paintPreviewTiles(
    context,
    { key: "k", tiles: [{ x: 0, y: 0, w: 5, h: 5, tone: "amber" }] },
    THEME,
    0.5,
  );
  assertEquals(alphas, [0.5, 0.5]);
});
