/**
 * @module
 * The drawing's pressure presets and its auto ink (#3458, #1909): a mouse draws an even line (the
 * device reports the default pressure of one half, which the drawing reads as not measured), a pen draws by the pressure it
 * measured, and the highlighter keeps one width whatever the pressure. Each preset is checked on a
 * recorded line, on a single point, on a thousand points and on a pressure that is not a number,
 * which is read as none. The auto ink is the theme's foreground and reads at 4.5 to 1 or more
 * against the canvas in the light and the dark theme; every palette ink the drawing picks through
 * `paletteStrokeColor` reads at the pen's contrast or more against the canvas in both themes.
 */
import { assert, assertEquals } from "@std/assert";
import { contrastRatio, PEN_INK_CONTRAST } from "@notorious/common";
import { type SceneBlock } from "@notorious/canvas/plugin";
import {
  BOARD_PALETTE,
  BOARD_PALETTE_NAMES,
  boardColorToken,
  boardInkToken,
  COLOR_TOKENS,
} from "@notorious/ui";
import { measuredPressure } from "@notorious/canvas/plugin";
import { paletteStrokeColor } from "../src/strokeInkChoice.ts";
import { strokeOutline } from "../src/strokeDrawing.ts";

/**
 * A level line of `count` points from the left of its box to the right, each with the pressure
 * `pressureAt` gives for its place along the line (0 to 1), drawn by `pen`.
 */
function line(
  count: number,
  pressureAt: (along: number) => number,
  pen: "pen" | "highlighter" = "pen",
): SceneBlock {
  const points: number[] = [];
  for (let at = 0; at < count; at++) {
    const along = count === 1 ? 0 : at / (count - 1);
    points.push(10 + along * 380, 30, pressureAt(along));
  }
  return {
    id: `d-${count}`,
    kind: "stroke",
    x: 0,
    y: 0,
    w: 400,
    h: 60,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { pen, borderWidth: 12 },
    points,
  };
}

/**
 * How thick the outline of `block` is in each of `bins` equal slices of its length, from the
 * leftmost point to the rightmost: the height of the outline's points in the slice.
 */
function thickness(block: SceneBlock, bins: number): number[] {
  const flat = strokeOutline(block);
  const xs: number[] = [], ys: number[] = [];
  for (let at = 0; at + 1 < flat.length; at += 2) {
    xs.push(flat[at] ?? 0);
    ys.push(flat[at + 1] ?? 0);
  }
  const left = Math.min(...xs), width = Math.max(...xs) - left;
  const tops = Array.from({ length: bins }, () => Infinity);
  const feet = Array.from({ length: bins }, () => -Infinity);
  for (const [at, x] of xs.entries()) {
    const bin = Math.min(bins - 1, Math.floor(((x - left) / width) * bins));
    tops[bin] = Math.min(tops[bin] ?? Infinity, ys[at] ?? 0);
    feet[bin] = Math.max(feet[bin] ?? -Infinity, ys[at] ?? 0);
  }
  return tops.map((top, bin) => (feet[bin] ?? 0) - top);
}

/**
 * The slices a line is cut into to read its width, and the two slices compared for a pen: one near
 * its start and one near its end.
 */
const BINS = 10, EARLY_BIN = 2, LATE_BIN = 8;

/**
 * The slices between a fifth and four fifths of a line of ten, where its ends no longer taper.
 */
function middle(widths: readonly number[]): number[] {
  return widths.slice(EARLY_BIN, LATE_BIN);
}

Deno.test("pressure preset, mouse: the default pressure is not measured and draws at an even width", () => {
  assertEquals(measuredPressure([{ x: 0, y: 0, pressure: 0.5 }]), false);
  assertEquals(measuredPressure([{ x: 0, y: 0, pressure: 0.9 }]), true);
  const widths = middle(thickness(line(60, () => 0.5), BINS));
  const widest = Math.max(...widths), thinnest = Math.min(...widths);
  assert(thinnest > 0, "it has a body");
  assert(widest / thinnest < 1.25, `even within a quarter: ${widths.join(", ")}`);
});

Deno.test("pressure preset, pen: the width follows the pressure the pen measured", () => {
  const widths = thickness(line(60, (along) => 0.1 + 0.9 * along), BINS);
  const early = widths[EARLY_BIN] ?? 0, late = widths[LATE_BIN] ?? 0;
  assert(late > early * 1.5, `a harder press is wider: ${early} then ${late}`);
  // The same line pressed evenly, though not at the default, is even again.
  const evenly = middle(thickness(line(60, () => 0.9), BINS));
  assert(Math.max(...evenly) / Math.min(...evenly) < 1.25, evenly.join(", "));
});

Deno.test("pressure preset, highlighter: one width end to end whatever the pressure", () => {
  const varied = line(60, (along) => 0.1 + 0.9 * along, "highlighter");
  const flat = line(60, () => 0.5, "highlighter");
  const widths = middle(thickness(varied, BINS));
  assert(Math.max(...widths) / Math.min(...widths) < 1.1, widths.join(", "));
  // The pressure does not change the highlighter's line at all.
  assertEquals(
    thickness(varied, BINS).map((width) => Math.round(width)),
    thickness(flat, BINS).map((width) => Math.round(width)),
  );
});

Deno.test("pressure presets: one point is a dot, for each preset", () => {
  for (const pen of ["pen", "highlighter"] as const) {
    for (const pressure of [0.5, 0.9]) {
      const outline = strokeOutline(line(1, () => pressure, pen));
      assert(outline.length >= 6, `${pen} ${pressure}: a dot has a polygon`);
      const xs = outline.filter((_, at) => at % 2 === 0),
        ys = outline.filter((_, at) => at % 2 === 1);
      assert(Math.max(...xs) - Math.min(...xs) > 0, "a dot has a width");
      assert(Math.max(...ys) - Math.min(...ys) > 0, "a dot has a height");
    }
  }
});

Deno.test("pressure presets: a thousand points draw one bounded outline, for each preset", () => {
  for (const pen of ["pen", "highlighter"] as const) {
    for (const pressureAt of [() => 0.5, (along: number) => along]) {
      const outline = strokeOutline(line(1_000, pressureAt, pen));
      assert(outline.length > 0 && outline.length <= 400_000, `${pen}: ${outline.length}`);
      assert(outline.every(Number.isFinite), `${pen}: every coordinate is a number`);
    }
  }
});

Deno.test("hostile: a point whose pressure is not a number is left out, never a broken outline", () => {
  const even = thickness(line(60, () => 0.5), BINS).map((width) => Math.round(width));
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    // A line of nothing but such points has no points left, and draws nothing.
    assertEquals(strokeOutline(line(60, () => bad)), [], `${bad}`);
    // One such point among good ones is left out and the line is drawn as the others make it.
    const mixed = line(60, () => 0.5);
    const points = [...(mixed.points ?? [])];
    points[3 * 30 + 2] = bad;
    const outline = strokeOutline({ ...mixed, points });
    assert(outline.length > 0 && outline.every(Number.isFinite), `${bad}`);
    assertEquals(thickness({ ...mixed, points }, BINS).map((width) => Math.round(width)), even);
  }
  // Out of range pressures stay finite.
  for (const bad of [-5, 5, 1e308]) {
    assert(strokeOutline(line(60, () => bad)).every(Number.isFinite), `${bad}`);
  }
});

Deno.test("auto ink: the theme's foreground reads at 4.5 to 1 or more against the canvas in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    const ratio = contrastRatio(COLOR_TOKENS.foreground[theme], COLOR_TOKENS.canvas[theme]);
    assert(ratio >= 4.5, `${theme}: ${ratio}`);
  }
});

Deno.test("auto ink: a look-alike or hostile color is not a contrast of 4.5", () => {
  // The check is about numbers: text that is no color is never read as passing.
  for (const odd of ["", "auto", "<script>", "#12", "__proto__"]) {
    assert(!(contrastRatio(odd, COLOR_TOKENS.canvas.light) >= 4.5), odd);
  }
});

Deno.test("auto ink: every palette color the drawing picks reads against the canvas in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    const values: Record<string, string> = { "--canvas": COLOR_TOKENS.canvas[theme] };
    for (const name of BOARD_PALETTE_NAMES) {
      values[`--${boardColorToken(name)}`] = BOARD_PALETTE[theme][name].fill;
      values[`--${boardInkToken(name)}`] = BOARD_PALETTE[theme][name].ink;
    }
    const read = (token: string) => values[token] ?? "";
    for (const name of BOARD_PALETTE_NAMES) {
      const chosen = paletteStrokeColor(name, read);
      assert(chosen !== undefined, `${theme} ${name}: a palette color is drawn`);
      const resolved = chosen.startsWith("var(") ? read(chosen.slice(4, -1)) : chosen;
      const ratio = contrastRatio(resolved, COLOR_TOKENS.canvas[theme]);
      assert(ratio >= PEN_INK_CONTRAST, `${theme} ${name}: ${ratio}`);
    }
    // The auto color is no palette color: the card draws it as the theme's foreground.
    assertEquals(paletteStrokeColor("auto", read), undefined);
    assertEquals(paletteStrokeColor("__proto__", read), undefined);
  }
});
