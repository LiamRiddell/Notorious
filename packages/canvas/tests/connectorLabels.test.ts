/**
 * @module
 * Tests for the labels drawn on connectors (../src/connectorLabels.ts, #67): a label's point by
 * its share of the drawn line's length on straight and elbowed lines, its angle never upside
 * down, level labels staying level, the layer drawing exactly the labels it is given as text
 * against a fake document, and the image export painting a label's chip and text.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import { BOARD_COLORS, pathBetween } from "@notorious/model/blocks";
import {
  ConnectorLabelLayer,
  labelScale,
  labelSize,
  labelTextColor,
  labelUnder,
  movedLabel,
  type PlacedLabel,
  placedLabels,
  placedStyle,
  pointAlong,
  readableAngle,
  samePlace,
  shareAlong,
} from "../src/connectorLabels.ts";
import { setCanvasWords } from "../src/canvasWords.ts";
import type { LabelStyle } from "../src/nameLabels.ts";
import { paintLabel } from "../src/selectionImage.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * An element with the parts the layer touches, recording its children.
 */
class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string | undefined> = {};
  readonly properties = new Map<string, string>();
  readonly style: LabelStyle & Record<string, unknown> = {
    transform: "",
    color: "",
    setProperty: (name: string, value: string) => void this.properties.set(name, value),
  };
  parent: FakeElement | null = null;
  textContent: string | null = "";
  readonly ownerDocument = { createElement: () => new FakeElement() };

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, before: FakeElement | null): FakeElement {
    child.parent = this;
    const at = before === null ? -1 : this.children.indexOf(before);
    if (at < 0) this.children.push(child);
    else this.children.splice(at, 0, child);
    return child;
  }

  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }
}

/**
 * A label placed at a point, with the text given.
 */
function placed(key: string, text: string, x = 0, y = 0, angle = 0): PlacedLabel {
  const [connector = "c", label = "l"] = key.split(" ");
  return { key, connector, label, text, x, y, angle, size: 13, color: "auto" };
}

Deno.test("connector labels: a point by its share of a straight line's length", () => {
  const line = [{ x: 0, y: 0 }, { x: 200, y: 0 }];
  assertEquals(pointAlong(line, 0), { x: 0, y: 0, angle: 0 });
  assertEquals(pointAlong(line, 0.5), { x: 100, y: 0, angle: 0 });
  assertEquals(pointAlong(line, 1), { x: 200, y: 0, angle: 0 });
  // Past either end, or no number, holds to the line: the middle for no number.
  assertEquals(pointAlong(line, 1.5), { x: 200, y: 0, angle: 0 });
  assertEquals(pointAlong(line, -1), { x: 0, y: 0, angle: 0 });
  assertEquals(pointAlong(line, Number.NaN), { x: 100, y: 0, angle: 0 });
  assertEquals(pointAlong([], 0.5), null);
  assertEquals(pointAlong([{ x: 5, y: 5 }, { x: 5, y: 5 }], 0.5), { x: 5, y: 5, angle: 0 });
});

Deno.test("connector labels: on an elbowed line with three bends, by length, on the piece it falls on", () => {
  // Pieces of 100 right, 100 down, 100 right, 100 up: 400 long.
  const line = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 200, y: 100 },
    { x: 200, y: 0 },
  ];
  assertEquals(pointAlong(line, 0.375), { x: 100, y: 50, angle: 90 });
  assertEquals(pointAlong(line, 0.5), { x: 100, y: 100, angle: 90 });
  assertEquals(pointAlong(line, 0.625), { x: 150, y: 100, angle: 0 });
  const up = present(pointAlong(line, 0.9), "a point");
  assertAlmostEquals(up.y, 40, 1e-9);
  assertEquals(up.angle, -90);
});

Deno.test("connector labels: an aligned label turns with its line, never upside down", () => {
  for (
    const [degrees, readable] of [
      [0, 0],
      [45, 45],
      [90, 90],
      [135, -45],
      [180, 0],
      [-90, -90],
      [-135, 45],
      [270, -90],
      [720, 0],
    ]
  ) {
    assertEquals(readableAngle(degrees ?? 0), readable, `${degrees}`);
  }
  for (const value of NUMERIC_EDGES) {
    const angle = readableAngle(value);
    assert(angle >= -90 && angle <= 90, String(value));
  }
});

Deno.test("connector labels: placed on a path, level or aligned, keyed by connector and label", () => {
  const path = present(pathBetween({ x: 0, y: 200 }, { x: 200, y: 0 }, 2), "a path");
  const [level, aligned] = placedLabels("c1", path, [
    { id: "a", text: "yes", position: 0.5 },
    { id: "b", text: "no", position: 0.5, orientation: "aligned" },
  ]);
  assertEquals(level?.key, "c1 a");
  assertEquals(level?.angle, 0, "a level label stays level");
  // The line runs up and to the right: -45 degrees, readable as it is.
  assertAlmostEquals(aligned?.angle ?? 0, -45, 1e-9);
  assertAlmostEquals(level?.x ?? 0, (path.lineStart.x + path.lineEnd.x) / 2, 1e-6);
  // A line running right to left turns its label to read left to right.
  const back = present(pathBetween({ x: 200, y: 0 }, { x: 0, y: 0 }, 2), "a path");
  const [turned] = placedLabels("c2", back, [{
    id: "a",
    text: "x",
    position: 0.5,
    orientation: "aligned",
  }]);
  assertEquals(turned?.angle, 0);
});

Deno.test("connector labels: the layer draws exactly the labels it is given, as text", () => {
  const host = new FakeElement();
  const layer = new ConnectorLabelLayer(host);
  const root = () => host.children[0]?.children[0] ?? new FakeElement();
  layer.show([placed("c1 a", "yes", 10, 20), placed("c1 b", '<img src=x onerror="alert(1)">')]);
  assertEquals(root().children.length, 2);
  const [first, second] = root().children;
  assertEquals(first?.textContent, "yes");
  assertEquals(second?.textContent, '<img src=x onerror="alert(1)">', "markup stays text");
  assertEquals(first?.attributes.get("dir"), "auto", "right to left text lays out its own way");
  assertEquals(first?.dataset["labelOf"], "c1");
  assertEquals(first?.style.transform, "translate(10px, 20px) translate(-50%, -50%)");
  // The same labels again write nothing; a moved one is written; a missing one goes.
  const element = first;
  layer.show([placed("c1 a", "yes", 30, 20, 45)]);
  assertEquals(root().children.length, 1);
  assertEquals(root().children[0], element, "the element is kept");
  assertEquals(
    element?.style.transform,
    "translate(30px, 20px) rotate(45deg) translate(-50%, -50%)",
  );
  layer.show([]);
  assertEquals(root().children.length, 0);
  layer.destroy();
  assertEquals(host.children.length, 0);
});

Deno.test("hostile: labels keyed by prototype words are ordinary labels", () => {
  const host = new FakeElement();
  const layer = new ConnectorLabelLayer(host);
  layer.show(PROTOTYPE_WORDS.map((word) => placed(`${word} ${word}`, word)));
  assertEquals(layer.drawn().size, PROTOTYPE_WORDS.length);
  assertEquals(Object.hasOwn(Object.prototype, "x"), false);
  assert(samePlace(placed("a b", "t"), placed("a b", "t")));
  assert(!samePlace(placed("a b", "t"), placed("a b", "u")));
  assertEquals(
    placedStyle(placed("a b", "t", 1, 2, 0))["transform"],
    "translate(1px, 2px) translate(-50%, -50%)",
  );
});

Deno.test("connector labels: the image export paints the chip in the board's color and each line", () => {
  // A context that records each call the painter makes.
  const calls: string[] = [];
  const record = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.join(",")})`);
  const context = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt" as const,
    lineJoin: "miter" as const,
    font: "",
    textAlign: "left" as const,
    textBaseline: "top" as const,
    beginPath: record("beginPath"),
    closePath: record("closePath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    quadraticCurveTo: record("quadraticCurveTo"),
    bezierCurveTo: record("bezierCurveTo"),
    rect: record("rect"),
    roundRect: record("roundRect"),
    arc: record("arc"),
    ellipse: record("ellipse"),
    fill: record("fill"),
    stroke: record("stroke"),
    fillRect: record("fillRect"),
    fillText: record("fillText"),
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: record("save"),
    restore: record("restore"),
    translate: record("translate"),
    rotate: record("rotate"),
    scale: record("scale"),
    clip: record("clip"),
  };
  paintLabel(context, placed("c1 a", "yes\nplease", 100, 50, 30), FALLBACK_THEME);
  assert(calls.some((call) => call.startsWith("translate(100,50)")));
  assert(calls.some((call) => call.startsWith("rotate(")), "turned with its line");
  assert(calls.some((call) => call.startsWith("roundRect(")), "on a chip");
  assertEquals(calls.filter((call) => call.startsWith("fillText(")).length, 2, "a call a line");
  assertEquals(calls.at(-1), "restore()");
});

Deno.test("connector labels: the place along a line nearest a point, as a share of its length", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  assertEquals(shareAlong(line, { x: 50, y: 10 }), 0.25);
  assertEquals(shareAlong(line, { x: 110, y: 50 }), 0.75);
  assertEquals(shareAlong(line, { x: -50, y: 0 }), 0, "before the start holds to it");
  assertEquals(shareAlong(line, { x: 100, y: 500 }), 1);
  assertEquals(shareAlong([], { x: 0, y: 0 }), 0.5);
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    assertEquals(shareAlong(line, { x: value, y: 0 }), 0.5, String(value));
  }
});

Deno.test("connector labels: a press hits a chip, turned ones in their own frame, the top one first", () => {
  const width = (line: string) => line.length * 8;
  assertEquals(labelSize("yes", width), { w: 32, h: 24 });
  assertEquals(labelSize("a\nb", width), { w: 16, h: 44 });
  assertEquals(labelSize("x".repeat(100), width).w, 240, "never wider than a label wraps");
  const level = placed("c1 a", "yes", 100, 100);
  assertEquals(labelUnder([level], { x: 110, y: 105 }, width)?.key, "c1 a");
  assertEquals(labelUnder([level], { x: 130, y: 100 }, width), undefined);
  // Turned a quarter, the chip stands up: a point above the middle is on it, one beside is not.
  const turned = placed("c2 b", "yes", 0, 0, 90);
  assertEquals(labelUnder([turned], { x: 0, y: 14 }, width)?.key, "c2 b");
  assertEquals(labelUnder([turned], { x: 14, y: 0 }, width), undefined);
  // Two chips on one point: the one drawn last is on top.
  assertEquals(
    labelUnder([level, placed("c3 c", "yes", 100, 100)], { x: 100, y: 100 }, width)?.key,
    "c3 c",
  );
});

Deno.test("connector labels: the label edited is its own editor, which drawing leaves be", () => {
  const host = new FakeElement();
  const layer = new ConnectorLabelLayer(host);
  const root = () => host.children[0]?.children[0] ?? new FakeElement();
  layer.show([placed("c1 a", "yes")]);
  const drawn = root().children[0];
  const editor = layer.edit(placed("c1 a", "yes"));
  assertEquals(editor, drawn, "the drawn label is the editor");
  assertEquals(editor.attributes.get("contenteditable"), "plaintext-only");
  assertEquals(layer.editing(), "c1 a");
  editor.textContent = "typed";
  // Drawing again, even without the label, leaves the editor and what was typed.
  layer.show([]);
  assertEquals([root().children.length, editor.textContent], [1, "typed"]);
  // A new label not on the board yet gets an editor of its own at its place.
  const fresh = layer.edit(placed("c1 new", "", 5, 5));
  assertEquals([layer.editing(), root().children.length], ["c1 new", 1], "the last editor went");
  assertEquals(fresh.textContent, "");
  layer.endEdit();
  assertEquals([layer.editing(), root().children.length], [null, 0]);
  layer.endEdit();
});

Deno.test("connector labels: the editor is named in the words the app hands in", () => {
  try {
    setCanvasWords({ label: () => "Beschriftung" });
    const editor = new ConnectorLabelLayer(new FakeElement()).edit(placed("c1 a", "yes"));
    assertEquals(editor.attributes.get("aria-label"), "Beschriftung");
  } finally {
    setCanvasWords();
  }
});

Deno.test("moved label: drawn at its new place, the others as they are; a broken place moves none", () => {
  const one = { id: "a", text: "one", position: 0.2 };
  const two = { id: "b", text: "two", position: 0.6, orientation: "aligned" as const };
  const labels = [one, two];
  assertEquals(movedLabel(labels, "b", 0), [one, { ...two, position: 0 }]);
  assertEquals(movedLabel(labels, "a", 1)[0]?.position, 1);
  assertEquals(movedLabel(labels, "missing", 0.4), labels, "no such label");
  for (
    const position of [
      -0.01,
      1.5,
      ...NUMERIC_EDGES.filter((edge) => !(edge >= 0 && edge <= 1)),
    ]
  ) {
    assertEquals(movedLabel(labels, "a", position), labels, `${position}`);
  }
  for (const word of PROTOTYPE_WORDS) assertEquals(movedLabel(labels, word, 0.5), labels);
});

Deno.test("label look: a size scales the type, line, width and chip; a color follows the theme", () => {
  const big = { ...placed("c l", "yes"), size: 26, color: "red" };
  const style = placedStyle(big);
  assertEquals([style["fontSize"], style["lineHeight"], style["maxWidth"]], [
    "26px",
    "calc(var(--text-caption-line) * 2)",
    "calc(var(--connector-label-width) * 2)",
  ]);
  assertEquals(style["color"], labelTextColor("red"));
  // The caption size keeps the kit's tokens; the theme's color is its text color.
  const caption = placedStyle(placed("c l", "yes"));
  assertEquals(caption["fontSize"], "var(--text-caption-size)");
  assertEquals(caption["color"], "var(--foreground)");
  assertEquals(labelTextColor("#12ab34"), "#12ab34");
  // A palette color reads as whichever of its fill and ink stands out on the board: red's deep ink
  // on the light board, its fill on a dark one; every one 3:1 or better.
  assertEquals(labelTextColor("red"), "#4a0d08");
  const dark = { ...FALLBACK_THEME, canvas: 0x111113 };
  assertEquals(labelTextColor("red", dark), "#f78a82");
  for (const theme of [FALLBACK_THEME, dark]) {
    for (const name of BOARD_COLORS) {
      const shown = labelTextColor(name, theme);
      const board = `#${theme.canvas.toString(16).padStart(6, "0")}`;
      assert(contrastRatio(shown, board) >= 3, `${name} readable (${contrastRatio(shown, board)})`);
    }
  }
  // Anything not a color, or a hostile name, draws in the theme's text color.
  for (
    const color of ["none", "url(x)", "#ABCDEF", "red; background: url(x)", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(labelTextColor(color), "var(--foreground)", color);
  }
  // A chip twice the size is twice as tall and hit as drawn.
  const width = (line: string, size: number) => line.length * size * 0.5;
  assertEquals(labelSize("yes", width, 26).h, 20 * 2 + 2 * 2, "one line twice the caption's");
  assert(labelUnder([big], { x: 0, y: 18 }, width) !== undefined, "hit where the big chip is");
  assertEquals(labelUnder([placed("c l", "yes")], { x: 0, y: 18 }, width), undefined);
  // Broken sizes draw at the caption size; a change of size or color redraws.
  for (const size of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(labelScale(size), 1);
  }
  assert(!samePlace(big, { ...big, size: 13 }) && !samePlace(big, { ...big, color: "blue" }));
});
