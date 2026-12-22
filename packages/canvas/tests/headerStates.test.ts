/**
 * @module
 * Tests for the states of a block header's pill and buttons (design specification 3.3): the colors
 * each state takes from tokens, the layer drawing them as the scene tells it, the pointer's touch
 * on the names, and the slide of a name that pins. Ordinary, boundary and hostile inputs: a pill
 * is never left in a state its block no longer has.
 */
import { BLOCK_DEFINITIONS, NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import {
  headerColors,
  type PillLook,
  pillLook,
  pillRing,
  RESTING_LOOK,
  titleGround,
} from "../src/headerPillLook.ts";
import { headerLabel } from "../src/blockHeaders.ts";
import { type DrawnLabel, shownLabel } from "../src/drawnLabels.ts";
import { type LabelStyle, NameLabelLayer } from "../src/nameLabels.ts";
import { nameTouch, type TouchedNames } from "../src/nameTouch.ts";
import { PIN_JUMP, pinSlides, slideTransform } from "../src/pinSlide.ts";

/**
 * A note with its defaults filled in.
 */
function note(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 100,
    y: 200,
    w: 320,
    h: 180,
    title: "Budget",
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
 * The note's drawn header.
 */
function drawn(block: SceneBlock = note()): DrawnLabel {
  const header = headerLabel(BLOCK_DEFINITIONS.note);
  assert(header !== null);
  const label = shownLabel(block.id, header, block, block, 1, false);
  assert(label !== null);
  return label;
}

/**
 * An element with the parts the layer touches, and a width the page would measure.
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
  clientWidth?: number;
  readonly slid: { transform: string }[][] = [];
  readonly ownerDocument = { createElement: () => new FakeElement() };

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, _before: FakeElement | null): FakeElement {
    return this.appendChild(child);
  }

  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }

  animate(keyframes: { transform: string }[]): void {
    this.slid.push(keyframes);
  }
}

/**
 * A layer drawing the note's header, with the name pill and the action pill.
 */
function drawing() {
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  layer.show([drawn()]);
  const pill = root.children.find((child) => child.dataset["blockHeader"] === "true");
  const actions = root.children.find((child) => child.dataset["headerActions"] === "n1");
  assert(pill !== undefined && actions !== undefined);
  return { layer, pill, actions };
}

const HOVERED: PillLook = { ...RESTING_LOOK, shown: true, hovered: true };

Deno.test("header pill: every state takes its colors from tokens (§3.3)", () => {
  const named = { placeholder: false };
  assertEquals(headerColors(named, RESTING_LOOK).pill["color"], "var(--muted-foreground)");
  // The block hovered: the title and the icon go to foreground, the ground stays.
  const hovered = headerColors(named, HOVERED);
  assertEquals([hovered.pill["background"], hovered.pill["color"], hovered.iconColor], [
    "var(--card)",
    "var(--foreground)",
    "var(--foreground)",
  ]);
  // The title under the pointer takes accent, pressed accent-pressed.
  assertEquals(titleGround(RESTING_LOOK), "transparent");
  assertEquals(titleGround({ ...HOVERED, title: "hover" }), "var(--accent)");
  assertEquals(titleGround({ ...HOVERED, title: "press" }), "var(--accent-pressed)");
  // The ground is behind the title only: the pill keeps the card's fill.
  assertEquals(
    headerColors(named, { ...HOVERED, title: "hover" }).pill["background"],
    "var(--card)",
  );
  // Selected: the selection look; pressed, its pressed fill.
  const selected: PillLook = { ...RESTING_LOOK, shown: true, selected: true };
  assertEquals(headerColors(named, selected).pill["background"], "var(--selection-soft)");
  assertEquals(headerColors(named, selected).iconColor, "var(--selection)");
  assertEquals(titleGround({ ...selected, title: "hover" }), "transparent");
  assertEquals(
    headerColors(named, { ...selected, title: "press" }).pill["background"],
    "var(--selection-soft-pressed)",
  );
});

Deno.test("header pill: an untitled block keeps the subtle title in every state, never opacity", () => {
  const untitled = { placeholder: true };
  for (const look of [RESTING_LOOK, HOVERED, { ...HOVERED, title: "hover" as const }]) {
    assertEquals(headerColors(untitled, look).pill["color"], "var(--subtle-foreground)");
  }
});

Deno.test("header pill: the focus ring is the one ring over the shadow, and nothing else is", () => {
  assertEquals(pillRing(RESTING_LOOK), { boxShadow: "var(--shadow-xs)", outline: "none" });
  const ring = pillRing({ ...RESTING_LOOK, focused: true });
  assertStringIncludes(ring["boxShadow"] ?? "", "var(--ring)");
  assertStringIncludes(ring["boxShadow"] ?? "", "var(--shadow-xs)");
  assertStringIncludes(ring["outline"] ?? "", "transparent");
});

Deno.test("header pill: a bare highlighted answer is the selection look, a bare false is rest", () => {
  assertEquals(pillLook(true), { ...RESTING_LOOK, shown: true, selected: true });
  assertEquals(pillLook(false), RESTING_LOOK);
  assert(pillLook(HOVERED) === HOVERED, "a full look is kept");
});

Deno.test("header pill: the layer draws hover, selection, touch and focus as it is told", () => {
  const { layer, pill } = drawing();
  assertEquals(pill.style["background"], "var(--card)");
  // Only under the pointer: foreground, not the selection's fill; the action pill shows.
  layer.highlight(new Set(["n1"]), new Set(["n1"]));
  assertEquals([pill.style["background"], pill.style["color"]], [
    "var(--card)",
    "var(--foreground)",
  ]);
  const title = pill.children[1];
  layer.touchTitle("n1", "hover");
  assertEquals(title?.properties.get("background-color"), "var(--accent)");
  assertEquals(pill.style["background"], "var(--card)", "the ground is behind the title only");
  layer.touchTitle("n1", "press");
  assertEquals(title?.properties.get("background-color"), "var(--accent-pressed)");
  layer.touchTitle(null);
  assertEquals(title?.properties.get("background-color"), "transparent");
  // Selected: the selection's fill, and the ring only while the keyboard is on the stop.
  layer.highlight(new Set(["n1"]));
  assertEquals(pill.style["background"], "var(--selection-soft)");
  assertEquals(pill.style["boxShadow"], "var(--shadow-xs)");
  layer.focusStop(true);
  assertStringIncludes(String(pill.style["boxShadow"]), "var(--ring)");
  layer.focusStop(false);
  assertEquals(pill.style["boxShadow"], "var(--shadow-xs)");
  layer.destroy();
});

Deno.test("header pill: the ring needs exactly one selected block, and goes when it is not", () => {
  const { layer, pill } = drawing();
  layer.highlight(new Set(["n1", "n2"]));
  layer.focusStop(true);
  assertEquals(pill.style["boxShadow"], "var(--shadow-xs)", "two selected: no one block to ring");
  layer.highlight(new Set(["n1"]));
  assertStringIncludes(String(pill.style["boxShadow"]), "var(--ring)");
  // The selection moves on while the keyboard stays: the ring leaves the pill.
  layer.highlight(new Set(["n2"]));
  assertEquals(pill.style["boxShadow"], "var(--shadow-xs)");
  // A block only hovered is never the keyboard's block.
  layer.highlight(new Set(["n1"]), new Set(["n1"]));
  assertEquals(pill.style["boxShadow"], "var(--shadow-xs)");
  layer.destroy();
});

Deno.test("header pill: a touch on a block that is not drawn, or a hostile id, changes nothing", () => {
  const { layer, pill } = drawing();
  for (const id of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "gone"]) {
    layer.touchTitle(id, "press");
    layer.touchAction(id, "more", true);
    layer.highlight(new Set([id]), new Set([id]));
  }
  layer.touchTitle(null);
  layer.touchAction(null, null);
  layer.highlight(new Set());
  assertEquals(pill.style["background"], "var(--card)");
  assertEquals(Object.hasOwn(Object.prototype, "background"), false);
  layer.destroy();
});

Deno.test("header buttons: the one under the pointer takes accent, pressed accent-pressed and a smaller glyph", () => {
  const { layer, actions } = drawing();
  const [fold, more] = actions.children;
  assert(fold !== undefined && more !== undefined);
  layer.highlight(new Set(["n1"]));
  assertEquals(more.properties.get("background-color"), "transparent");
  layer.touchAction("n1", "more", false);
  assertEquals(more.properties.get("background-color"), "var(--accent)");
  assertEquals(fold.properties.get("background-color"), "transparent");
  assertEquals(more.children[0]?.properties.get("transform"), "none");
  layer.touchAction("n1", "more", true);
  assertEquals(more.properties.get("background-color"), "var(--accent-pressed)");
  assertEquals(more.children[0]?.properties.get("transform"), "scale(var(--scale-pressed))");
  layer.touchAction(null, null);
  assertEquals(more.properties.get("background-color"), "transparent");
  assertEquals(more.children[0]?.properties.get("transform"), "none");
  layer.destroy();
});

Deno.test("header pill: the title is found by the pill's own width, not the block's", () => {
  const { layer, pill } = drawing();
  // The note's pill sits above the block's corner (100, 160 to 200), 120 screen pixels wide.
  pill.clientWidth = 120;
  assertEquals(layer.titleAt({ x: 150, y: 180 }, 1), "n1");
  assertEquals(layer.titleAt({ x: 300, y: 180 }, 1), undefined, "past the pill, over the band");
  assertEquals(layer.titleAt({ x: 150, y: 300 }, 1), undefined, "over the block's body");
  // A page that cannot measure the pill answers with the band.
  delete pill.clientWidth;
  assertEquals(layer.titleAt({ x: 300, y: 180 }, 1), "n1");
  for (const zoom of [0, -1, Number.NaN]) {
    assertEquals(layer.titleAt({ x: 150, y: 180 }, zoom), undefined, String(zoom));
  }
  layer.destroy();
});

/**
 * Names that record what the touch tells them.
 */
function recording(over: { title?: string; action?: string } = {}) {
  const told: string[] = [];
  // What is under the pointer is what `over` says, and every call the touch makes is written down.
  const names: TouchedNames = {
    titleAt: () => over.title,
    nameAt: () => over.title,
    cutName: (id) => id === "cut" ? "A very long name" : null,
    actionAt: () =>
      over.action === undefined ? undefined : { id: "n1", action: { id: over.action } },
    touchTitle: (id, touch) => void told.push(`title ${id} ${touch ?? ""}`),
    touchAction: (id, action, pressed) => void told.push(`action ${id} ${action} ${pressed ?? ""}`),
  };
  // The canvas keeps the listeners it is given, so a test can end a press as the browser does.
  const ends = new Map<string, () => void>();
  const attributes = new Map<string, string>();
  const canvas = {
    get title() {
      return attributes.get("data-tip") ?? "";
    },
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
    getBoundingClientRect: () => ({ left: 100, top: 50 }),
    addEventListener: (
      end: string,
      listener: (event: { offsetX: number; offsetY: number }) => void,
    ) => void ends.set(end, () => listener({ offsetX: 5, offsetY: 6 })),
  };
  const touch = nameTouch(
    names,
    canvas,
    () => ({ x: 0, y: 0, zoom: 1 }),
    new AbortController().signal,
  );
  return { touch, told, canvas, ends };
}

Deno.test("name touch: a move hovers, a press presses until the pointer lets go", () => {
  const { touch, told, ends } = recording({ title: "n1" });
  touch.move({ x: 1, y: 2 });
  assertEquals(told, ["title n1 hover", "action null null false"]);
  told.length = 0;
  touch.press({ x: 1, y: 2 });
  assertEquals(told, ["title n1 press", "action null null true"]);
  told.length = 0;
  // A drag moves the pointer away: the pill stays pressed until the release.
  touch.move({ x: 500, y: 500 });
  assertEquals(told, []);
  ends.get("pointerup")?.();
  assertEquals(told, ["title null ", "action null null "]);
  told.length = 0;
  touch.move({ x: 500, y: 500 });
  assertEquals(told.length, 2, "the next move says what the pointer is over");
});

Deno.test("name touch: a canceled press ends too, a button under the pointer is told, a title wins", () => {
  const { touch, told, ends } = recording({ action: "more" });
  touch.press({ x: 0, y: 0 });
  assertEquals(told, ["title null press", "action n1 more true"]);
  ends.get("pointercancel")?.();
  told.length = 0;
  touch.move({ x: 0, y: 0 });
  assertEquals(told, ["title null hover", "action n1 more false"]);
  const both = recording({ title: "n1", action: "more" });
  both.touch.move({ x: 0, y: 0 });
  assertEquals(
    both.told,
    ["title n1 hover", "action null null false"],
    "the pill is over the button",
  );
});

Deno.test("name touch: the tooltip shows a cut name and goes when the pointer leaves", () => {
  const { touch, canvas } = recording({ title: "cut" });
  touch.move({ x: 0, y: 0 });
  assertEquals(canvas.title, "A very long name");
  assertEquals(canvas.getAttribute("data-tip-x"), "100", "where the pointer is, on the page");
  assertEquals(canvas.getAttribute("data-tip-y"), "50");
  assertEquals(canvas.getAttribute("title"), null, "never a native title");
  touch.move(null);
  assertEquals(canvas.title, "");
  assertEquals(canvas.getAttribute("data-tip-x"), null);
});

Deno.test("pin slide: only a pin that begins, ends or jumps slides", () => {
  const near = { dx: 10, dy: 10, width: 100 };
  assertFalse(pinSlides(null, null));
  assert(pinSlides(null, near), "a pin begins");
  assert(pinSlides(near, null), "a pin ends");
  assertFalse(pinSlides(near, { ...near, dx: 10 + PIN_JUMP }), "a pan's step follows the camera");
  assert(pinSlides(near, { ...near, dx: 11 + PIN_JUMP }), "a jump slides");
  assert(pinSlides(near, { ...near, dy: -PIN_JUMP }), "up too");
  for (const edge of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assertFalse(pinSlides(near, { ...near, dx: edge }), String(edge));
  }
});

Deno.test("pin slide: the name slides from where it was to where it is, unless motion is reduced", () => {
  const element = new FakeElement();
  slideTransform(element, "translate(0px, 0px)", "translate(40px, 0px)", () => false);
  assertEquals(element.slid, [[{ transform: "translate(0px, 0px)" }, {
    transform: "translate(40px, 0px)",
  }]]);
  slideTransform(element, "translate(0px, 0px)", "translate(40px, 0px)", () => true);
  slideTransform(element, "", "translate(40px, 0px)", () => false);
  slideTransform(element, "same", "same", () => false);
  assertEquals(element.slid.length, 1, "reduced, unplaced and unmoved names jump");
  // An element that cannot animate jumps without failing.
  slideTransform({}, "a", "b", () => false);
});
