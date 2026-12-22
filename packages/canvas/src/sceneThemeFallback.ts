/**
 * @module
 * The colors the scene draws with when a design token cannot be read (a test, a story before the
 * kit's styles arrive, a picture painted off the page): the kit's light theme, held here so the
 * reader (`sceneTheme.ts`) and the drawing (`overlay.ts`, `scene.ts`) hold no color of their own
 * (#1724). The overlay's marks (handles, fills, sizes and the dimmed opacity) are the light values
 * of their tokens in `packages/ui/tokens/tokens.css`, which a test compares them with.
 */
import { hexToColor } from "@notorious/common";
import {
  BOARD_COLOR_LIGHT,
  BOARD_COLORS,
  BOARD_INK_LIGHT,
  STICKY_COLORS,
  STICKY_PAPER_LIGHT,
} from "@notorious/model/blocks";
import type { ColorTone } from "@notorious/model/blocks";
import type {
  NoteColors,
  OverlayTokens,
  PaletteColor,
  SceneTheme,
  StickyPaper,
} from "./sceneTheme.ts";
import { readShadow } from "./paperLift.ts";

/**
 * The light value of `shadow-sticky`: the reference whiteboard's measured lift under a sticky, a
 * soft drop in board units and none above (ADR-0442).
 */
export const STICKY_SHADOW_LIGHT = "0 4px 11px rgba(30, 28, 20, 0.16)";

/**
 * The value of `radius-sticky` in board units: the reference whiteboard's square paper.
 */
export const STICKY_RADIUS = 0;

/**
 * A sticky's paper in the light theme: the papers the model holds for pictures, and the light
 * values of `shadow-sticky`, `radius-sticky` and `sticky-wash` in
 * `packages/ui/tokens/tokens.css`, which a test compares them with.
 */
export const FALLBACK_STICKY_PAPER: StickyPaper = Object.freeze({
  colors: new Map<string, PaletteColor>(
    STICKY_COLORS.map((name) => [
      name,
      Object.freeze({
        fill: hexToColor(STICKY_PAPER_LIGHT[name].fill),
        ink: hexToColor(STICKY_PAPER_LIGHT[name].ink),
      }),
    ]),
  ),
  lift: readShadow(STICKY_SHADOW_LIGHT),
  radius: STICKY_RADIUS,
  wash: Object.freeze({ color: 0xffffff, alpha: 0.07 }),
  edge: null,
});

/**
 * The palette in the light theme, from the values the model holds for exports: what the scene
 * draws when a palette token cannot be read.
 */
export const FALLBACK_PALETTE: ReadonlyMap<string, PaletteColor> = new Map(
  BOARD_COLORS.map((name) => [
    name,
    Object.freeze({
      fill: hexToColor(BOARD_COLOR_LIGHT[name]),
      ink: hexToColor(BOARD_INK_LIGHT[name]),
    }),
  ]),
);

/**
 * The kit tones' light borders: what a sticky is edged in when its tone's token cannot be read.
 */
export const FALLBACK_TONE_BORDERS: ReadonlyMap<ColorTone, number> = new Map<ColorTone, number>([
  ["neutral", 0xdddbd7],
  ["amber", 0xf6dd8e],
  ["signal", 0xffc4b3],
  ["green", 0xa9ddb9],
  ["blue", 0xa9c8f5],
  ["violet", 0xc9b8f6],
  ["pink", 0xf4b4cf],
  ["red", 0xf5b5ae],
]);

/**
 * A note's colors in the kit's light theme: what a note is painted in when a token cannot be read.
 */
export const FALLBACK_NOTE_COLORS: NoteColors = Object.freeze({
  syntax: new Map<string, number>([
    ["number", 0x0a0a0a],
    ["unit", 0x0b7a75],
    ["keyword", 0x6d3fd6],
    ["operator", 0x6b6b66],
    ["variable", 0x9a5b00],
    ["string", 0xa0337f],
    ["function", 0x1f5fbf],
    ["label", 0x5a5a55],
    ["comment", 0x63615c],
    ["error", 0xb42318],
  ]),
  icon: 0xc2361a,
  subtle: 0x73716c,
  strip: 0xf4f3f1,
});

/**
 * The overlay's marks in the kit's light theme (design specification 4.13 and 4.15): the handle's
 * fill (`selection-handle`, the card's white), its edge (`handle-stroke`) and drop
 * (`handle-shadow`), the marquee's and a target's fills (`selection-fill`,
 * `selection-fill-strong`), the ink on a selection pill
 * (`selection-foreground`), the handle's sizes (`handle-size`, `handle-size-hover`) and the
 * opacity of a preview (`opacity-dimmed`).
 */
export const FALLBACK_OVERLAY: OverlayTokens = Object.freeze({
  handle: 0xffffff,
  handleStroke: 0x8a8782,
  handleShadow: Object.freeze({ color: 0x0a0a0a, alpha: 0.24 }),
  selectionFill: Object.freeze({ color: 0x3859ff, alpha: 0.08 }),
  selectionFillStrong: Object.freeze({ color: 0x3859ff, alpha: 0.12 }),
  assistantSoft: Object.freeze({ color: 0xffede7, alpha: 1 }),
  selectionHaloWidth: 4,
  selectionSoft: 0xe8ecfc,
  selectionForeground: 0xffffff,
  warningSoft: 0xfef5d6,
  warning: 0x8a5a00,
  success: 0x1e7a45,
  danger: 0xb42318,
  handleSize: 11,
  handleSizeHover: 13,
  selectionOffsetInset: 0,
  selectionOffsetOutset: 16,
  rotateHandleSize: 20,
  rotateHandleOffset: 16,
  dotSize: 8,
  dotSizeHover: 20,
  findRingWidth: 2,
  findRingWidthCurrent: 3,
  findRingGap: 2,
  peerRingGap: 3,
  dimUnmatched: 0.3,
  breathMs: 1300,
  dimmed: 0.5,
});

/**
 * The colors used when a token cannot be read, matching the kit's light theme.
 */
export const FALLBACK_THEME: SceneTheme = Object.freeze({
  card: 0xffffff,
  cardForeground: 0x0a0a0b,
  border: 0xe4e4e7,
  sticky: 0xfef3c7,
  stickyForeground: 0x0a0a0a,
  frameBorder: 0xa1a1aa,
  frameFill: 0xf3f2ef,
  frameLabel: 0x52525b,
  selection: 0x3859ff,
  find: 0x8a5a00,
  assistant: 0xc2361a,
  guide: 0xe5383b,
  connector: 0x71717a,
  muted: 0x71717a,
  result: 0x0f766e,
  error: 0xdc2626,
  fontSans: "system-ui, sans-serif",
  fontMono: "ui-monospace, monospace",
  fontSerif: "Georgia, serif",
  fontCanvas: '"Noto Sans", sans-serif',
  fontCanvasMono: '"Noto Sans Mono", monospace',
  peers: [0x2563eb, 0xdb2777, 0x16a34a, 0xd97706, 0x7c3aed, 0xdc2626],
  palette: FALLBACK_PALETTE,
  toneBorders: FALLBACK_TONE_BORDERS,
  note: FALLBACK_NOTE_COLORS,
  canvas: 0xfbfbfa,
  overlay: FALLBACK_OVERLAY,
  stickyPaper: FALLBACK_STICKY_PAPER,
});
