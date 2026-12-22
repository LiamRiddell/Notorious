/**
 * @module
 * Tests for the overlay drawn from tokens (#1724, design specification 4.13 to 4.17): the marks
 * read from the page with their light fallbacks (which match the kit's `tokens.css`), the forced
 * colors form, every translucent fill and preview drawn from its token, the hover line and the
 * selection fading on the context's alpha, the handle under the pointer growing, the held one
 * pressed, the guides fading, and no color or alpha literal left in the drawing's sources.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { cssPixels, cssTranslucent, readSceneTheme } from "../src/sceneTheme.ts";
import { FALLBACK_OVERLAY, FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { forcedSceneTheme } from "../src/contrastTheme.ts";
import {
  clampAlpha,
  cssColor,
  handleRadius,
  selectionShapes,
  translucentColor,
} from "../src/overlay/overlayShapes.ts";
import { type OverlayFrame, type OverlayStyle } from "../src/overlay/overlayTypes.ts";
import { SceneOverlay } from "../src/overlay/sceneOverlay.ts";

const TOKENS_CSS = await Deno.readTextFile(new URL("../../ui/tokens/tokens.css", import.meta.url));

/**
 * A token's first (light theme) value in the kit's sheet, its `var()` references resolved.
 */
function lightToken(name: string): string {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(TOKENS_CSS)?.[1]?.trim() ?? "";
  const reference = /^var\(--([a-z0-9-]+)\)$/.exec(value)?.[1];
  return reference === undefined ? value : lightToken(reference);
}

Deno.test("overlay tokens: the light fallbacks are the kit's tokens", () => {
  const read = readSceneTheme((token) => lightToken(token.slice(2)));
  assertEquals(read.overlay, FALLBACK_OVERLAY);
});

Deno.test("overlay tokens: each mark is read from its token and falls back on its own", () => {
  const page = new Map([
    ["--handle-stroke", "#112233"],
    ["--selection-fill", "rgba(1, 2, 3, 0.5)"],
    ["--handle-size", "10px"],
    ["--opacity-dimmed", "0.25"],
  ]);
  const overlay = readSceneTheme((token) => page.get(token) ?? "").overlay;
  assertEquals(overlay?.handleStroke, 0x112233);
  assertEquals(overlay?.selectionFill, { color: 0x010203, alpha: 0.5 });
  assertEquals(overlay?.handleSize, 10);
  assertEquals(overlay?.dimmed, 0.25);
  assertEquals(overlay?.handleSizeHover, FALLBACK_OVERLAY.handleSizeHover);
  assertEquals(overlay?.handleShadow, FALLBACK_OVERLAY.handleShadow);
});

Deno.test("overlay tokens: hostile token values fall back, never draw a wrong mark", () => {
  for (const value of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "-8px", "0px", "2", "NaN", "1e400"]) {
    const overlay = present(readSceneTheme(() => value).overlay, "the overlay");
    assert(overlay.handleSize > 0 && Number.isFinite(overlay.handleSize), JSON.stringify(value));
    assert(overlay.dimmed >= 0 && overlay.dimmed <= 1, JSON.stringify(value.slice(0, 20)));
    assert(overlay.selectionFill.alpha >= 0 && overlay.selectionFill.alpha <= 1);
  }
});

Deno.test("overlay tokens: a translucent color reads in the forms a browser reports", () => {
  assertEquals(cssTranslucent("rgba(11, 132, 221, 0.08)"), { color: 0x0b84dd, alpha: 0.08 });
  assertEquals(cssTranslucent("rgb(11 132 221 / 12%)"), { color: 0x0b84dd, alpha: 0.12 });
  assertEquals(cssTranslucent("#0b84dd"), { color: 0x0b84dd, alpha: 1 });
  const hex = cssTranslucent("#0b84dd80");
  assertAlmostEquals(hex?.alpha ?? 0, 128 / 255, 1e-9);
  assertEquals(cssTranslucent("rgba(0, 0, 0, 7)")?.alpha, 1, "held to 1");
  for (const value of [...TEXT_EDGES, "rgba(a, b, c, d)", "transparent", "hsl(0 0% 0%)"]) {
    assertEquals(cssTranslucent(value), undefined, JSON.stringify(value.slice(0, 20)));
  }
});

Deno.test("overlay tokens: a length token reads in pixels, anything else takes the fallback", () => {
  assertEquals([cssPixels("8px", 1), cssPixels(" 12 ", 1), cssPixels("1.5px", 1)], [8, 12, 1.5]);
  for (const value of [...TEXT_EDGES, "8em", "-2px", "0", "px", "8 px"]) {
    assertEquals(cssPixels(value, 3), 3, JSON.stringify(value.slice(0, 20)));
  }
});

Deno.test("overlay tokens: forced colors draw handles and fills in the system's colors", () => {
  const system = new Map([["Canvas", 0x000000], ["Highlight", 0x1aebff], ["HighlightText", 0]]);
  const forced = forcedSceneTheme(FALLBACK_THEME, (name) => system.get(name));
  assertEquals(forced.overlay?.handle, 0x000000);
  assertEquals(forced.overlay?.handleStroke, 0x1aebff);
  assertEquals(forced.overlay?.handleShadow.alpha, 0, "no drop in high contrast");
  assertEquals(forced.overlay?.selectionFill.color, 0x1aebff);
  assertEquals(forced.overlay?.handleSize, FALLBACK_OVERLAY.handleSize);
});

Deno.test("overlay tokens: an alpha is held between 0 and 1, and 1 when absent", () => {
  assertEquals([clampAlpha(undefined), clampAlpha(0.3), clampAlpha(-1), clampAlpha(4)], [
    1,
    0.3,
    0,
    1,
  ]);
  for (const value of NUMERIC_EDGES) {
    const alpha = clampAlpha(value);
    assert(alpha >= 0 && alpha <= 1, `${value}`);
  }
  assertEquals(handleRadius(8), 3.5);
  assertEquals(handleRadius(12), 5.5);
  assertEquals(handleRadius(Number.NaN), 0.5);
});

/**
 * One call on the recording context: a method's name or `set <property>`, and its values.
 */
interface Call {
  readonly name: string;
  readonly values: readonly unknown[];
}

/**
 * A 2D context that records every call and property set, in order.
 */
function recordingContext(): { context: object; calls: Call[] } {
  const calls: Call[] = [];
  const state = new Map<string, unknown>();
  const context = new Proxy({}, {
    get: (_target, key) => {
      if (key === "measureText") return () => ({ width: 20 });
      if (typeof key === "string" && state.has(key)) return state.get(key);
      return (...values: unknown[]) => calls.push({ name: String(key), values });
    },
    set: (_target, key, value) => {
      state.set(String(key), value);
      calls.push({ name: `set ${String(key)}`, values: [value] });
      return true;
    },
  });
  return { context, calls };
}

/**
 * Draws `frame` on an overlay over a fake document, answering the calls it made.
 */
function drawn(frame: OverlayFrame, style: OverlayStyle = STYLE): Call[] {
  const { context, calls } = recordingContext();
  const hadDocument = Object.hasOwn(globalThis, "document");
  const previous: unknown = Reflect.get(globalThis, "document");
  const canvas = {
    style: {},
    width: 0,
    height: 0,
    setAttribute: () => {},
    getContext: () => context,
    remove: () => {},
  };
  Reflect.set(globalThis, "document", { createElement: () => canvas });
  try {
    new SceneOverlay({ appendChild: () => {} }).draw(frame, style, SIZE);
  } finally {
    if (hadDocument) Reflect.set(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
  return calls;
}

const STYLE: OverlayStyle = {
  selection: 0x0b84dd,
  guide: 0xdb2777,
  handleFill: 0xffffff,
  font: "Inter",
  halo: 0xfbfbfa,
  lockFill: 0xffffff,
  lockInk: 0x6b7280,
  card: 0xffffff,
  marks: FALLBACK_OVERLAY,
};

const EMPTY: OverlayFrame = {
  camera: { x: 0, y: 0, zoom: 1 },
  outlines: [],
  box: null,
  handles: [],
  hover: null,
  marquee: null,
  guides: [],
  dropTarget: null,
  locks: [],
};

const RECT = { x: 10, y: 20, w: 100, h: 50 };
const SIZE = { width: 800, height: 600, resolution: 1 };

/**
 * The values each property was set to, in order.
 */
function sets(calls: readonly Call[], property: string): unknown[] {
  return calls.filter((call) => call.name === `set ${property}`).map((call) => call.values[0]);
}

Deno.test("overlay tokens: the marquee, lasso and drop target fill with selection-fill", () => {
  const fill = translucentColor(FALLBACK_OVERLAY.selectionFill);
  const marquee = drawn({ ...EMPTY, marquee: RECT });
  assertEquals(sets(marquee, "fillStyle"), [fill]);
  assertEquals(sets(marquee, "strokeStyle"), [cssColor(STYLE.selection)], "a solid line");
  const lasso = drawn({ ...EMPTY, lasso: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 50 }] });
  assertEquals(sets(lasso, "fillStyle"), [fill]);
  const target = drawn({ ...EMPTY, dropTarget: RECT });
  assertEquals(sets(target, "fillStyle"), [fill]);
});

Deno.test("overlay tokens: crossed blocks and copies fill with selection-fill-strong", () => {
  const strong = translucentColor(FALLBACK_OVERLAY.selectionFillStrong);
  assertEquals(sets(drawn({ ...EMPTY, crossed: [RECT] }), "fillStyle"), [strong]);
  assertEquals(sets(drawn({ ...EMPTY, copies: [RECT] }), "fillStyle"), [strong]);
});

Deno.test("overlay tokens: previews are drawn at opacity-dimmed", () => {
  const ghost = drawn({ ...EMPTY, ghost: { rect: RECT } });
  assertEquals(sets(ghost, "strokeStyle"), [cssColor(STYLE.selection, FALLBACK_OVERLAY.dimmed)]);
  const draft = drawn({ ...EMPTY, draft: RECT, draftFill: 0xfef3c7 });
  assertEquals(sets(draft, "fillStyle")[0], cssColor(0xfef3c7, FALLBACK_OVERLAY.dimmed));
});

Deno.test("overlay tokens: pills of the selection color are written in selection-foreground", () => {
  const label = drawn({ ...EMPTY, label: { text: "120", at: { x: 0, y: 0 } } });
  assertEquals(sets(label, "fillStyle").at(-1), cssColor(FALLBACK_OVERLAY.selectionForeground));
  assert(sets(label, "font").some((font) => String(font).startsWith("500 13px")), "text-caption");
});

Deno.test("overlay tokens: the hover line fades on the context's alpha and puts it back", () => {
  const calls = drawn({ ...EMPTY, hover: { rect: RECT, width: 1, color: 0x0b84dd, alpha: 0.4 } });
  assertEquals(sets(calls, "globalAlpha").slice(0, 2), [0.4, 1]);
  const solid = drawn({ ...EMPTY, hover: { rect: RECT, width: 1, color: 0x0b84dd } });
  assertEquals(sets(solid, "globalAlpha")[0], 1, "no alpha given: drawn whole");
});

Deno.test("overlay tokens: the selection fades in, and guides fade on their own alpha", () => {
  const handles = [{ handle: "nw" as const, x: 10, y: 20 }];
  const calls = drawn({ ...EMPTY, outlines: [RECT], handles, selectionAlpha: 0.25 });
  assert(sets(calls, "globalAlpha").includes(0.25));
  assertEquals(sets(calls, "globalAlpha").at(-1), 1);
  const guides = drawn({
    ...EMPTY,
    guides: [{ axis: "x", position: 40, from: 0, to: 100 }],
    guideAlpha: 0.6,
  });
  assert(sets(guides, "globalAlpha").includes(0.6));
});

Deno.test("overlay tokens: the handle under the pointer grows to handle-size-hover, edged blue", () => {
  const handles = [{ handle: "nw" as const, x: 10, y: 20 }, {
    handle: "se" as const,
    x: 110,
    y: 70,
  }];
  const frame = { ...EMPTY, outlines: [RECT], handles };
  const rest = drawn(frame);
  const radii = rest.filter((call) => call.name === "arc").map((call) => call.values[2]);
  assertEquals(radii, [
    handleRadius(FALLBACK_OVERLAY.handleSize),
    handleRadius(FALLBACK_OVERLAY.handleSize),
  ]);
  const grown = drawn({ ...frame, handle: { name: "se", growth: 1 } });
  const grownRadii = grown.filter((call) => call.name === "arc").map((call) => call.values[2]);
  assertEquals(grownRadii, [
    handleRadius(FALLBACK_OVERLAY.handleSize),
    handleRadius(FALLBACK_OVERLAY.handleSizeHover),
  ]);
  assertEquals(sets(grown, "strokeStyle").at(-1), cssColor(STYLE.selection));
  const half = drawn({ ...frame, handle: { name: "se", growth: 0.5 } });
  const between = (FALLBACK_OVERLAY.handleSize + FALLBACK_OVERLAY.handleSizeHover) / 2;
  assertEquals(half.filter((call) => call.name === "arc").at(-1)?.values[2], handleRadius(between));
});

Deno.test("overlay tokens: a resize hold draws no handles, so no handle fills selection-soft (#3327)", () => {
  const bounds = { x: 0, y: 0, w: 100, h: 90 };
  const shapes = selectionShapes({
    gesture: "resize",
    selected: [bounds],
    bounds,
    view: { x: -50, y: -50, w: 400, h: 400 },
    handlesAllowed: true,
    handlesOf: () => [{ handle: "e" as const, x: 100, y: 45 }],
  });
  assertEquals(shapes.handles, []);
  assertEquals(shapes.box, bounds);
  const calls = drawn({ ...EMPTY, ...shapes, handle: { name: "e", growth: 1 } });
  assertEquals(calls.filter((call) => call.name === "arc"), []);
  assert(!sets(calls, "fillStyle").includes(cssColor(FALLBACK_OVERLAY.selectionSoft)));
});

Deno.test("overlay tokens: a handle that arrives during a resize still draws the normal grown handle (#3327)", () => {
  const handles = [{ handle: "se" as const, x: 100, y: 90 }];
  const calls = drawn({ ...EMPTY, outlines: [RECT], handles, handle: { name: "se", growth: 1 } });
  const radii = calls.filter((call) => call.name === "arc").map((call) => call.values[2]);
  assertEquals(radii.at(-1), handleRadius(FALLBACK_OVERLAY.handleSizeHover));
  assert(!sets(calls, "fillStyle").includes(cssColor(FALLBACK_OVERLAY.selectionSoft)));
  assertEquals(sets(calls, "strokeStyle").at(-1), cssColor(STYLE.selection));
});

Deno.test("overlay tokens: no color or alpha literal is left in the overlay, scene or theme", async () => {
  for (
    const file of [
      "overlay/sceneOverlay.ts",
      "overlay/overlaySelection.ts",
      "overlay/overlayShapes.ts",
      "scene/boardScene.ts",
      "scene/sceneState.ts",
      "scene/sceneOverlayMarks.ts",
      "sceneTheme.ts",
    ]
  ) {
    const source = await Deno.readTextFile(new URL(`../src/${file}`, import.meta.url));
    // Comments may name a color; the code may not.
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assertEquals(code.match(/0x[0-9a-f]{6}\b/gi) ?? [], [], `${file}: a 0xRRGGBB literal`);
    assertEquals(code.match(/"#[0-9a-f]{3,8}"/gi) ?? [], [], `${file}: a hex color string`);
    assertEquals(code.match(/"rgba?\(/gi) ?? [], [], `${file}: an rgb string`);
    assertEquals(code.match(/cssColor\([^()]*,\s*[0-9.]+\)/g) ?? [], [], `${file}: an alpha`);
  }
});
