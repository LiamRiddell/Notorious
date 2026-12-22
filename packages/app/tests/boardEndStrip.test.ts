/**
 * @module
 * The end strip's ports as the page draws them (boardEndStrip.ts): what the refit keeps in view,
 * the clip on the card (never a resize), the layout wait that starts before the layout changes,
 * and hostile inputs: selected ids the board does not draw, rectangles that are not numbers, a
 * card that is gone, a window that grants nothing.
 */
import { assertEquals } from "@std/assert";
import {
  boundsOfRects,
  clipCard,
  clipPathOf,
  type EndStripDeps,
  endStripPorts,
  type EndStripScene,
  focusOf,
} from "../src/boardEndStrip.ts";

/**
 * A scene with blocks `a` and `b` where `placeOf` and `blocksMeeting` find them.
 */
function scene(): EndStripScene {
  const boxes = new Map([["a", { x: 0, y: 0, w: 10, h: 10 }], ["b", {
    x: 50,
    y: 20,
    w: 10,
    h: 10,
  }]]);
  return {
    camera: { x: 0, y: 0, zoom: 2 },
    viewport: { width: 200, height: 100 },
    glideTo: () => {},
    setCamera: () => {},
    placeOf: (id) => boxes.get(id),
    blocksMeeting: (area) => [...boxes.values()].filter((box) => box.x < area.x + area.w),
  };
}

Deno.test("end strip ports: the bounds of rectangles skip what is not a number", () => {
  assertEquals(boundsOfRects([]), null);
  assertEquals(boundsOfRects([{ x: Number.NaN, y: 0, w: 1, h: 1 }]), null);
  assertEquals(
    boundsOfRects([{ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 20, w: 10, h: 10 }]),
    { x: 0, y: 0, w: 60, h: 30 },
  );
});

Deno.test("end strip ports: the refit keeps the selection and the content on screen in view", () => {
  const focus = focusOf(scene(), ["b", "gone", "__proto__"]);
  assertEquals(focus.selection, { x: 50, y: 20, w: 10, h: 10 });
  assertEquals(focus.content, { x: 0, y: 0, w: 60, h: 30 });
  assertEquals(focusOf(scene(), []).selection, null);
});

Deno.test("end strip ports: the clip hides the end edge, the left in a right to left language", () => {
  assertEquals(clipPathOf(300, false), "inset(0px 300px 0px 0px)");
  assertEquals(clipPathOf(300, true), "inset(0px 0px 0px 300px)");
  assertEquals(clipPathOf(Number.NaN, false), "inset(0px 0px 0px 0px)");
  assertEquals(clipPathOf(-5, true), "inset(0px 0px 0px 0px)");
});

/**
 * Whether a stand-in answers what the strip reads and writes of a card, so it can take its place.
 */
function isCard(value: object): value is HTMLElement {
  return Reflect.get(value, "style") !== undefined && Reflect.has(value, "getBoundingClientRect");
}

/**
 * A card that records what is written to its style and reads of its box.
 */
function card() {
  const reads = { layout: 0 };
  const element = {
    style: { clipPath: "", transition: "" },
    getBoundingClientRect: () => {
      reads.layout++;
      return {};
    },
  };
  if (!isCard(element)) throw new Error("the stand-in card answers");
  return { reads, element, node: element };
}

Deno.test("end strip ports: a clip starts from the whole card, eases on the kit's curve and clears", () => {
  const { element, node, reads } = card();
  clipCard(node, 300, 200, false);
  assertEquals(element.style.clipPath, "inset(0px 300px 0px 0px)");
  assertEquals(element.style.transition, "clip-path 200ms var(--ease-in-out-sharp)");
  // The whole card was written down and laid out first, so the transition has somewhere to start.
  assertEquals(reads.layout, 1);
  clipCard(node, 300, 0, false);
  assertEquals(element.style.transition, "");
  clipCard(node, null, 0, false);
  assertEquals(element.style.clipPath, "");
  assertEquals(element.style.transition, "");
});

Deno.test("end strip ports: the layout wait starts before the layout changes, and a refusal takes none", async () => {
  const events: string[] = [];
  const deps: EndStripDeps = {
    scene: () => scene(),
    selection: () => [],
    card: () => null,
    dock: {
      reserve: (width) => {
        events.push(`reserve ${width}`);
        return 0;
      },
      release: () => void events.push("release"),
    },
    whenResized: () => {
      events.push("wait");
      return Promise.resolve();
    },
    rtl: () => false,
  };
  const ports = endStripPorts(deps);
  assertEquals(await ports.commit(300), 0);
  assertEquals(await ports.commit(null), 0);
  assertEquals(events, ["wait", "reserve 300", "wait", "release"]);
  // With no card the clip does nothing, and no scene gives no size.
  ports.clip(100, 200);
  assertEquals(ports.size(), { width: 200, height: 100 });
  const none = endStripPorts({ ...deps, scene: () => null });
  assertEquals(none.size(), null);
  assertEquals(none.camera(), null);
  assertEquals(none.gliding(), false);
  assertEquals(none.focus(), { selection: null, content: null });
});

Deno.test("end strip ports: a scene with no size is no canvas", () => {
  const empty = { ...scene(), viewport: { width: 0, height: 100 } };
  const ports = endStripPorts({
    scene: () => empty,
    selection: () => [],
    card: () => null,
    dock: { reserve: () => 0, release: () => {} },
    whenResized: () => Promise.resolve(),
    rtl: () => false,
  });
  assertEquals(ports.size(), null);
});
