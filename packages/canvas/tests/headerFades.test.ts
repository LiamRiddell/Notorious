/**
 * @module
 * Tests for the fades of a block header (design specification 3.9, ADR-0492, ADR-0503): the action
 * pill's travel and its exit, and the names layer's rest while a zoom changes: no header is written
 * or faded during the zoom, and the last names are drawn, with the layer's one fade, once the zoom
 * has rested for four frames. Nothing fades on a pan. Ordinary, boundary and hostile inputs: nothing
 * is left drawn that should have gone.
 */
import { BLOCK_DEFINITIONS, NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { headerLabel } from "../src/blockHeaders.ts";
import { appear, leave } from "../src/headerFades.ts";
import { type DrawnLabel, shownLabel } from "../src/drawnLabels.ts";
import { type LabelStyle, NameLabelLayer } from "../src/nameLabels.ts";

/**
 * One animation a stand-in element was asked to run, and the way to end it.
 */
interface Played {
  readonly keyframes: { opacity?: number; translate?: string }[];
  readonly options: { duration: number; easing: string };
  onfinish: (() => void) | null;
}

/**
 * An element with the parts the layer touches, which records its animations and keeps them
 * running until a test ends them.
 */
class FakeElement {
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string | undefined> = {};
  readonly properties = new Map<string, string>();
  readonly played: Played[] = [];
  readonly style: LabelStyle & Record<string, unknown> = {
    transform: "",
    color: "",
    setProperty: (name: string, value: string) => void this.properties.set(name, value),
  };
  parent: FakeElement | null = null;
  textContent: string | null = "";
  readonly ownerDocument = { createElement: () => new FakeElement() };

  setAttribute(_name: string, _value: string): void {}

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

  animate(
    keyframes: { opacity?: number; translate?: string }[],
    options: { duration: number; easing: string },
  ): Played {
    const played: Played = { keyframes, options, onfinish: null };
    this.played.push(played);
    return played;
  }
}

/**
 * A note with its defaults filled in, `w` wide.
 */
function note(id: string, w: number): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 200,
    w,
    h: 180,
    title: "Budget",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The note's drawn header at a zoom.
 */
function drawn(id: string, w: number, zoom: number): DrawnLabel {
  const header = headerLabel(BLOCK_DEFINITIONS.note);
  assert(header !== null);
  const block = note(id, w);
  const label = shownLabel(id, header, block, block, zoom, false);
  assert(label !== null);
  return label;
}

/**
 * A layer on a stand-in page, its root, and the camera's move to a zoom.
 */
function layer() {
  const host = new FakeElement();
  const names = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  const zoomTo = (zoom: number) => names.move({ x: 0, y: 0, zoom });
  return { names, root, zoomTo };
}

const MOTION = () => false;
const STILL = () => true;

Deno.test("header fades: an action pill appears from space-1 toward the name pill, in opacity only when still", () => {
  const pill = new FakeElement();
  appear(pill, true, MOTION);
  const [first] = pill.played;
  assertEquals(first?.keyframes[0]?.opacity, 0);
  assertEquals(first?.keyframes[1]?.translate, "0 0");
  assert(first?.keyframes[0]?.translate?.includes("var(--space-1)"), "the token, not a number");
  assert(first?.keyframes[0]?.translate?.includes("var(--board-zoom)"), "in screen pixels");
  assertEquals(first?.options.duration, 120);
  assert(first?.options.easing.startsWith("cubic-bezier"));
  const still = new FakeElement();
  appear(still, true, STILL);
  assertEquals(still.played[0]?.keyframes.map((frame) => frame.translate), [undefined, undefined]);
});

Deno.test("header fades: a header swaps at once under reduced motion and fades otherwise", () => {
  const header = new FakeElement();
  appear(header, false, STILL);
  assertEquals(header.played.length, 0);
  appear(header, false, MOTION);
  assertEquals(header.played.length, 1);
  assertEquals(header.played[0]?.keyframes.map((frame) => frame.opacity), [0, 1]);
});

Deno.test("header fades: a leave runs its end once, when the fade ends, or at once when it cannot", () => {
  const element = new FakeElement();
  let ended = 0;
  leave(element, () => ended += 1, MOTION);
  assertEquals(ended, 0, "not until the fade ends");
  element.played[0]?.onfinish?.();
  assertEquals(ended, 1);
  // Reduced motion, and an element that cannot animate, end at once.
  leave(element, () => ended += 1, STILL);
  assertEquals(ended, 2);
  leave({}, () => ended += 1, MOTION);
  assertEquals(ended, 3);
});

Deno.test("header layer: the action pill fades in as the block is highlighted and out as it is not", () => {
  const { names, root } = layer();
  names.show([drawn("n1", 320, 1)]);
  const pill = root.children.find((child) => child.dataset["headerActions"] === "n1");
  assert(pill !== undefined);
  assertEquals(pill.properties.get("display"), "none");
  names.highlight(new Set(["n1"]));
  assertEquals(pill.properties.get("display"), "flex");
  assertEquals(pill.played.length, 1, "one fade in");
  // Highlighting again with nothing changed starts nothing.
  names.highlight(new Set(["n1"]));
  assertEquals(pill.played.length, 1);
  names.highlight(new Set());
  assertEquals(pill.played.length, 2, "one fade out");
  assertEquals(pill.properties.get("display"), "flex", "drawn until the fade ends");
  pill.played[1]?.onfinish?.();
  assertEquals(pill.properties.get("display"), "none");
  names.destroy();
});

Deno.test("header layer: a pill shown again while it leaves is not hidden when the leave ends", () => {
  const { names, root } = layer();
  names.show([drawn("n1", 320, 1)]);
  const pill = root.children.find((child) => child.dataset["headerActions"] === "n1");
  assert(pill !== undefined);
  names.highlight(new Set(["n1"]));
  names.highlight(new Set());
  names.highlight(new Set(["n1"]));
  pill.played[1]?.onfinish?.();
  assertEquals(pill.properties.get("display"), "flex");
  names.destroy();
});

/**
 * The frames a zoom must rest before the names layer returns (ADR-0455 addendum, ADR-0503).
 */
const FRAMES_AT_REST = 4;

/**
 * Rests the camera at `zoom` for `frames` moves, answering whether the layer was hidden at the last.
 */
function rest(zoomTo: (zoom: number) => boolean, zoom: number, frames: number): boolean {
  let hidden = true;
  for (let frame = 0; frame < frames; frame++) hidden = zoomTo(zoom);
  return hidden;
}

Deno.test("header layer: a zoom rests the names, writes none, and draws the last four frames after it stops", () => {
  const { names, root, zoomTo } = layer();
  zoomTo(1);
  names.show([drawn("n1", 320, 1)]);
  const before = root.children.find((child) => child.dataset["nameOf"] === "n1");
  assert(before !== undefined);
  // The zoom: the layer stays in the page, frozen, and the names it is handed wait, written
  // nowhere (#2546).
  assertEquals(zoomTo(0.25), true);
  assertEquals(names.element.properties.get("display"), undefined);
  names.show([drawn("n1", 320, 0.25), drawn("n2", 320, 0.25)]);
  assertEquals(root.children.filter((child) => child.dataset["blockHeader"] === "true").length, 1);
  assertEquals(before.played.length, 0, "no fade on a header during a zoom");
  assertEquals(before.properties.get("display"), undefined, "no header restyled during a zoom");
  // Rested for FRAMES_AT_REST less one frames: still frozen.
  assertEquals(rest(zoomTo, 0.25, FRAMES_AT_REST - 1), true);
  assertEquals(names.element.played.length, 0);
  // The fourth frame at rest: the layer thaws and the last names are drawn, with no fade, since
  // the layer never left the page.
  assertEquals(zoomTo(0.25), false);
  assertEquals(names.element.properties.get("display"), undefined);
  assertEquals(names.element.played.length, 0);
  const drawnNames = root.children.filter((child) => child.dataset["blockHeader"] === "true");
  assertEquals(drawnNames.length, 2, "the names that waited are drawn");
  assertEquals(drawnNames.every((child) => child.played.length === 0), true, "no header fades");
  names.destroy();
});

Deno.test("header layer: a zoom that moves a header from the full pill to the chip draws the chip when the layer returns, with no pill left fading", () => {
  const { names, root, zoomTo } = layer();
  zoomTo(1);
  names.show([drawn("n1", 320, 1)]);
  zoomTo(0.25);
  names.show([drawn("n1", 320, 0.25)]);
  assertEquals(rest(zoomTo, 0.25, FRAMES_AT_REST), false);
  const pills = root.children.filter((child) => child.dataset["blockHeader"] === "true");
  assertEquals(pills.length, 1, "the one pill a search can find");
  assertEquals(pills[0]?.style["width"], "32px", "the chip");
  assertEquals(root.children.filter((child) => child.played.length > 0).length, 0, "no ghost");
  names.destroy();
});

Deno.test("header layer: a zoom that hides a header takes it away when the layer returns, and one that brings it back draws it then", () => {
  const { names, root, zoomTo } = layer();
  zoomTo(1);
  names.show([drawn("n1", 320, 1)]);
  zoomTo(0.05);
  names.show([]);
  assert(root.children.some((child) => child.dataset["nameOf"] === "n1"), "waits while resting");
  assertEquals(rest(zoomTo, 0.05, FRAMES_AT_REST), false);
  assertFalse(root.children.some((child) => child.dataset["nameOf"] === "n1"), "gone, no fade");
  zoomTo(1);
  names.show([drawn("n1", 320, 1)]);
  assertFalse(root.children.some((child) => child.dataset["nameOf"] === "n1"), "waits again");
  assertEquals(rest(zoomTo, 1, FRAMES_AT_REST), false);
  const back = root.children.find((child) => child.dataset["nameOf"] === "n1");
  assert(back !== undefined, "drawn when the layer returns");
  assertEquals(back.played.length, 0, "the header itself does not fade in");
  names.destroy();
});

Deno.test("header layer: a name being edited keeps the layer drawn through a zoom", () => {
  const { names } = layer();
  names.move({ x: 0, y: 0, zoom: 1 });
  names.show([drawn("n1", 320, 1)]);
  assertEquals(names.move({ x: 0, y: 0, zoom: 4 }, undefined, true), false);
  assertEquals(names.element.properties.get("display"), undefined);
  names.destroy();
});

Deno.test("header layer: a pan fades nothing, whatever comes and goes", () => {
  const { names, root, zoomTo } = layer();
  zoomTo(1);
  names.show([drawn("n1", 320, 1)]);
  names.move({ x: 500, y: 0, zoom: 1 });
  names.show([drawn("n2", 320, 1)]);
  assertFalse(root.children.some((child) => child.dataset["nameOf"] === "n1"), "gone at once");
  assertEquals(root.children.find((child) => child.dataset["nameOf"] === "n2")?.played.length, 0);
  names.destroy();
});

Deno.test("header layer: the first drawing of a board fades nothing", () => {
  const { names, root } = layer();
  names.move({ x: 0, y: 0, zoom: 1 });
  names.show([drawn("n1", 320, 1)]);
  assertEquals(root.children.find((child) => child.dataset["nameOf"] === "n1")?.played.length, 0);
  names.destroy();
});

Deno.test("header layer: a zoom across many headers draws them all at once when the layer returns, with no fade", () => {
  const { names, root, zoomTo } = layer();
  zoomTo(1);
  names.show(Array.from({ length: 100 }, (_, index) => drawn(`n${index}`, 320, 1)));
  zoomTo(0.05);
  names.show([]);
  assertEquals(rest(zoomTo, 0.05, FRAMES_AT_REST), false);
  assertEquals(root.children.length, 0, "every header taken away at once");
  assertEquals(root.children.filter((child) => child.played.length > 0).length, 0);
  assertEquals(
    names.element.played.length,
    0,
    "the layer never left the page, so it does not fade",
  );
  names.destroy();
});
