/**
 * @module
 * Tests for the names drawn above blocks at one size on screen (../src/nameLabels.ts): which
 * blocks show a name at which zoom, the style that keeps a name 24 pixels high whatever the
 * zoom, and the layer drawing exactly the names it is given against a fake document, so no
 * browser is needed.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FRAME_NAME_LABEL } from "./frameStandIn.ts";
import { NO_MARKS } from "../src/headerMarks.ts";
import { type DrawnLabel, sameLabel, shownLabel } from "../src/drawnLabels.ts";
import {
  labelColor,
  type LabelStyle,
  labelStyle,
  NameLabelLayer,
  ZOOM_VARIABLE,
} from "../src/nameLabels.ts";

/**
 * A frame with its defaults filled in.
 */
function frame(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "f1",
    kind: "frame",
    x: 100,
    y: 200,
    w: 720,
    h: 460,
    title: "Week one",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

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
  /**
   * How wide its text is and how wide its box, as a browser lays it out; a test sets them.
   */
  scrollWidth = 0;
  clientWidth = 0;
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
 * A layer on a fake host, with its root and the names under it.
 */
function layerOnHost() {
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  // The layer's root, or an empty stand-in that fails what a test expects of it.
  const root = () => host.children[0]?.children[0] ?? new FakeElement();
  return { host, layer, root };
}

/**
 * The label a frame shows at a zoom, failing when it shows none.
 */
function drawn(block: SceneBlock, zoom = 1): DrawnLabel {
  const label = shownLabel(block.id, FRAME_NAME_LABEL, block, block, zoom, false);
  assert(label !== null);
  return label;
}

Deno.test("name labels: a frame shows its name, or the placeholder, at every zoom it is wide enough", () => {
  assertEquals(drawn(frame()), {
    id: "f1",
    rect: frame(),
    band: 24,
    inset: 4,
    text: "Week one",
    placeholder: false,
    icon: null,
    tone: null,
    mark: "",
    form: "band",
    actions: [],
    collapsed: false,
    locked: false,
    marks: NO_MARKS,
    summary: "",
    room: 720,
  });
  assertEquals(drawn(frame({ title: "" })).text, "Untitled frame");
  assert(drawn(frame({ title: "" })).placeholder);
  // 720 units are 40 pixels at about 5.6%: wide enough there, too narrow below.
  for (const zoom of [0.06, 0.25, 1, 4]) assertEquals(drawn(frame(), zoom).text, "Week one");
  assertEquals(shownLabel("f1", FRAME_NAME_LABEL, frame(), frame(), 0.05, false), null);
  assertEquals(shownLabel("f1", FRAME_NAME_LABEL, frame(), frame(), 0.01, false), null);
  // Exactly 40 pixels shows; 39 does not.
  assert(shownLabel("f1", FRAME_NAME_LABEL, frame(), { ...frame(), w: 40 }, 1, false) !== null);
  assertEquals(shownLabel("f1", FRAME_NAME_LABEL, frame(), { ...frame(), w: 39 }, 1, false), null);
});

Deno.test("name labels: a frame being renamed, or one that cannot be placed, shows no name", () => {
  assertEquals(shownLabel("f1", FRAME_NAME_LABEL, frame(), frame(), 1, true), null);
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(shownLabel("f1", FRAME_NAME_LABEL, frame(), frame(), value, false), null);
    for (const side of ["x", "y", "w"] as const) {
      const rect = { ...frame(), [side]: value };
      assertEquals(shownLabel("f1", FRAME_NAME_LABEL, frame(), rect, 1, false), null, side);
    }
  }
  for (const zoom of [0, -1, -0]) {
    assertEquals(shownLabel("f1", FRAME_NAME_LABEL, frame(), frame(), zoom, false), null);
  }
});

Deno.test("name labels: a name is counter-scaled so it stays 24 pixels high on screen", () => {
  const style = labelStyle(drawn(frame()));
  assertEquals(
    style["transform"],
    `translate(100px, 176px) scale(calc(1 / var(${ZOOM_VARIABLE})))`,
  );
  assertEquals(style["width"], `calc(720px * var(${ZOOM_VARIABLE}))`);
  assertEquals([style["height"], style["paddingInline"]], ["24px", "4px"]);
  assertEquals(style["color"], "var(--muted-foreground)");
  assertEquals(labelStyle(drawn(frame({ title: "" })))["color"], "var(--subtle-foreground)");
});

Deno.test("name labels: two labels are the same only with the same place, size and text", () => {
  const label = drawn(frame());
  assert(sameLabel(label, { ...label }));
  for (
    const changed of [
      { ...label, rect: { ...label.rect, x: 101 } },
      { ...label, rect: { ...label.rect, w: 721 } },
      { ...label, text: "Week two" },
      { ...label, placeholder: true },
    ]
  ) assertFalse(sameLabel(label, changed));
  // Only the top edge and the width place a name; the height never does.
  assert(sameLabel(label, { ...label, rect: { ...label.rect, h: 1 } }));
});

Deno.test("name labels: the layer draws exactly the names it is given, once each", () => {
  const { host, layer, root } = layerOnHost();
  assertEquals(host.children.length, 1);
  assertEquals(host.children[0]?.attributes.get("aria-hidden"), "true");
  layer.move({ x: 10, y: 20, zoom: 0.5 });
  assertEquals(root().style["transform"], "translate(-5px, -10px) scale(0.5)");
  assertEquals(root().properties.get(ZOOM_VARIABLE), "0.5");
  layer.show([drawn(frame()), drawn(frame({ id: "f2", title: "" }))]);
  assertEquals(root().children.map((element) => element.textContent), [
    "Week one",
    "Untitled frame",
  ]);
  assertEquals(root().children[0]?.dataset["nameOf"], "f1");
  // The same names again change nothing; a renamed one is written again; a gone one goes.
  const first = root().children[0];
  layer.show([drawn(frame({ title: "Week two" }))]);
  assertEquals(root().children.length, 1);
  assertEquals(root().children[0], first);
  assertEquals(first?.textContent, "Week two");
  layer.show([]);
  assertEquals(root().children.length, 0);
  layer.destroy();
  assertEquals(host.children.length, 0);
});

Deno.test("name labels: a name cut short gives its whole text for a tooltip, under the pointer only (#115)", () => {
  const { layer, root } = layerOnHost();
  const long = "A very long name for the first week of the project, cut by the frame's width";
  layer.show([drawn(frame({ title: long })), drawn(frame({ id: "f2", x: 2000, title: "Short" }))]);
  const [first, second] = root().children;
  assert(first !== undefined && second !== undefined);
  // The browser laid the first out wider than its box, and the second inside it.
  first.scrollWidth = 900;
  first.clientWidth = 720;
  second.scrollWidth = 60;
  second.clientWidth = 720;
  assertEquals(layer.cutName("f1"), long);
  assertEquals(layer.cutName("f2"), null);
  assertEquals(layer.cutName("gone"), null);
  // The band is 24 pixels on screen above the frame's top edge: 48 board units at 50%.
  assertEquals(layer.nameAt({ x: 150, y: 190 }, 1), "f1");
  assertEquals(layer.nameAt({ x: 150, y: 160 }, 0.5), "f1");
  assertEquals(layer.nameAt({ x: 150, y: 150 }, 0.5), undefined);
  assertEquals(layer.nameAt({ x: 150, y: 210 }, 1), undefined, "inside the frame is no name");
  assertEquals(layer.nameAt({ x: 2100, y: 190 }, 1), "f2");
  for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(layer.nameAt({ x: 150, y: 190 }, zoom), undefined, String(zoom));
  }
  // Two names on one band: the one drawn last, on top, is the one under the pointer.
  layer.show([drawn(frame()), drawn(frame({ id: "f3", title: "Over" }))]);
  assertEquals(layer.nameAt({ x: 150, y: 190 }, 1), "f3");
});

Deno.test("name labels: a selected or hovered frame's name is the selection blue", () => {
  const label = drawn(frame());
  assertEquals(labelColor(label, false), "var(--muted-foreground)");
  assertEquals(labelColor(label, true), "var(--selection)");
  assertEquals(labelColor(drawn(frame({ title: "" })), false), "var(--subtle-foreground)");
  assertEquals(labelColor(drawn(frame({ title: "" })), true), "var(--selection)");
  assertEquals(labelStyle(label, true)["color"], "var(--selection)");
  assertEquals(labelStyle(label)["color"], "var(--muted-foreground)");
});

Deno.test("name labels: highlighting writes only the names whose highlight changed", () => {
  const { layer, root } = layerOnHost();
  layer.show([drawn(frame()), drawn(frame({ id: "f2" }))]);
  const [first, second] = root().children;
  layer.highlight(new Set(["f1"]));
  assertEquals(first?.style["color"], "var(--selection)");
  assertEquals(second?.style["color"], "var(--muted-foreground)");
  // A name drawn again keeps its highlight; a new name highlighted before it was drawn has it.
  layer.show([drawn(frame({ title: "Renamed" })), drawn(frame({ id: "f2" }))]);
  assertEquals(first?.style["color"], "var(--selection)");
  layer.highlight(new Set(["f2", "f3"]));
  layer.show([drawn(frame()), drawn(frame({ id: "f2" })), drawn(frame({ id: "f3" }))]);
  assertEquals(first?.style["color"], "var(--muted-foreground)");
  assertEquals(second?.style["color"], "var(--selection)");
  assertEquals(root().children[2]?.style["color"], "var(--selection)");
  // The same highlight again writes nothing.
  if (second !== undefined) second.style.color = "untouched";
  layer.highlight(new Set(["f2", "f3"]));
  assertEquals(second?.style["color"], "untouched");
  assertEquals([...layer.highlighted()].sort(), ["f2", "f3"]);
});

Deno.test("name labels: highlighting ids that are not drawn or are hostile changes nothing", async () => {
  const { layer, root } = layerOnHost();
  layer.show([drawn(frame())]);
  await expectPrototypeUntouched(() => {
    layer.highlight(new Set([...PROTOTYPE_WORDS, ...TEXT_EDGES]));
    layer.highlight(new Set());
  });
  assertEquals(root().children[0]?.style["color"], "var(--muted-foreground)");
});

Deno.test("name labels: a camera that cannot be shown moves nothing", () => {
  const { layer, root } = layerOnHost();
  layer.move({ x: 0, y: 0, zoom: 1 });
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    layer.move({ x: value, y: 0, zoom: 1 });
    layer.move({ x: 0, y: value, zoom: 1 });
  }
  for (const zoom of [...NUMERIC_EDGES.filter((number) => !(number > 0)), Infinity]) {
    layer.move({ x: 0, y: 0, zoom });
  }
  assertEquals(root().style["transform"], "translate(0px, 0px) scale(1)");
  assertEquals(root().properties.get(ZOOM_VARIABLE), "1");
});

Deno.test("name labels: names from outside are only ever text, under any id", async () => {
  await expectPrototypeUntouched(() => {
    const { layer, root } = layerOnHost();
    const names = [...TEXT_EDGES.slice(0, 14), ...PROTOTYPE_WORDS];
    layer.show(
      names.map((name, index) => drawn(frame({ id: name || `empty-${index}`, title: name }))),
    );
    const shown = root().children.map((element) => element.textContent);
    assertEquals(shown, names.map((name) => name === "" ? "Untitled frame" : name));
    assertEquals(layer.drawn().size, names.length);
  });
});

const CANVAS = { width: 1184, height: 884 };

Deno.test("name labels: a name whose corner is off screen is pinned to the frame's visible edge (#1116)", () => {
  const { layer, root } = layerOnHost();
  layer.show([drawn(frame({ x: 0, y: 0, w: 420, h: 280 }), 4)]);
  const element = () => root().children[0];
  // The corner is 240 pixels left of the canvas and 160 above it at 400%.
  layer.move({ x: 60, y: 40, zoom: 4 }, CANVAS);
  assertEquals(element()?.style["width"], "1184px");
  assertEquals(
    element()?.style["transform"],
    `translate(60px, 22px) scale(calc(1 / var(${ZOOM_VARIABLE})))`,
  );
  assertEquals(layer.pinnedNameAt({ x: 61, y: 43 }, 4), "f1");
  assertEquals(layer.pinnedNameAt({ x: 61, y: 100 }, 4), undefined);
  // Back with the corner on screen: the name is at its corner again, and nothing answers for it.
  layer.move({ x: -100, y: -100, zoom: 4 }, CANVAS);
  assertEquals(element()?.style["width"], `calc(420px * var(${ZOOM_VARIABLE}))`);
  assertEquals(layer.pinnedNameAt({ x: 1, y: -1 }, 4), undefined);
});

Deno.test("name labels: a pinned name is written again only when the camera or canvas changes", () => {
  const { layer, root } = layerOnHost();
  layer.show([drawn(frame({ x: 0, y: 0, w: 420, h: 280 }))]);
  const style = () => root().children[0]?.style ?? { transform: "" };
  layer.move({ x: 100, y: -100, zoom: 1 }, CANVAS);
  const first = style().transform;
  style().transform = "marker";
  // The same camera and canvas again writes nothing.
  layer.move({ x: 100, y: -100, zoom: 1 }, CANVAS);
  assertEquals(style().transform, "marker");
  layer.move({ x: 120, y: -100, zoom: 1 }, CANVAS);
  assert(style().transform !== "marker" && style().transform !== first);
});

Deno.test("name labels: a name shown after the camera moved is pinned at once", () => {
  const { layer, root } = layerOnHost();
  layer.move({ x: 60, y: 40, zoom: 4 }, CANVAS);
  layer.show([drawn(frame({ x: 0, y: 0, w: 420, h: 280 }), 4)]);
  assertEquals(root().children[0]?.style["width"], "1184px");
});

Deno.test("name labels: a canvas or camera that cannot be pinned for leaves names at their corners", () => {
  const { layer, root } = layerOnHost();
  layer.show([drawn(frame({ x: 0, y: 0, w: 420, h: 280 }))]);
  const natural = root().children[0]?.style["transform"];
  for (const width of [Number.NaN, Infinity, 0, -5]) {
    layer.move({ x: 100, y: 100, zoom: 4 }, { width, height: 800 });
  }
  layer.move({ x: Number.NaN, y: 100, zoom: 4 }, CANVAS);
  assertEquals(root().children[0]?.style["transform"], natural);
  assertEquals(layer.pinnedNameAt({ x: 0, y: -1 }, 4), undefined);
  for (const zoom of [0, -1, Number.NaN, Infinity]) {
    assertEquals(layer.pinnedNameAt({ x: 0, y: 0 }, zoom), undefined);
  }
});

Deno.test("name labels: a zoom freezes the layer, which stays in the page, and the zoom variable is written once it has rested (#2546)", () => {
  const { host, layer, root } = layerOnHost();
  const outer = () => host.children[0] ?? new FakeElement();
  const shown = () => outer().properties.get("display") !== "none";
  const variable = () => root().properties.get(ZOOM_VARIABLE);
  // The first camera is no zoom; a pan is none either.
  assertEquals(layer.move({ x: 0, y: 0, zoom: 1 }), false);
  assertEquals(layer.move({ x: 50, y: 20, zoom: 1 }), false);
  assertEquals(variable(), "1");
  // Each frame of a zoom keeps it frozen and the scene is told to draw on; the layer is never
  // out of the page and the variable, which restyles every name, is left where it was.
  for (const zoom of [1.1, 1.2, 1.3]) {
    assertEquals(layer.move({ x: 0, y: 0, zoom }), true);
    assertEquals(shown(), true);
    assertEquals(variable(), "1");
  }
  // Rested for three frames it is still frozen; the fourth writes the variable once.
  for (let frame = 1; frame < 4; frame++) {
    assertEquals(layer.move({ x: 0, y: 0, zoom: 1.3 }), true, `frame ${frame}`);
    assertEquals(variable(), "1");
  }
  assertEquals(layer.move({ x: 0, y: 0, zoom: 1.3 }), false);
  assertEquals(variable(), "1.3");
  assertEquals(shown(), true);
  // A zoom again, mid rest, starts the count over.
  layer.move({ x: 0, y: 0, zoom: 1.4 });
  for (let frame = 0; frame < 2; frame++) layer.move({ x: 0, y: 0, zoom: 1.4 });
  layer.move({ x: 0, y: 0, zoom: 1.5 });
  for (let frame = 0; frame < 3; frame++) assertEquals(layer.move({ x: 0, y: 0, zoom: 1.5 }), true);
  assertEquals(layer.move({ x: 0, y: 0, zoom: 1.5 }), false);
  assertEquals(variable(), "1.5");
  layer.destroy();
});

Deno.test("name labels: a name being edited keeps the zoom variable moving, so its header holds its size (#2546)", () => {
  const { layer, root } = layerOnHost();
  layer.move({ x: 0, y: 0, zoom: 1 }, undefined, true);
  for (const zoom of [1.1, 1.2]) {
    assertEquals(layer.move({ x: 0, y: 0, zoom }, undefined, true), false);
    assertEquals(root().properties.get(ZOOM_VARIABLE), String(zoom));
  }
  layer.destroy();
});

Deno.test("name labels: a zoom that is not a number leaves the variable alone", () => {
  const { layer, root } = layerOnHost();
  layer.move({ x: 0, y: 0, zoom: 2 });
  for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    layer.move({ x: 0, y: 0, zoom });
    assertEquals(root().properties.get(ZOOM_VARIABLE), "2");
  }
  layer.destroy();
});

Deno.test("name labels: names given while a zoom freezes the layer wait, and the last are drawn as it comes back", () => {
  const { host, layer, root } = layerOnHost();
  layer.move({ x: 0, y: 0, zoom: 1 });
  layer.show([drawn(frame())]);
  assertEquals(root().children.map((element) => element.textContent), ["Week one"]);
  // A zoom freezes the layer: the names given each frame draw nothing, in the page or out of it.
  layer.move({ x: 0, y: 0, zoom: 1.1 });
  const before = root().children[0];
  layer.show([drawn(frame({ title: "Week two" }))]);
  layer.show([drawn(frame({ title: "Week three" })), drawn(frame({ id: "f2", title: "Two" }))]);
  assertEquals(root().children.length, 1);
  assertEquals(root().children[0]?.textContent, "Week one");
  assertEquals(root().children[0], before);
  // Nothing frozen answers a press or a hover.
  assertEquals(layer.nameAt({ x: 150, y: 190 }, 1.1), undefined);
  assertEquals(layer.pinnedNameAt({ x: 150, y: 190 }, 1.1), undefined);
  // Rested for the frames it takes, the last names are drawn, and the layer is back.
  for (let frame = 0; frame < 3; frame++) layer.move({ x: 0, y: 0, zoom: 1.1 });
  assertEquals(root().children.length, 1);
  assertEquals(layer.move({ x: 0, y: 0, zoom: 1.1 }), false);
  assertEquals(root().children.map((element) => element.textContent), ["Week three", "Two"]);
  assertEquals((host.children[0] ?? new FakeElement()).properties.get("display"), undefined);
  // Once back, names draw as they are given again.
  layer.show([drawn(frame({ title: "Week four" }))]);
  assertEquals(root().children.map((element) => element.textContent), ["Week four"]);
  layer.destroy();
});

Deno.test("name labels: hostile: a layer frozen when it is destroyed, and an empty wait, draw nothing and never throw", () => {
  const { layer, root } = layerOnHost();
  layer.move({ x: 0, y: 0, zoom: 1 });
  layer.show([drawn(frame())]);
  layer.move({ x: 0, y: 0, zoom: 2 });
  layer.show([]);
  for (let frame = 0; frame < 4; frame++) layer.move({ x: 0, y: 0, zoom: 2 });
  assertEquals(root().children.length, 0);
  layer.move({ x: 0, y: 0, zoom: 3 });
  layer.show([drawn(frame())]);
  layer.destroy();
  assertEquals(root().children.length, 0);
});

Deno.test("name labels: while a zoom freezes the layer the names wait, and the last blocks are asked for once it is back", () => {
  const { host, layer, root } = layerOnHost();
  const first = new Set(["f1"]);
  const second = new Set(["f1", "f2"]);
  layer.move({ x: 0, y: 0, zoom: 1 });
  // Not frozen: nothing is deferred and nothing is owed.
  assertEquals(layer.deferNames(first), false);
  assertEquals(layer.takeOwed(), []);
  layer.show([drawn(frame())]);
  // A zoom freezes the layer: the scene is told to work nothing out, and the last blocks are kept.
  layer.move({ x: 0, y: 0, zoom: 1.1 });
  assertEquals(layer.deferNames(first), true);
  assertEquals(layer.deferNames(second), true);
  assertEquals(layer.takeOwed(), []);
  // Nothing hidden answers a press or a hover.
  assertEquals(layer.nameAt({ x: 150, y: 190 }, 1.1), undefined);
  assertEquals(layer.pinnedNameAt({ x: 150, y: 190 }, 1.1), undefined);
  assertEquals(root().children.length, 1);
  // Rested for the frames it takes, the layer is back and the last blocks are handed over once.
  for (let frame = 0; frame < 3; frame++) layer.move({ x: 0, y: 0, zoom: 1.1 });
  assertEquals(layer.takeOwed(), []);
  assertEquals(layer.move({ x: 0, y: 0, zoom: 1.1 }), false);
  assertEquals(layer.takeOwed(), [second]);
  assertEquals(layer.takeOwed(), []);
  assertEquals((host.children[0] ?? new FakeElement()).properties.get("display"), undefined);
  assertEquals(layer.deferNames(first), false);
  layer.destroy();
});

Deno.test("name labels: hostile: a layer that never rested owes nothing, and an empty set is kept as it is", () => {
  const { layer } = layerOnHost();
  layer.move({ x: 0, y: 0, zoom: 1 });
  layer.move({ x: 0, y: 0, zoom: 2 });
  assertEquals(layer.deferNames(new Set()), true);
  layer.destroy();
  assertEquals(layer.takeOwed().length <= 1, true);
});

Deno.test("name labels: a camera that is no camera neither freezes the layer nor thaws it", () => {
  const { host, layer } = layerOnHost();
  layer.move({ x: 0, y: 0, zoom: 1 });
  for (const zoom of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
    assertEquals(layer.move({ x: 0, y: 0, zoom }), false, String(zoom));
  }
  assertEquals((host.children[0] ?? new FakeElement()).properties.get("display"), undefined);
  layer.destroy();
});

Deno.test("name labels: a name being edited keeps the layer drawn through a zoom", () => {
  const { host, layer } = layerOnHost();
  const shown = () => (host.children[0] ?? new FakeElement()).properties.get("display") !== "none";
  layer.move({ x: 0, y: 0, zoom: 1 });
  for (const zoom of [1.1, 1.2, 1.3]) {
    assertEquals(layer.move({ x: 0, y: 0, zoom }, undefined, true), false);
  }
  assertEquals(shown(), true);
  // Frozen by a zoom, an edit that begins releases it at once.
  assertEquals(layer.move({ x: 0, y: 0, zoom: 1.5 }), true);
  assertEquals(shown(), true);
  assertEquals(layer.move({ x: 0, y: 0, zoom: 1.6 }, undefined, true), false);
  assertEquals(shown(), true);
  layer.destroy();
});
