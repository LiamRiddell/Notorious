/**
 * @module
 * How each connector looks as the canvas draws it (ADR-0100): a preview over its style, its color
 * in the theme, the group it is drawn in, the caps on its path, its reach under the pointer, and
 * the Pixi tiles keeping each look apart.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  CONNECTOR_STYLE_DEFAULTS,
  connectorPath,
  MIN_PREVIEW_OPACITY,
  pathBetween,
  placeCap,
  previewConnectorStyle,
  resolveConnectorStyle,
} from "@notorious/model/blocks";
import {
  cssLineColor,
  lineColor,
  lineGroupKey,
  lineGroups,
  previewedStyle,
} from "../src/lineLooks.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { connectorNear, hitTolerance, insideOutline, pathDistance } from "../src/connectorHits.ts";
import { ConnectorStrokes, tileOf } from "../src/connectorStrokes.ts";
import { ConnectorRoutes } from "../src/connectorRoutes.ts";

/**
 * A level path from (0, 0) to (300, 0) in `style`.
 */
function level(style = resolveConnectorStyle(undefined), width = style.width) {
  const path = pathBetween({ x: 0, y: 0 }, { x: 300, y: 0 }, width, style);
  assert(path !== null);
  return path;
}

Deno.test("line looks: a preview shows its fields over the style, null showing the default", () => {
  const shown = previewedStyle({ width: 8, color: "red" }, { width: null, endCap: "none" });
  assertEquals(shown, { ...CONNECTOR_STYLE_DEFAULTS, color: "red", endCap: "none" });
  assertEquals(previewedStyle(undefined, {}), CONNECTOR_STYLE_DEFAULTS);
});

Deno.test("line looks: auto is the theme's, a name the palette's, a hex code itself", () => {
  assertEquals(lineColor(FALLBACK_THEME, "auto"), FALLBACK_THEME.connector);
  assertEquals(lineColor(FALLBACK_THEME, "blue"), FALLBACK_THEME.palette.get("blue")?.fill);
  assertEquals(lineColor(FALLBACK_THEME, "#102030"), 0x102030);
  for (const word of [...PROTOTYPE_WORDS, "#ABC", "", "ultraviolet"]) {
    assertEquals(lineColor(FALLBACK_THEME, word), FALLBACK_THEME.connector, word);
  }
  assertEquals(cssLineColor(0x0000ff), "#0000ff");
  assertEquals(cssLineColor(0x1000000), "#000000", "past 24 bits is cut");
});

Deno.test("line looks: lines drawn alike share a group, the default's key empty", () => {
  const plain = resolveConnectorStyle(undefined);
  const red = resolveConnectorStyle({ color: "red" });
  assertEquals(lineGroupKey(plain), "");
  assertEquals(lineGroupKey(red), lineGroupKey(resolveConnectorStyle({ color: "red" })));
  assert(lineGroupKey(red) !== lineGroupKey(resolveConnectorStyle({ color: "red", width: 4 })));
  // Caps and the line style do not split a group: they are in the path.
  assertEquals(lineGroupKey(resolveConnectorStyle({ endCap: "none" })), "");
  const groups = lineGroups([
    { path: level(plain), style: plain },
    { path: level(red), style: red },
    { path: level(plain), style: plain },
  ], FALLBACK_THEME);
  assertEquals(groups.map((group) => group.paths.length), [2, 1]);
  assertEquals(groups[1]?.color, cssLineColor(lineColor(FALLBACK_THEME, "red")));
  assertEquals(lineGroups([], FALLBACK_THEME), []);
});

Deno.test("line caps: none draws nothing and keeps the line whole; any other caps the end", () => {
  const none = placeCap("none", { x: 0, y: 0 }, 1, 0, 2, 100);
  assertEquals(none, { drawing: null, inset: 0 });
  const both = level(resolveConnectorStyle({ startCap: "stealth", endCap: "stealth" }));
  assertEquals(both.caps.length, 2);
  assert(both.lineStart.x > 0 && both.lineEnd.x < 300, "the line stops inside each cap");
  const bare = level(resolveConnectorStyle({ endCap: "none" }));
  assertEquals(bare.caps, []);
  assertEquals([bare.lineStart, bare.lineEnd], [bare.start, bare.end]);
  // A short line gives each cap at most half of it.
  const short = pathBetween({ x: 0, y: 0 }, { x: 10, y: 0 }, 24, {
    startCap: "stealth",
    endCap: "stealth",
  });
  assert(short !== null);
  assert(short.lineStart.x <= short.lineEnd.x + 1e-9, "the caps never cross");
  // Width 1 and 24 both draw a head wider than the line.
  for (const width of [1, 24]) {
    const path = level(resolveConnectorStyle({ width }), width);
    const head = path.caps[0]?.solid[0] ?? [];
    assertEquals(head.length, 4, "the stealth arrowhead: tip, corner, notch, corner");
    const spread = Math.abs((head[1]?.y ?? 0) - (head[3]?.y ?? 0));
    assert(spread > width, `${width}: ${spread}`);
    assertEquals(path.width, width);
  }
});

Deno.test("line hits: a wide line reaches further, and a cap counts as the line", () => {
  const thin = level(resolveConnectorStyle({ width: 1 }), 1);
  const wide = level(resolveConnectorStyle({ width: 24 }), 24);
  const point = { x: 150, y: 12 };
  assertEquals(
    connectorNear([["thin", thin]], point, (path) => hitTolerance(path.width, 1)),
    undefined,
  );
  assertEquals(
    connectorNear([["wide", wide]], point, (path) => hitTolerance(path.width, 1)),
    "wide",
  );
  const tip = wide.caps[0]?.solid[0] ?? [];
  assert(tip.length === 4 && insideOutline({ x: 296, y: 0 }, tip));
  assertEquals(pathDistance(wide, { x: 296, y: 0 }), 0);
  assert(!insideOutline({ x: 1000, y: 0 }, tip));
  assertEquals(connectorNear([["wide", wide]], { x: Number.NaN, y: 0 }, 6), undefined);
  assertEquals(connectorNear([["wide", wide]], point, () => Number.NaN), undefined);
});

Deno.test("line tiles: each look keeps its own tiles, and a restyle moves a line between them", () => {
  const strokes = new ConnectorStrokes();
  const path = level();
  strokes.set("a", path, "");
  strokes.set("b", path, "red 2 1");
  assertEquals(strokes.tiles, 2);
  assert(tileOf(path) !== tileOf(path, "red 2 1"));
  const look = {
    width: 2,
    pixel: false,
    arrows: true,
    color: 0x112233,
    opacity: 1,
    board: 0xffffff,
  };
  strokes.paint(() => look);
  const drawn = strokes.redrawn;
  // The same path in the same group changes nothing.
  strokes.set("a", path, "");
  strokes.paint(() => look);
  assertEquals(strokes.redrawn, drawn);
  // Moved to another look, its old tile empties and goes.
  strokes.set("a", path, "red 2 1");
  strokes.paint(() => look);
  assertEquals(strokes.tiles, 1);
  // Another opacity draws the tile again.
  strokes.paint(() => ({ ...look, opacity: 0.5 }));
  assert(strokes.redrawn > drawn);
  strokes.clear();
});

Deno.test("line routes: each connector is worked out in its own look, kept until it changes", () => {
  const routes = new ConnectorRoutes<{ id: string; from: string; to: string }>();
  const left = { kind: "note", x: 0, y: 0, w: 100, h: 100 } as const;
  const right = { kind: "note", x: 400, y: 0, w: 100, h: 100 } as const;
  routes.load([{ id: "c", from: "l", to: "r" }]);
  const endsOf = () => [{ block: left, anchor: "auto" }, { block: right, anchor: "auto" }] as const;
  routes.routeAll(endsOf, () => ({ width: 6, startCap: "none", endCap: "none" }));
  const bare = routes.paths.get("c");
  assertEquals([bare?.width, bare?.caps.length], [6, 0]);
  routes.routeAll(endsOf, 2);
  assertEquals(routes.paths.get("c")?.caps.length, 1, "a width alone draws the default caps");
  const expected = connectorPath(
    { block: left, anchor: "auto" },
    { block: right, anchor: "auto" },
    2,
  );
  assertAlmostEquals(routes.paths.get("c")?.lineEnd.x ?? 0, expected?.lineEnd.x ?? Number.NaN);
});

Deno.test("the preview line's style feeds the same group key and color as a drawn line", () => {
  const style = previewConnectorStyle({ width: 6, color: "#336699", opacity: 0, stroke: "dotted" });
  assertEquals(style.opacity, MIN_PREVIEW_OPACITY);
  assertEquals(lineColor(FALLBACK_THEME, style.color), 0x336699);
  assertEquals(lineGroupKey(style) === "", false);
  assertEquals(lineGroupKey(previewConnectorStyle(undefined)), "");
  assertEquals(lineGroupKey(previewConnectorStyle(NaN)), "");
});

Deno.test("line looks: a preview shows a flow, null shows it still, and it joins no group (#514)", () => {
  assertEquals(previewedStyle({ width: 8 }, { flow: "forward" }).flow, "forward");
  assertEquals(previewedStyle({ flow: "backward" }, { flow: null }).flow, "none");
  assertEquals(previewedStyle({ flow: "backward" }, { width: 4 }).flow, "backward");
  // A flowing line is drawn in the group of its look: the light is a second layer, not a look.
  assertEquals(
    lineGroupKey(resolveConnectorStyle({ flow: "forward" })),
    lineGroupKey(resolveConnectorStyle({})),
  );
});

Deno.test("line looks: a preview shows jumps and null shows them off, and they join no group (#165)", () => {
  assertEquals(previewedStyle({ width: 8 }, { jumps: "on" }).jumps, "on");
  assertEquals(previewedStyle({ jumps: "on" }, { jumps: null }).jumps, "off");
  assertEquals(previewedStyle({ jumps: "on" }, { width: 4 }).jumps, "on");
  assertEquals(
    lineGroupKey(resolveConnectorStyle({ jumps: "on" })),
    lineGroupKey(resolveConnectorStyle({})),
  );
});
