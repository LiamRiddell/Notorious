/**
 * @module
 * Where the comment pins are drawn (#2926, #1819): every pin in view drawn where the camera puts it
 * and written only when it moved, the pins thinned to one for each cell of a grid on the board once
 * more are in view than can be told apart (the open pin first, then an unread one), the grid holding
 * still as the camera pans, and every hostile place or zoom drawn as nothing rather than as a crash.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import type { CommentAnchor } from "@notorious/protocol";
import {
  CELL_SIZES,
  cellLevel,
  DENSE_PINS,
  type PinElement,
  PinPlacement,
  type PlacementView,
  RANK,
  SPARSE_PINS,
} from "../src/pinPlacement.ts";
import { PIN_SIZE } from "../src/commentModel.ts";

const VIEWPORT = { width: 1280, height: 720 };

/**
 * The words for a pin that stands for others, as the test reads them.
 */
const standsFor = (others: number): string => `and ${others} more here`;

/**
 * A pin element that counts what is written to it.
 */
function pin() {
  // What is written is kept, so a test can read the pin as the page would show it.
  const style = new Map<string, string>();
  const attributes = new Set<string>(["hidden"]);
  const values = new Map<string, string>();
  // The button inside the pin, which takes what is said about how many pins the pin stands for.
  const buttonValues = new Map<string, string>();
  const button = {
    setAttribute: (name: string, value: string) => void buttonValues.set(name, value),
    removeAttribute: (name: string) => void buttonValues.delete(name),
  };
  let writes = 0;
  const element: PinElement = {
    firstElementChild: button,
    style: {
      setProperty: (name, value) => {
        writes++;
        style.set(name, value);
      },
    },
    setAttribute: (name, value) => {
      attributes.add(name);
      values.set(name, value);
    },
    removeAttribute: (name) => {
      attributes.delete(name);
      values.delete(name);
    },
  };
  return {
    element,
    style,
    attributes,
    values,
    buttonValues,
    writes: () => writes,
    shown: () => !attributes.has("hidden"),
    at: () => style.get("transform"),
  };
}

type Pin = ReturnType<typeof pin>;

/**
 * A view of the board at a camera, with no block under any pin.
 */
function viewAt(x = 0, y = 0, zoom = 1, viewport = VIEWPORT): PlacementView {
  return {
    camera: { x, y, zoom },
    viewport,
    lookup: { block: () => undefined, connectorPoint: () => undefined },
  };
}

/**
 * A placement over pins at board points, each with an element, and the ranks they hold.
 */
function placed(points: readonly (readonly [number, number])[], ranks = new Map<string, number>()) {
  const anchors = new Map<string, CommentAnchor>();
  points.forEach(([x, y], at) => anchors.set(`p${at}`, { type: "board", x, y }));
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: (id) => ranks.get(id) ?? RANK.read,
    standsFor,
  });
  const pins: Pin[] = [];
  for (const id of anchors.keys()) {
    const one = pin();
    pins.push(one);
    placement.attach(id, one.element);
  }
  return { placement, pins, anchors, ranks };
}

/**
 * Pins in rows of `columns`, `gap` apart.
 */
function grid(count: number, columns: number, gap: number): (readonly [number, number])[] {
  return Array.from({ length: count }, (_, at) =>
    [
      (at % columns) * gap,
      Math.floor(at / columns) * gap,
    ] as const);
}

Deno.test("pin placement: a pin in view sits where the camera puts it, on whole pixels, and others are hidden", () => {
  const { placement, pins } = placed([[100, 200], [9000, 9000], [-5000, 40]]);
  placement.place(viewAt());
  assertEquals(pins[0]?.at(), "translate(100px, 200px)");
  assertEquals(pins[0]?.shown(), true);
  assertEquals(pins[1]?.shown(), false);
  assertEquals(pins[2]?.shown(), false);
  // The camera moves: the first pin follows and the zoom scales where it sits, not how big it is.
  placement.place(viewAt(50, 0, 2));
  assertEquals(pins[0]?.at(), "translate(100px, 400px)");
});

Deno.test("pin placement: a pin is written only when it moved, and hidden once when it leaves", () => {
  const { placement, pins } = placed([[100, 200]]);
  placement.place(viewAt());
  const first = pins[0]?.writes() ?? 0;
  for (let frame = 0; frame < 20; frame++) placement.place(viewAt());
  assertEquals(pins[0]?.writes(), first, "a camera that holds still rewrites nothing");
  placement.place(viewAt(10, 0));
  assertEquals(pins[0]?.writes(), first + 1);
  placement.place(viewAt(100_000, 0));
  assertEquals(pins[0]?.shown(), false);
  placement.place(viewAt(0, 0));
  assertEquals(pins[0]?.shown(), true);
  assertEquals(pins[0]?.at(), "translate(100px, 200px)");
});

Deno.test("pin placement: where the blocks are is read again only when arranged", () => {
  // The block's place changes under the pin: a camera frame leaves the pin where it is, an arrange
  // moves it to the block.
  let moved = 0;
  const anchors = new Map<string, CommentAnchor>([["a", {
    type: "block",
    block: "b1",
    x: 0,
    y: 0,
  }]]);
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const one = pin();
  placement.attach("a", one.element);
  const view: PlacementView = {
    camera: { x: 0, y: 0, zoom: 1 },
    viewport: VIEWPORT,
    lookup: {
      block: () => ({ x: moved, y: 0, w: 10, h: 10 }),
      connectorPoint: () => undefined,
    },
  };
  placement.place(view);
  assertEquals(one.at(), "translate(0px, 0px)");
  moved = 300;
  placement.place(view);
  assertEquals(one.at(), "translate(0px, 0px)", "a camera frame does not ask the blocks again");
  placement.arrange();
  placement.place(view);
  assertEquals(one.at(), "translate(300px, 0px)");
});

Deno.test("pin placement: a pin whose block is gone is drawn detached where it was, or not at all", () => {
  const anchors = new Map<string, CommentAnchor>([
    ["kept", { type: "block", block: "gone", x: 0, y: 0, at: { x: 40, y: 50 } }],
    ["lost", { type: "block", block: "gone", x: 0, y: 0 }],
  ]);
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const kept = pin();
  const lost = pin();
  placement.attach("kept", kept.element);
  placement.attach("lost", lost.element);
  placement.place(viewAt());
  assertEquals(kept.at(), "translate(40px, 50px)");
  assertEquals(kept.attributes.has("data-detached"), true);
  assertEquals(lost.shown(), false);
});

Deno.test("pin placement: no view hides every pin, and a pin let go is no longer written", () => {
  const { placement, pins } = placed([[10, 10], [20, 20]]);
  placement.place(viewAt());
  assertEquals(pins.map((one) => one.shown()), [true, true]);
  placement.place(null);
  assertEquals(pins.map((one) => one.shown()), [false, false]);
  placement.place(viewAt());
  placement.attach("p0", null);
  const before = pins[0]?.writes() ?? 0;
  placement.place(viewAt(5, 5));
  assertEquals(pins[0]?.writes(), before);
  assertEquals(pins[1]?.at(), "translate(15px, 15px)");
});

Deno.test("pin placement: an element that comes late is drawn at the next frame, and one let go costs nothing to forget", () => {
  const anchors = new Map<string, CommentAnchor>([
    ["near", { type: "board", x: 10, y: 20 }],
    ["far", { type: "board", x: 90_000, y: 20 }],
  ]);
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const view = viewAt();
  placement.place(view);
  const near = pin();
  const far = pin();
  placement.attach("near", near.element);
  placement.attach("far", far.element);
  assertEquals(near.shown(), false, "nothing is written until the frame places it");
  placement.place(view);
  assertEquals(near.at(), "translate(10px, 20px)");
  assertEquals(near.shown(), true);
  assertEquals(far.shown(), false);
  placement.place(viewAt(1_000_000, 0));
  assertEquals(near.shown(), false);
});

Deno.test("pin placement: letting go of 10,000 pins one at a time is not a pass over the visible pins each time", () => {
  const { placement, pins, anchors } = placed(grid(10_000, 100, 1));
  placement.place(viewAt(0, 0, 1, { width: 4_000, height: 4_000 }));
  assert(pins.filter((one) => one.shown()).length > 0);
  const started = performance.now();
  for (const id of anchors.keys()) placement.attach(id, null);
  const elapsed = performance.now() - started;
  assertFasterThan(elapsed, 250, `forgetting 10,000 pins took ${elapsed.toFixed(0)} ms`);
  placement.place(viewAt());
});

Deno.test("pin placement: up to the dense count every pin in view is drawn", () => {
  const { placement, pins } = placed(grid(DENSE_PINS, 20, 3));
  placement.place(viewAt());
  assertEquals(pins.filter((one) => one.shown()).length, DENSE_PINS);
  assertEquals(placement.thinned, false);
});

Deno.test("pin placement: past the dense count one pin is drawn for each cell, and never more than fit", () => {
  const { placement, pins } = placed(grid(10_000, 100, 3));
  placement.place(viewAt());
  assertEquals(placement.thinned, true);
  const drawn = pins.filter((one) => one.shown()).length;
  // The pins span 300 by 300 pixels at zoom 1: cells of 2 to 4 pins (about 48 to 96 pixels).
  assert(drawn > 0 && drawn <= 64, `${drawn} pins drawn`);
  // At a zoom that puts the whole board across the screen, the cells are as wide on screen, so the
  // drawn pins fit what a screen holds however many pins there are.
  const wide = placed(grid(10_000, 100, 200));
  wide.placement.place(viewAt(0, 0, 0.05));
  const count = wide.pins.filter((one) => one.shown()).length;
  const most = Math.ceil(VIEWPORT.width / (CELL_SIZES * PIN_SIZE)) *
    Math.ceil(VIEWPORT.height / (CELL_SIZES * PIN_SIZE));
  assert(count > 0 && count <= most + 40, `${count} pins drawn, at most about ${most}`);
});

Deno.test("pin placement: the open pin, then an unread one, wins its cell over the rest", () => {
  // 400 pins in one tight cluster, so every pin shares a cell; the one at index 399 is the open one.
  const points = Array.from(
    { length: 400 },
    (_, at) => [10 + (at % 20) * 0.1, 10 + Math.floor(at / 20) * 0.1] as const,
  );
  const ranks = new Map<string, number>([["p399", RANK.open], ["p200", RANK.unread]]);
  const first = placed(points, ranks);
  first.placement.place(viewAt());
  assertEquals(first.placement.thinned, true);
  assertEquals(first.pins.filter((one) => one.shown()).length, 1);
  assertEquals(first.pins[399]?.shown(), true, "the open pin is the one drawn");
  // Without an open pin the unread one is drawn, and with neither the first listed.
  const second = placed(points, new Map([["p200", RANK.unread]]));
  second.placement.place(viewAt());
  assertEquals(second.pins[200]?.shown(), true);
  const third = placed(points, new Map([["p5", RANK.resolved]]));
  third.placement.place(viewAt());
  assertEquals(third.pins.filter((one) => one.shown()).length, 1);
  assertEquals(third.pins[5]?.shown(), false, "a resolved pin gives its cell up to any other");
});

Deno.test("pin placement: the grid holds still as the camera pans, so the same pins are drawn", () => {
  const { placement, pins } = placed(grid(10_000, 100, 8));
  placement.place(viewAt(0, 0, 0.5));
  const shownAt = () => pins.map((one, at) => one.shown() ? at : -1).filter((at) => at >= 0);
  const before = shownAt();
  assert(before.length > 0);
  // A pan of 40 pixels keeps every pin drawn that stays in view.
  placement.place(viewAt(-80, -80, 0.5));
  const after = new Set(shownAt());
  const stayed = before.filter((at) => after.has(at));
  assert(stayed.length >= before.length - 40, `${stayed.length} of ${before.length} stayed drawn`);
});

Deno.test("pin placement: the zoom doubles the cell once and no oftener", () => {
  const levels = [1, 1.2, 1.9, 2, 2.1, 3.9, 4].map(cellLevel);
  assertEquals(cellLevel(0.5), cellLevel(1) + 1);
  assertEquals(cellLevel(2), cellLevel(1) - 1);
  assert(levels.every((level, at) => at === 0 || level <= (levels[at - 1] ?? 0)), levels.join());
  // A cell is at least the cell size of pins wide on screen.
  for (const zoom of [0.001, 0.03, 0.2, 1, 7]) {
    assert((2 ** cellLevel(zoom)) * zoom >= CELL_SIZES * PIN_SIZE * 0.999, String(zoom));
  }
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(cellLevel(bad), 30);
  }
});

Deno.test("pin placement: once thinned the pins stay thinned until the sparse count or fewer are in view", () => {
  // Pins a pixel apart along a line, so a viewport `width` wide holds width + PIN_SIZE + 1 of them (a
  // pin counts a pin's size past each edge). `widthFor` is the width that holds that many.
  const widthFor = (pinsInView: number) => pinsInView - PIN_SIZE - 1;
  const line = Array.from({ length: 400 }, (_, at) => [at, 10] as const);
  const { placement, pins } = placed(line);
  const inView = (count: number) => viewAt(0, 0, 1, { width: widthFor(count), height: 100 });
  const shown = () => pins.filter((one) => one.shown()).length;
  placement.place(inView(DENSE_PINS + 1));
  assertEquals(placement.thinned, true, "one over the dense count is grouped");
  assert(shown() < DENSE_PINS / 4);
  placement.place(inView(SPARSE_PINS + 1));
  assertEquals(placement.thinned, true, "between the two counts: still grouped");
  placement.place(inView(SPARSE_PINS));
  assertEquals(placement.thinned, false, "the sparse count or fewer: every pin is drawn again");
  assertEquals(shown(), SPARSE_PINS);
  placement.place(inView(DENSE_PINS));
  assertEquals(placement.thinned, false, "the dense count itself does not group again");
  assertEquals(shown(), DENSE_PINS);
  placement.place(inView(DENSE_PINS + 1));
  assertEquals(placement.thinned, true, "past it does");
  assertEquals(SPARSE_PINS, Math.floor(DENSE_PINS * 0.8), "the sparse count is four fifths of it");
});

Deno.test("pin placement: places and zooms that are not numbers draw nothing and never throw", () => {
  // Pins at places that are not numbers or are past what a number holds, then zooms and viewports
  // that are no size: nothing is drawn for the first and nothing throws for the rest.
  const hostile: (readonly [number, number])[] = [
    [Number.NaN, 5],
    [5, Number.NaN],
    [Number.POSITIVE_INFINITY, 0],
    [0, Number.NEGATIVE_INFINITY],
    [1e308, 1e308],
    [-1e308, 0],
    [20, 20],
  ];
  const { placement, pins } = placed(hostile);
  placement.place(viewAt());
  assertEquals(pins.map((one) => one.shown()), [false, false, false, false, false, false, true]);
  for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e-300, 1e300]) {
    placement.place(viewAt(0, 0, zoom));
  }
  placement.place(viewAt(Number.NaN, Number.NaN, 1));
  assertEquals(pins.slice(0, 6).every((one) => !one.shown()), true);
  for (
    const size of [{ width: 0, height: 0 }, { width: -5, height: 10 }, {
      width: Number.NaN,
      height: 5,
    }]
  ) {
    placement.place(viewAt(0, 0, 1, size));
  }
});

Deno.test("pin placement: ids that name prototype properties are only ids", () => {
  const points = PROTOTYPE_WORDS.map((_, at) => [at * 10, at * 10] as const);
  const anchors = new Map<string, CommentAnchor>();
  PROTOTYPE_WORDS.forEach((word, at) =>
    anchors.set(word, { type: "board", x: at * 10, y: at * 10 })
  );
  assertEquals(points.length, anchors.size);
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const elements = new Map<string, Pin>();
  for (const word of PROTOTYPE_WORDS) {
    const one = pin();
    elements.set(word, one);
    placement.attach(word, one.element);
  }
  placement.place(viewAt());
  PROTOTYPE_WORDS.forEach((word, at) => {
    assertEquals(elements.get(word)?.at(), `translate(${at * 10}px, ${at * 10}px)`);
  });
  assertEquals(Object.getPrototypeOf(anchors), Map.prototype);
});

Deno.test("pin placement: 10,000 pins in view cost a few hundred writes a frame, not 10,000 (#2926)", () => {
  const { placement, pins } = placed(grid(10_000, 100, 12));
  placement.place(viewAt(0, 0, 0.6));
  const writesBefore = pins.reduce((total, one) => total + one.writes(), 0);
  const started = performance.now();
  for (let frame = 1; frame <= 30; frame++) placement.place(viewAt(frame * 3, frame * 2, 0.6));
  const perFrame = (performance.now() - started) / 30;
  const writes = pins.reduce((total, one) => total + one.writes(), 0) - writesBefore;
  assertFasterThan(perFrame, 20, `a frame took ${perFrame.toFixed(1)} ms`);
  assert(writes / 30 < 500, `${(writes / 30).toFixed(0)} pins written a frame`);
});

Deno.test("pin placement: a pin on a block the scene gets later is drawn when it comes, without arranging (#2926)", () => {
  // The board's comments load before the scene has its blocks, and a card measured later changes
  // where a pin sits: a pin never waits for the next change of the comments to find its block.
  const blocks = new Map<string, { x: number; y: number; w: number; h: number }>();
  const anchors = new Map<string, CommentAnchor>([
    ["a", { type: "block", block: "b1", x: 0.5, y: 0.5 }],
    ["lost", { type: "block", block: "b2", x: 0, y: 0, at: { x: 700, y: 500 } }],
    ["line", { type: "connector", connector: "c1", along: 0.5 }],
  ]);
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const pins = ["a", "lost", "line"].map((id) => {
    const one = pin();
    placement.attach(id, one.element);
    return one;
  });
  const view: PlacementView = {
    camera: { x: 0, y: 0, zoom: 1 },
    viewport: VIEWPORT,
    lookup: {
      block: (id) => blocks.get(id),
      connectorPoint: (id, along) => id === "c1" ? { x: 100 * along, y: 100 } : undefined,
    },
  };
  placement.place(view);
  assertEquals(pins[0]?.shown(), false);
  assertEquals(pins[1]?.at(), "translate(700px, 500px)");
  assertEquals(pins[1]?.attributes.has("data-detached"), true);
  assertEquals(pins[2]?.at(), "translate(50px, 100px)");
  assertEquals(
    placement.waiting,
    true,
    "the pin on a block that is not here yet is asked for again",
  );
  // The block arrives: the next frame draws the pin on it.
  blocks.set("b1", { x: 100, y: 200, w: 40, h: 40 });
  placement.place(view);
  assertEquals(pins[0]?.at(), "translate(120px, 220px)");
  assertEquals(placement.waiting, false, "nothing is asked for once every block is found");
  // A block that comes back after a delete comes as a change that reads the pins again (a refill),
  // not by asking each frame: the pin left at its place is not asked for.
  blocks.set("b2", { x: 300, y: 300, w: 10, h: 10 });
  placement.place(view);
  assertEquals(pins[1]?.at(), "translate(700px, 500px)");
  placement.refill(view);
  placement.place(view);
  assertEquals(pins[1]?.at(), "translate(300px, 300px)");
  assertEquals(pins[1]?.attributes.has("data-detached"), false);
});

Deno.test("pin placement: pins left at the place of a deleted block are not asked after each frame (#2926)", () => {
  // 10,000 pins whose block is gone and left a place: a camera frame asks the scene for none of them.
  let lookups = 0;
  const anchors = new Map<string, CommentAnchor>();
  for (let at = 0; at < 10_000; at++) {
    anchors.set(`d${at}`, { type: "block", block: `gone${at}`, x: 0, y: 0, at: { x: at, y: 0 } });
  }
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const view: PlacementView = {
    camera: { x: 0, y: 0, zoom: 1 },
    viewport: VIEWPORT,
    lookup: {
      block: () => {
        lookups++;
        return undefined;
      },
      connectorPoint: () => undefined,
    },
  };
  placement.place(view);
  const read = lookups;
  for (let frame = 0; frame < 100; frame++) placement.place(view);
  assertEquals(lookups, read, "no lookup after the first read");
  assertEquals(placement.waiting, false);
});

Deno.test("pin placement: it tells when the pins start and stop being thinned, once for each change", () => {
  const told: boolean[] = [];
  const anchors = new Map<string, CommentAnchor>();
  for (let at = 0; at < 400; at++) {
    anchors.set(`p${at}`, { type: "board", x: at % 40, y: Math.floor(at / 40) });
  }
  const placement = new PinPlacement(
    { anchors: () => anchors, rankOf: () => RANK.read, standsFor },
    (thinned) => void told.push(thinned),
  );
  for (const id of anchors.keys()) placement.attach(id, pin().element);
  placement.place(viewAt());
  placement.place(viewAt());
  placement.place(viewAt(1, 1));
  assertEquals(told, [true]);
  // The camera pans past every pin: none is in view, so none is grouped.
  placement.place(viewAt(500, 0));
  assertEquals(told, [true, false]);
  placement.place(null);
  assertEquals(told, [true, false], "a board not drawn yet tells nothing");
});

Deno.test("pin placement: the same pins win the same cells while the camera pans, so nothing swaps or flickers", () => {
  // 10,000 pins on a grid, and a camera that sweeps across them at one zoom, a step at a time.
  const { placement, pins } = placed(grid(10_000, 100, 8));
  const drawnAt = (x: number, y: number): Map<number, boolean> => {
    placement.place(viewAt(x, y, 0.4));
    // Only pins in view are in the map: what is drawn out of view is hidden anyway.
    const inView = new Map<number, boolean>();
    pins.forEach((one, at) => {
      const left = (at % 100) * 8 - x;
      const top = Math.floor(at / 100) * 8 - y;
      if (
        left * 0.4 >= -PIN_SIZE && top * 0.4 >= 0 && left * 0.4 <= VIEWPORT.width + PIN_SIZE &&
        top * 0.4 <= VIEWPORT.height + PIN_SIZE
      ) {
        inView.set(at, one.shown());
      }
    });
    return inView;
  };
  let before = drawnAt(0, 0);
  assertEquals(placement.thinned, true);
  assert([...before.values()].some(Boolean) && [...before.values()].some((shown) => !shown));
  // Seventeen steps of 23 board units: a pin in view in two frames in a row is drawn in both or in
  // neither, so no pin is swapped for another in its cell as the grid moves under the camera.
  for (let step = 1; step <= 17; step++) {
    const after = drawnAt(step * 23, step * 11);
    assertEquals(placement.thinned, true);
    for (const [at, shown] of before) {
      const now = after.get(at);
      if (now !== undefined) assertEquals(now, shown, `pin ${at} swapped at step ${step}`);
    }
    before = after;
  }
});

Deno.test("pin placement: zooming in until few are in view draws every pin, and zooming out groups them again", () => {
  const { placement, pins } = placed(grid(10_000, 100, 8));
  const shown = () => pins.filter((one) => one.shown()).length;
  placement.place(viewAt(0, 0, 0.1));
  assertEquals(placement.thinned, true);
  assert(shown() < 300, "grouped, so fewer than the 300 that are in view");
  // The pins are 8 board units apart: at each zoom the view holds the ones whose screen place is
  // inside it, and once those are fewer than the sparse count every one of them is drawn.
  const crossing: number[] = [];
  for (const zoom of [0.1, 0.2, 0.4, 0.8, 1.6, 3.2, 16]) {
    placement.place(viewAt(0, 0, zoom));
    crossing.push(shown());
    const inView = pins.filter((_, at) => {
      const x = (at % 100) * 8 * zoom;
      const y = Math.floor(at / 100) * 8 * zoom;
      return x >= -PIN_SIZE && y >= 0 && x <= VIEWPORT.width + PIN_SIZE &&
        y <= VIEWPORT.height + PIN_SIZE;
    }).length;
    // Once the pins in view are under the sparse count, every one of them is drawn.
    if (inView <= SPARSE_PINS) assertEquals(shown(), inView, `zoom ${zoom}`);
  }
  assertEquals(placement.thinned, false, "zoomed in, nothing is grouped");
  placement.place(viewAt(0, 0, 0.1));
  assertEquals(placement.thinned, true, "zoomed out again, the pins are grouped again");
  assertEquals(crossing.length, 7);
});

Deno.test("pin placement: a pin grouped away still has a place, and opening it draws it", () => {
  // A comment picked in the panel or stepped to opens at once whatever zoom the board is at.
  const points = Array.from(
    { length: 400 },
    (_, at) => [10 + (at % 20) * 0.1, 10 + Math.floor(at / 20) * 0.1] as const,
  );
  const ranks = new Map<string, number>();
  const { placement, pins, anchors } = placed(points, ranks);
  placement.place(viewAt());
  assertEquals(pins.filter((one) => one.shown()).length, 1);
  const hidden = pins.findIndex((one) => !one.shown());
  assert(hidden >= 0);
  ranks.set(`p${hidden}`, RANK.open);
  placement.arrange();
  placement.place(viewAt());
  assertEquals(pins[hidden]?.shown(), true, "the open pin is drawn");
  assertEquals(
    pins.filter((one) => one.shown()).length,
    1,
    "and it takes its cell, the other goes",
  );
  assertEquals(anchors.size, 400, "no thread was lost");
});

/**
 * 400 pins on a 20 by 20 grid 3.2 board units apart, all inside one cell of 64 at zoom 1.
 */
const CLUSTER = Array.from(
  { length: 400 },
  (_, at) => [(at % 20) * 3.2, Math.floor(at / 20) * 3.2] as const,
);

Deno.test("pin placement: a pin that stands for others says how many, and says it no more when zoomed in", () => {
  const { placement, pins } = placed(CLUSTER);
  placement.place(viewAt());
  const winners = pins.filter((one) => one.shown());
  assertEquals(winners.length, 1);
  assertEquals(winners[0]?.buttonValues.get("data-comment-stands"), "400");
  assertEquals(winners[0]?.buttonValues.get("aria-description"), "and 399 more here");
  assertEquals(pins.filter((one) => one.buttonValues.has("data-comment-stands")).length, 1);
  // Zoomed in until each pin has a cell of its own, none stands for another and the words go.
  placement.place(viewAt(0, 0, 40));
  assertEquals(placement.thinned, false);
  assertEquals(pins.some((one) => one.buttonValues.has("data-comment-stands")), false);
  assertEquals(pins.some((one) => one.buttonValues.has("aria-description")), false);
});

Deno.test("pin placement: only pins that have an element are counted, so hidden comments group nothing", () => {
  // 400 pins have a place, 50 have an element: the rest are threads that are not drawn (resolved ones
  // the person hides, or every pin while comments are hidden), and they neither crowd the view nor win a cell.
  const anchors = new Map<string, CommentAnchor>();
  CLUSTER.forEach(([x, y], at) => anchors.set(`p${at}`, { type: "board", x, y }));
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const live = Array.from({ length: 50 }, (_, at) => {
    const one = pin();
    placement.attach(`p${at}`, one.element);
    return one;
  });
  placement.place(viewAt());
  assertEquals(placement.thinned, false);
  assertEquals(live.filter((one) => one.shown()).length, 50);
  // With 400 elements the same board is grouped, and the live ones are among the 400.
  for (let at = 50; at < 400; at++) placement.attach(`p${at}`, pin().element);
  placement.place(viewAt());
  assertEquals(placement.thinned, true);
});

Deno.test("pin placement: a cell is won by rank, then by the pin nearest its middle, and a rank change reaches it", () => {
  const ranks = new Map<string, number>();
  const { placement, pins } = placed(CLUSTER, ranks);
  placement.place(viewAt());
  // Equal ranks: the pin at (32, 32), the middle of the cell, wins: grid point 10 by 10.
  assertEquals(pins[210]?.shown(), true);
  // Each better rank takes the cell from the one before it, in the order the rules give.
  const order: [string, number][] = [
    ["p1", RANK.resolved],
    ["p2", RANK.read],
    ["p3", RANK.unread],
    ["p4", RANK.draft],
    ["p5", RANK.current],
    ["p6", RANK.open],
  ];
  const winner = () => pins.findIndex((one) => one.shown());
  let expected = 210;
  for (const [id, rank] of order) {
    ranks.set(id, rank);
    placement.rerank();
    placement.place(viewAt());
    // A resolved pin does not beat a read one, so the middle pin still holds the cell then.
    if (rank !== RANK.resolved && rank !== RANK.read) expected = Number(id.slice(1));
    assertEquals(winner(), expected, `after ${id} took rank ${rank}`);
    assertEquals(pins.filter((one) => one.shown()).length, 1);
  }
});

Deno.test("pin placement: a block's pins are read again without reading who ranks (refill keeps the ranks)", () => {
  let asked = 0;
  const anchors = new Map<string, CommentAnchor>();
  CLUSTER.forEach(([x, y], at) => anchors.set(`p${at}`, { type: "board", x, y }));
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => {
      asked++;
      return RANK.read;
    },
    standsFor,
  });
  for (const id of anchors.keys()) placement.attach(id, pin().element);
  placement.place(viewAt());
  assertEquals(asked, 400, "ranked once, to group the first frame");
  placement.refill(viewAt());
  placement.place(viewAt());
  assertEquals(asked, 400, "a refill reads the places and keeps the ranks");
  placement.arrange();
  placement.place(viewAt());
  assertEquals(asked, 800, "new threads are ranked again");
});

Deno.test("pin placement: a pin's place after a card is measured is read by a refill with no camera move", () => {
  // The block's drawn height changes between two frames, as a text card's does once it is measured.
  let height = 40;
  const anchors = new Map<string, CommentAnchor>([["a", {
    type: "block",
    block: "b",
    x: 0.5,
    y: 1,
  }]]);
  const placement = new PinPlacement({
    anchors: () => anchors,
    rankOf: () => RANK.read,
    standsFor,
  });
  const one = pin();
  placement.attach("a", one.element);
  const view: PlacementView = {
    camera: { x: 0, y: 0, zoom: 1 },
    viewport: VIEWPORT,
    lookup: {
      block: () => ({ x: 100, y: 100, w: 80, h: height }),
      connectorPoint: () => undefined,
    },
  };
  placement.place(view);
  assertEquals(one.at(), "translate(140px, 140px)");
  height = 120;
  placement.place(view);
  assertEquals(one.at(), "translate(140px, 140px)", "a camera frame alone does not ask the blocks");
  placement.refill(view);
  placement.place(view);
  assertEquals(one.at(), "translate(140px, 220px)");
  // Nothing drawn yet, or no view: a refill is nothing to do and never throws.
  new PinPlacement({ anchors: () => anchors, rankOf: () => RANK.read, standsFor }).refill(view);
  placement.refill(null);
});

Deno.test("pin placement: the words go on the pin's button, not its wrapper, and a count over 999 is capped", () => {
  // The button holds the name a screen reader says, so the description must be on it; the wrapper is no
  // element a person lands on.
  const { placement, pins } = placed(CLUSTER);
  placement.place(viewAt());
  const winner = pins.find((one) => one.shown());
  assertEquals(winner?.buttonValues.get("aria-description"), "and 399 more here");
  assertEquals(winner?.values.has("aria-description"), false, "nothing on the wrapper");
  assertEquals(winner?.values.has("data-comment-stands"), false);
  // A pin with no button inside takes the words itself (a pin element that is a button alone).
  const alone = pin();
  const flat = { ...alone.element, firstElementChild: null };
  const anchors = new Map<string, CommentAnchor>(
    CLUSTER.map(([x, y], at) => [`q${at}`, { type: "board", x, y }]),
  );
  const second = new PinPlacement({ anchors: () => anchors, rankOf: () => RANK.read, standsFor });
  for (const id of anchors.keys()) second.attach(id, id === "q210" ? flat : pin().element);
  second.place(viewAt());
  assertEquals(alone.values.get("data-comment-stands"), "400");
  // Past 999 the chip says so: 1,200 pins in one cell.
  const many = Array.from(
    { length: 1_200 },
    (_, at) => [(at % 40) * 1.5, Math.floor(at / 40) * 1.5] as const,
  );
  const crowd = placed(many);
  crowd.placement.place(viewAt());
  assertEquals(
    crowd.pins.find((one) => one.shown())?.buttonValues.get("data-comment-stands"),
    "999+",
  );
});
