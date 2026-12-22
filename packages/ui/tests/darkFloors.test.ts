/**
 * @module
 * The floors of the designed dark theme (#1884, open question 34): text 4.5 to 1 on its fill, lines
 * and controls 3 to 1, every sticky paper told from every other, and a frame's fill at least a
 * CIELAB delta E of 3 from the canvas. These hold whatever the reference whiteboard's dark theme
 * measures, so a dark token that moves under them fails here, not in a picture.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { COLOR_TOKENS, SHADOW_TOKENS, STICKY_PALETTE_NAMES, STICKY_PAPER } from "../module.ts";

/**
 * A token's `#rrggbb` value in dark, following an alias of another token.
 */
function dark(name: string): string {
  const token: unknown = Reflect.get(COLOR_TOKENS, name);
  const whole = typeof token === "string" ? /^\{(.+)\}$/.exec(token) : null;
  if (whole !== null) return dark(whole[1] ?? "");
  if (typeof token !== "object" || token === null) throw new RangeError(`no token ${name}`);
  const value: unknown = Reflect.get(token, "dark");
  if (typeof value !== "string") throw new RangeError(`no dark value for ${name}`);
  const alias = /^\{(.+)\}$/.exec(value);
  return alias === null ? value : dark(alias[1] ?? "");
}

/**
 * A color in CIELAB under D65, from `#rrggbb`.
 */
function lab(color: string): readonly [number, number, number] {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const unit = parseInt(color.slice(start, start + 2), 16) / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  const x = (0.4124 * red + 0.3576 * green + 0.1805 * blue) / 0.95047;
  const y = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const z = (0.0193 * red + 0.1192 * green + 0.9505 * blue) / 1.08883;
  const bend = (part: number): number =>
    part > 216 / 24389 ? Math.cbrt(part) : ((24389 / 27) * part + 16) / 116;
  return [116 * bend(y) - 16, 500 * (bend(x) - bend(y)), 200 * (bend(y) - bend(z))];
}

/**
 * The distance of two colors in CIELAB (delta E 1976).
 */
function deltaE(one: string, other: string): number {
  const [firstLightness, firstA, firstB] = lab(one);
  const [secondLightness, secondA, secondB] = lab(other);
  return Math.hypot(firstLightness - secondLightness, firstA - secondA, firstB - secondB);
}

const TEXT_GROUNDS = ["background", "card", "popover", "canvas"] as const;

Deno.test("dark floors: text and secondary text read 4.5 to 1 on every ground they sit on", () => {
  for (const text of ["foreground", "muted-foreground", "popover-foreground"]) {
    for (const ground of TEXT_GROUNDS) {
      const ratio = contrastRatio(dark(text), dark(ground));
      assert(ratio >= 4.5, `${text} on ${ground}: ${ratio.toFixed(2)}`);
    }
  }
  const tooltip = contrastRatio(dark("tooltip-foreground"), dark("tooltip"));
  assert(tooltip >= 4.5, `tooltip text: ${tooltip.toFixed(2)}`);
});

Deno.test("dark floors: the selection, the focus ring and the handle edge hold 3 to 1 on the canvas and the card", () => {
  for (const line of ["selection", "ring", "handle-stroke"]) {
    for (const ground of ["canvas", "card"]) {
      const ratio = contrastRatio(dark(line), dark(ground));
      assert(ratio >= 3, `${line} on ${ground}: ${ratio.toFixed(2)}`);
    }
  }
  const handle = contrastRatio(dark("handle-stroke"), dark("selection-handle"));
  assert(handle >= 3, `handle edge on the handle fill: ${handle.toFixed(2)}`);
  const fill = contrastRatio(dark("selection-handle"), dark("canvas"));
  assert(fill >= 3, `the handle on the canvas: ${fill.toFixed(2)}`);
});

Deno.test("dark floors: the dots stay a quiet 1.2 to 1.5 to 1 on the canvas, never gone and never loud", () => {
  const ratio = contrastRatio(dark("canvas-dot"), dark("canvas"));
  assert(ratio >= 1.2 && ratio <= 1.5, `canvas dots: ${ratio.toFixed(2)}`);
});

Deno.test("dark floors: a frame's fill is at least delta E 3 from the canvas", () => {
  const distance = deltaE(dark("canvas-frame"), dark("canvas"));
  assert(distance >= 3, `frame fill from canvas: ${distance.toFixed(2)}`);
});

Deno.test("dark floors: no two sticky papers are the same color, so each keeps its name at a glance", () => {
  const names = STICKY_PALETTE_NAMES;
  for (let first = 0; first < names.length; first++) {
    for (let second = first + 1; second < names.length; second++) {
      const one = names[first];
      const other = names[second];
      if (one === undefined || other === undefined) continue;
      const distance = deltaE(STICKY_PAPER.dark[one].fill, STICKY_PAPER.dark[other].fill);
      assert(distance >= 3, `${one} and ${other}: ${distance.toFixed(2)}`);
    }
  }
});

Deno.test("dark floors: hostile: a name that is not a token is refused by name", () => {
  for (const name of ["__proto__", "constructor", "toString", ""]) {
    let refused = false;
    try {
      dark(name);
    } catch (failure) {
      refused = failure instanceof RangeError;
    }
    assert(refused, name);
  }
});

/**
 * The most alpha any black drop of a dark shadow may have: heavier drops smudge on `canvas`
 * #111113 (design specification 2.1.3, #3459).
 */
const DROP_ALPHA_LIMIT = 0.35;

/**
 * The dark shadows that sit on the canvas or on chrome over it, each needing the ring of 2.1.3: a
 * 1 px white edge that draws the surface where a black drop cannot. `shadow-xs` is a control's
 * own small lift and has a border of its own; `shadow-sticky` is a paper casting on the board
 * (ADR-0442); `shadow-dialog` is a single drop at 0.12.
 */
const RING_SHADOWS = [
  "shadow-card",
  "shadow-card-hover",
  "shadow-lift",
  "shadow-float",
  "shadow-float-raised",
  "shadow-overlay",
] as const;

/**
 * Every dark shadow token that is held to the drop limit: the ring shadows and the small ones.
 */
const LIMITED_SHADOWS = [...RING_SHADOWS, "shadow-xs", "shadow-dialog"] as const;

/**
 * A token's dark value as written, a CSS box-shadow, refusing a token that has none.
 */
function darkShadow(name: string): string {
  const token: unknown = Reflect.get(SHADOW_TOKENS, name);
  const value: unknown = typeof token === "object" && token !== null
    ? Reflect.get(token, "dark")
    : undefined;
  if (typeof value !== "string") throw new RangeError(`no dark shadow ${name}`);
  return value;
}

/**
 * The layers of a box-shadow, split at the commas outside parentheses.
 */
function shadowLayers(shadow: string): string[] {
  const layers: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < shadow.length; index++) {
    const character = shadow[index];
    if (character === "(") depth++;
    else if (character === ")") depth--;
    else if (character === "," && depth === 0) {
      layers.push(shadow.slice(start, index).trim());
      start = index + 1;
    }
  }
  layers.push(shadow.slice(start).trim());
  return layers.filter((layer) => layer !== "");
}

/**
 * The alpha of each black drop of a shadow: a layer that is not inset, is not white and has a
 * blur or an offset. A layer that names no alpha reads as 1, so it fails the limit.
 */
function dropAlphas(shadow: string): number[] {
  return shadowLayers(shadow).flatMap((layer) => {
    const color = /rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/.exec(layer);
    if (layer.startsWith("inset") || color === null || color[1] === "255") return [];
    return [color[4] === undefined ? 1 : Number(color[4])];
  });
}

/**
 * Whether a shadow has the ring: a `0 0 0 1px` layer that is white, outside its surface.
 */
function hasRing(shadow: string): boolean {
  return shadowLayers(shadow).some((layer) =>
    /^0 0 0 [1-9]\d*px rgba\(255, 255, 255, 0\.\d+\)$/.test(layer)
  );
}

Deno.test("dark shadows: no black drop is over 0.35 alpha on any dark shadow token", () => {
  for (const name of LIMITED_SHADOWS) {
    const alphas = dropAlphas(darkShadow(name));
    assert(alphas.length > 0, `${name} has a drop`);
    for (const alpha of alphas) {
      assert(alpha <= DROP_ALPHA_LIMIT, `${name}: a drop at ${alpha} is over ${DROP_ALPHA_LIMIT}`);
    }
  }
});

Deno.test("dark shadows: every card, island, menu and overlay shadow has the white ring of 2.1.3", () => {
  for (const name of RING_SHADOWS) {
    assert(hasRing(darkShadow(name)), `${name} has no 1 px white ring in dark`);
  }
});

Deno.test("dark shadows: hostile: the checks fail a heavy drop, a missing ring and a shadow with no alpha", () => {
  const heavy = "0 0 0 1px rgba(255, 255, 255, 0.09), 0 4px 12px rgba(0, 0, 0, 0.5)";
  assert(dropAlphas(heavy).some((alpha) => alpha > DROP_ALPHA_LIMIT), "0.5 is over the limit");
  assert(hasRing(heavy));
  const noRing = "0 1px 2px rgba(0, 0, 0, 0.3), 0 4px 12px -4px rgba(0, 0, 0, 0.25)";
  assertEquals(hasRing(noRing), false);
  // An inset highlight is not the ring, and a black edge is not a white one.
  assertEquals(
    hasRing("inset 0 0 0 1px rgba(255, 255, 255, 0.06), 0 1px 2px rgba(0, 0, 0, 0.3)"),
    false,
  );
  assertEquals(hasRing("0 0 0 1px rgba(0, 0, 0, 0.09), 0 1px 2px rgba(0, 0, 0, 0.3)"), false);
  // A drop that names no alpha counts as fully black, and the ring and an inset are not drops.
  assertEquals(dropAlphas("0 4px 12px rgb(0, 0, 0)"), [1]);
  assertEquals(
    dropAlphas("inset 0 0 0 1px rgba(255, 255, 255, 0.06), 0 0 0 1px rgba(255, 255, 255, 0.09)"),
    [],
  );
  // Commas inside a color do not split a layer, and an empty shadow has no layers.
  assertEquals(
    shadowLayers("0 1px 2px rgba(0, 0, 0, 0.3), 0 2px 4px rgba(0, 0, 0, 0.2)").length,
    2,
  );
  assertEquals(shadowLayers("").length, 0);
  // A token that is not a shadow is refused by name.
  for (const name of ["__proto__", "constructor", "toString", "", "canvas-dot"]) {
    assertThrows(() => darkShadow(name), RangeError, "no dark shadow");
  }
});
