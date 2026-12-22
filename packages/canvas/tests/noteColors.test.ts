/**
 * @module
 * A note's colors in the scene theme (#1227): the kit's syntax colors, the Solve icon's tone, the
 * quiet words and the Total strip's fill, read from their tokens with the light values for any
 * token missing or unreadable, and drawn in system colors under forced colors. A category named
 * by a prototype word finds no color.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { forcedSceneTheme } from "../src/contrastTheme.ts";
import { readSceneTheme, SYNTAX_CATEGORIES } from "../src/sceneTheme.ts";
import { FALLBACK_NOTE_COLORS, FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

Deno.test("note colors: each is read from the token the kit's Note draws with", () => {
  const tokens: Record<string, string> = {
    "--hl-unit": "#5ee0d6",
    "--hl-number": "rgb(244, 244, 241)",
    "--tone-signal-fg": "#ff8a6e",
    "--subtle-foreground": "#8a8884",
    "--muted": "#1d1d20",
  };
  const note = readSceneTheme((token) => tokens[token] ?? "").note;
  assertEquals(note?.syntax.get("unit"), 0x5ee0d6);
  assertEquals(note?.syntax.get("number"), 0xf4f4f1);
  assertEquals(note?.icon, 0xff8a6e);
  assertEquals(note?.subtle, 0x8a8884);
  assertEquals(note?.strip, 0x1d1d20);
  // Every category the kit colors is there, the ones not given at their light values.
  assertEquals([...(note?.syntax.keys() ?? [])], [...SYNTAX_CATEGORIES]);
  assertEquals(note?.syntax.get("keyword"), FALLBACK_NOTE_COLORS.syntax.get("keyword"));
});

Deno.test("note colors: a token missing or unreadable takes its light value", () => {
  for (const value of ["", "url(x)", "<script>", "#ggg", "var(--hl-unit)", "‮#ffffff"]) {
    const note = readSceneTheme(() => value).note;
    assertEquals(note?.syntax.get("unit"), FALLBACK_NOTE_COLORS.syntax.get("unit"), value);
    assertEquals(note?.icon, FALLBACK_NOTE_COLORS.icon, value);
    assertEquals(note?.strip, FALLBACK_NOTE_COLORS.strip, value);
  }
  assertEquals(FALLBACK_THEME.note, FALLBACK_NOTE_COLORS);
});

Deno.test("note colors: a category named by a prototype word finds no color", () => {
  const note = readSceneTheme(() => "").note;
  for (const word of PROTOTYPE_WORDS) assertEquals(note?.syntax.get(word), undefined, word);
});

Deno.test("note colors: forced colors draw the syntax and icon in CanvasText, the quiet in GrayText", () => {
  const system = { Canvas: 0x000000, CanvasText: 0xffffff, GrayText: 0x3ff23f } as const;
  const forced = forcedSceneTheme(
    FALLBACK_THEME,
    (color) =>
      color === "Canvas" || color === "CanvasText" || color === "GrayText"
        ? system[color]
        : undefined,
  );
  for (const category of SYNTAX_CATEGORIES) {
    assertEquals(forced.note?.syntax.get(category), 0xffffff, category);
  }
  assertEquals(forced.note?.icon, 0xffffff);
  assertEquals(forced.note?.subtle, 0x3ff23f);
  assertEquals(forced.note?.strip, 0x000000);
});
