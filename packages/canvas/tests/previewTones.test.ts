/**
 * @module
 * A board link's preview is painted with the card's own tone tokens (#1838), so a tile has the same
 * fill, edge color and edge width at 34% (the canvas's texture) and at 36% (the card's SVG). The
 * canvas's fallbacks are the light tokens, a dark theme reads the dark ones, and a tone that is not
 * one of the three reads as the plain one.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { STICKY_COLORS } from "@notorious/model/blocks";
import { FALLBACK_LINK_TOKENS, readLinkTokens } from "../module.ts";
import {
  paintPreviewTiles,
  TILE_EDGE_WIDTH,
  tileColor,
  type TilesContext,
  toneColor,
} from "../src/previewTiles.ts";
import { FALLBACK_STICKY_PAPER, FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { layoutPreview, type LinkPreview } from "../src/linkLook.ts";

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

Deno.test("preview tones: a sticky's tile is painted in its own paper, not its tone (#4118)", () => {
  for (const name of STICKY_COLORS) {
    const paper = FALLBACK_STICKY_PAPER.colors.get(name)?.fill;
    assertEquals(paper === undefined, false, `${name} has a paper`);
    // Paper has no edge, so the edge is the fill and the tile keeps the card's flat look.
    assertEquals(tileColor({ tone: "amber", color: name }, THEME), { fill: paper, edge: paper });
  }
  // A custom color is drawn as stored, in any theme.
  assertEquals(tileColor({ tone: "amber", color: "#12ab9f" }, THEME), {
    fill: 0x12ab9f,
    edge: 0x12ab9f,
  });
  // No color is the tone, as every summary an older core kept.
  assertEquals(tileColor({ tone: "blue" }, THEME), toneColor("blue", THEME));
});

Deno.test("preview tones: a theme's own papers are the ones the tile takes, dark included", () => {
  const dark = {
    ...THEME,
    stickyPaper: {
      ...FALLBACK_STICKY_PAPER,
      colors: new Map([["light_blue", { fill: 0x123456, ink: 0xffffff }]]),
    },
  };
  assertEquals(tileColor({ tone: "amber", color: "light_blue" }, dark).fill, 0x123456);
  // A name the theme's papers lack falls back to the tone rather than to black.
  assertEquals(tileColor({ tone: "amber", color: "yellow" }, dark), toneColor("amber", dark));
});

Deno.test("preview tones: a color that is no paper keeps the tone, prototype names and markup too", () => {
  const plain = toneColor("amber", THEME);
  for (
    const color of [
      ...PROTOTYPE_WORDS,
      "",
      "Yellow",
      "light yellow",
      "#12AB9F",
      "#fff",
      "red;}",
      "url(#a)",
      "<b>",
      "white",
    ]
  ) {
    assertEquals(tileColor({ tone: "amber", color }, THEME), plain, color);
  }
});

Deno.test("preview tones: the canvas paints a sticky tile in its paper, fill and edge", () => {
  const calls: string[] = [];
  const context: TilesContext = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 0,
    fillRect() {
      calls.push(`fill ${String(this.fillStyle)}`);
    },
    beginPath() {},
    rect() {
      calls.push(`edge ${String(this.strokeStyle)}`);
    },
    stroke() {},
  };
  const preview = layoutPreview("board", [
    { x: 0, y: 0, w: 30, h: 30, tone: "amber", color: "light_blue" },
    { x: 40, y: 0, w: 30, h: 30, tone: "amber", color: "light_pink" },
    { x: 80, y: 0, w: 30, h: 30, tone: "amber" },
  ]);
  assertEquals(preview === null, false);
  if (preview === null) return;
  paintPreviewTiles(context, preview, THEME);
  const hex = (value: number | undefined) => `#${(value ?? 0).toString(16).padStart(6, "0")}`;
  const blue = hex(FALLBACK_STICKY_PAPER.colors.get("light_blue")?.fill);
  const pink = hex(FALLBACK_STICKY_PAPER.colors.get("light_pink")?.fill);
  assertEquals(calls.slice(1, 3), [`fill ${blue}`, `edge ${blue}`]);
  assertEquals(calls.slice(3, 5), [`fill ${pink}`, `edge ${pink}`]);
  assertEquals(blue === pink, false, "two sticky colors are two fills");
  // The third has no color and is the amber tone's.
  assertEquals(calls[5], "fill #fef5d6");
});

Deno.test("preview layout: a tile's color is kept only when a card can paint it, and moves the key (#4118)", () => {
  const tile = { x: 0, y: 0, w: 50, h: 50, tone: "amber" };
  const tiles = [tile];
  const none = layoutPreview("board", tiles);
  const blue = layoutPreview("board", [{ ...tile, color: "light_blue" }]);
  const pink = layoutPreview("board", [{ ...tile, color: "light_pink" }]);
  assertEquals(blue?.tiles[0]?.color, "light_blue");
  assertEquals(layoutPreview("board", [{ ...tile, color: "#12ab9f" }])?.tiles[0]?.color, "#12ab9f");
  // A texture painted for one color is never shown for another.
  assertEquals(new Set([none?.key, blue?.key, pink?.key]).size, 3);
  for (const color of [...PROTOTYPE_WORDS, "", "white", "Blue", "#FFF", "red;}", "<b>"]) {
    const read = layoutPreview("board", [{ ...tile, color }]);
    assertEquals(read?.tiles[0] !== undefined && "color" in read.tiles[0], false, color);
    assertEquals(read?.key, none?.key, color);
  }
  assertEquals(layoutPreview("board", [{ ...tile, color: undefined }])?.key, none?.key);
});
