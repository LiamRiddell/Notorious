/**
 * @module
 * The board in Windows high contrast and with more contrast (#230, ADR-0114): under forced colors
 * every color the scene draws is a system color, the selection and guides in Highlight, padlocks
 * in Mark and the palette in Canvas with CanvasText ink; more contrast widens the selection's
 * outlines and strengthens the grid; the page's queries are read and followed. Hostile: system
 * colors that cannot be read, a page with no matchMedia, and palette names that are prototype
 * words.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type ContrastQuery,
  FALLBACK_THEME,
  followContrast,
  forcedSceneTheme,
  gridColor,
  moreContrastTheme,
  pageContrast,
  pageSceneTheme,
  type SystemColor,
} from "../module.ts";

/**
 * Windows' High Contrast White, as a browser reads it.
 */
const WHITE: Readonly<Record<SystemColor, number>> = {
  Canvas: 0xffffff,
  CanvasText: 0x000000,
  Highlight: 0x37006e,
  HighlightText: 0xffffff,
  GrayText: 0x600000,
  Mark: 0xffff00,
};

Deno.test("forced colors: the board in system colors, selection and guides in Highlight", () => {
  const theme = forcedSceneTheme(FALLBACK_THEME, (color) => WHITE[color]);
  assertEquals(
    [theme.canvas, theme.card, theme.sticky, theme.frameFill, theme.handle],
    [0xffffff, 0xffffff, 0xffffff, 0xffffff, 0xffffff],
  );
  assertEquals(
    [theme.cardForeground, theme.border, theme.frameBorder, theme.connector, theme.error],
    [0, 0, 0, 0, 0],
  );
  assertEquals([theme.selection, theme.guide, theme.peers], [0x37006e, 0x37006e, [0x37006e]]);
  assertEquals([theme.lock, theme.muted], [0xffff00, 0x600000]);
  for (const [name, color] of theme.palette) {
    assertEquals(color, { fill: 0xffffff, ink: 0 }, name);
  }
  assertEquals([...theme.palette.keys()], [...FALLBACK_THEME.palette.keys()]);
  // Every sticky is edged in CanvasText, whatever its color's tone (#1318).
  assertEquals([...theme.toneBorders.keys()], [...FALLBACK_THEME.toneBorders.keys()]);
  for (const [tone, border] of theme.toneBorders) assertEquals(border, 0, tone);
  // Fonts are kept.
  assertEquals(theme.fontSans, FALLBACK_THEME.fontSans);
});

Deno.test("more contrast: 2 pixel selection outlines and a stronger grid", () => {
  assertEquals(moreContrastTheme(FALLBACK_THEME).selectionWidth, 2);
  assertEquals(FALLBACK_THEME.selectionWidth, undefined, "1 pixel otherwise");
  assertEquals(gridColor(false, true), "var(--border-more)");
  assertEquals(gridColor(false, false), "var(--canvas-dot)");
  assertEquals(gridColor(true, true), "GrayText", "forced colors win");
});

Deno.test("page: the tokens, in system colors when forced, wider when more is asked", () => {
  const read = () => "";
  const system = (color: SystemColor) => WHITE[color];
  const plain = pageSceneTheme(read, { forced: false, more: false }, system);
  assertEquals(plain.selection, FALLBACK_THEME.selection);
  const forced = pageSceneTheme(read, { forced: true, more: false }, system);
  assertEquals(forced.selection, WHITE.Highlight);
  const both = pageSceneTheme(read, { forced: true, more: true }, system);
  assertEquals([both.selection, both.selectionWidth], [WHITE.Highlight, 2]);
  // The page's queries, read and followed.
  const queries = new Map<string, { matches: boolean; listeners: Set<() => void> }>();
  const page = {
    matchMedia: (query: string): ContrastQuery => {
      const found = queries.get(query) ??
        { matches: query.includes("forced"), listeners: new Set() };
      queries.set(query, found);
      return {
        matches: found.matches,
        addEventListener: (_: string, run: () => void) => found.listeners.add(run),
        removeEventListener: (_: string, run: () => void) => found.listeners.delete(run),
      };
    },
  };
  assertEquals(pageContrast(page), { forced: true, more: false });
  let changes = 0;
  const stop = followContrast(() => changes++, page);
  for (const query of queries.values()) for (const run of query.listeners) run();
  assertEquals(changes, 2);
  stop();
  assert([...queries.values()].every((query) => query.listeners.size === 0));
});

Deno.test("hostile: unreadable system colors, no matchMedia, prototype palette names", () => {
  // Nothing readable: High Contrast Black's colors.
  const black = forcedSceneTheme(FALLBACK_THEME, () => undefined);
  assertEquals([black.canvas, black.cardForeground, black.selection], [0, 0xffffff, 0x1aebff]);
  assertEquals(pageContrast({}), { forced: false, more: false });
  const stop = followContrast(() => {}, {});
  stop();
  const odd = new Map(PROTOTYPE_WORDS.map((word) => [word, { fill: 1, ink: 2 }]));
  const theme = forcedSceneTheme({ ...FALLBACK_THEME, palette: odd }, () => undefined);
  assertEquals([...theme.palette.keys()], [...PROTOTYPE_WORDS]);
  assertEquals(Object.getPrototypeOf(theme.palette), Map.prototype);
});

Deno.test("contrast theme: a sticky's paper is Canvas edged in CanvasText, with no lift or wash (ADR-0442)", () => {
  const theme = forcedSceneTheme(FALLBACK_THEME, () => undefined);
  const paper = theme.stickyPaper;
  assertEquals(paper?.lift.length, 0);
  assertEquals(paper?.wash.alpha, 0);
  assertEquals(paper?.edge, theme.cardForeground);
  for (const [, color] of paper?.colors ?? []) {
    assertEquals(color, { fill: theme.canvas, ink: theme.cardForeground });
  }
});

Deno.test("more contrast: the setting asks for it as the system does, and followers hear of it (#2964)", () => {
  let more = false;
  const heard = new Set<() => void>();
  const policy = {
    more: () => more,
    subscribe: (listener: () => void) => {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
  };
  // The page says nothing, the setting says nothing: not more contrast.
  assertEquals(pageContrast({}, policy), { forced: false, more: false });
  more = true;
  assertEquals(pageContrast({}, policy), { forced: false, more: true });
  // The theme then draws the selection 2 pixels wide, as the system's own request does.
  assertEquals(pageSceneTheme(() => "", pageContrast({}, policy)).selectionWidth, 2);
  let changes = 0;
  const stop = followContrast(() => changes++, {}, policy);
  for (const listener of heard) listener();
  assertEquals(changes, 1);
  stop();
  assertEquals(heard.size, 0, "stopping follows no more");
});
