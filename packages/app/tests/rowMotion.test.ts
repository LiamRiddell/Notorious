/**
 * @module
 * The panels' row motion (§4.7.4, #1711): a row fades in only when it is new to the data, never
 * when a scroll draws it; a row leaves only when the data lost it, never when a scroll took it off
 * the page; rows that stay glide by layout, after a leaving row's copy has faded; a scroll the list
 * makes to keep the reader's place is no move; reduced motion moves nothing. Hostile: keys named
 * like prototype properties, tops that are not numbers, a change too big to follow, a list
 * replaced, more rows than are read, offset chains with no end, copies that cannot be put back.
 */
import { assert, assertEquals } from "@std/assert";
import { DURATION, EASING } from "@notorious/ui/motion";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type GhostRow,
  MOST_ROWS_IN_MOTION,
  MOST_ROWS_READ,
  type MotionList,
  type MotionRow,
  offsetWithin,
  planRowMotion,
  playRowMotion,
  ROW_LEAVING_ATTRIBUTE,
  type RowAnimation,
  type RowPlace,
  rowPlaces,
  STILL_PLAN,
} from "../src/rowMotion.ts";
import {
  endRowMotion,
  lazyMembership,
  rowMotionMemory,
  startRowMotion,
} from "../src/rowMotionHook.ts";

/**
 * A recorded animation: its keyframes and options, and its listeners to fire by hand.
 */
interface Played {
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  readonly listeners: Map<string, () => void>;
  canceled: boolean;
}

/**
 * An animation that records what it was asked and can finish by hand.
 */
function recorder(
  log: Played[],
): (keyframes: Keyframe[], options: KeyframeAnimationOptions) => RowAnimation {
  return (keyframes, options) => {
    const played: Played = { keyframes, options, listeners: new Map(), canceled: false };
    log.push(played);
    return {
      cancel: () => {
        played.canceled = true;
      },
      addEventListener: (type, listener) => played.listeners.set(type, listener),
    };
  };
}

/**
 * A leaving row's copy that records what is done to it.
 */
interface FakeCopy extends GhostRow {
  readonly attributes: Map<string, string>;
  readonly style: Record<string, string>;
  readonly played: Played[];
  removed: boolean;
}

/**
 * A copy carrying `attributes`.
 */
function fakeCopy(attributes: Record<string, string>): FakeCopy {
  const played: Played[] = [];
  const inner = new Map<string, string>([["id", "inner"]]);
  const copy: FakeCopy = {
    attributes: new Map(Object.entries(attributes)),
    style: {},
    played,
    removed: false,
    setAttribute: (name, value) => copy.attributes.set(name, value),
    removeAttribute: (name) => copy.attributes.delete(name),
    querySelectorAll: () => [{ removeAttribute: (name: string) => inner.delete(name) }],
    animate: recorder(played),
    remove: () => {
      copy.removed = true;
    },
  };
  return copy;
}

/**
 * A row keyed `key` at `top` in `parent`, recording its animations into `log`.
 */
function fakeRow(
  key: string,
  top: number,
  parent: unknown,
  log: Played[],
  extra: { readonly connected?: boolean; readonly copies?: FakeCopy[] } = {},
): MotionRow {
  return {
    offsetTop: top,
    offsetLeft: 8,
    offsetWidth: 240,
    offsetParent: parent,
    isConnected: extra.connected ?? false,
    getAttribute: (name) => name === "data-row-key" ? key : null,
    animate: recorder(log),
    cloneNode: () => {
      const copy = fakeCopy({ "data-row-key": key, role: "listitem", tabindex: "-1" });
      extra.copies?.push(copy);
      return copy;
    },
  };
}

/**
 * A list whose content origin sits at `top` on screen, scrolled by `scrollTop`, drawing `rows`.
 */
function fakeList(top: number, scrollTop = 0): MotionList & { rows: unknown[]; top: number } {
  const list = {
    rows: new Array<unknown>(),
    top,
    offsetTop: 0,
    offsetLeft: 0,
    offsetWidth: 256,
    offsetParent: null,
    scrollTop,
    getBoundingClientRect: () => ({ top: list.top }),
    querySelectorAll: () => list.rows,
  };
  return list;
}

/**
 * Places of `rows`, read in `list`.
 */
function placesOf(list: MotionList): Map<string, RowPlace> {
  return rowPlaces(list, "data-row-key") ?? new Map();
}

/**
 * A membership answer over `keys`.
 */
function holding(...keys: string[]): (key: string) => boolean {
  const set = new Set(keys);
  return (key) => set.has(key);
}

Deno.test("row motion: only rows new to the data fade in, never rows a scroll drew", () => {
  const plan = planRowMotion({
    before: new Map([["a", 0], ["b", 40]]),
    after: new Map([["a", 0], ["b", 40], ["c", 80], ["d", 120]]),
    // "c" was in the data below the view; only "d" is new.
    wasInData: holding("a", "b", "c"),
    isInData: holding("a", "b", "c", "d"),
  });
  assertEquals(plan.added, ["d"]);
  assertEquals(plan.removed, []);
  assertEquals(plan.moved.size, 0);
});

Deno.test("row motion: only rows the data lost leave, never rows a scroll took off", () => {
  const plan = planRowMotion({
    before: new Map([["a", 0], ["b", 40], ["c", 80]]),
    after: new Map([["a", 0], ["c", 40]]),
    wasInData: holding("a", "b", "c", "z"),
    isInData: holding("a", "c", "z"),
  });
  assertEquals(plan.removed, ["b"]);
  assertEquals([...plan.moved], [["c", 40]]);
  const scrolled = planRowMotion({
    before: new Map([["a", 0], ["b", 40]]),
    after: new Map([["b", 40]]),
    wasInData: holding("a", "b"),
    isInData: holding("a", "b"),
  });
  assertEquals(scrolled.removed, []);
});

Deno.test("row motion: reordered rows glide by how far they moved; half a pixel or not a number is no move", () => {
  const plan = planRowMotion({
    before: new Map([["a", 0], ["b", 40], ["c", 80]]),
    after: new Map([["c", 0], ["a", 0.3], ["b", Number.NaN]]),
    wasInData: holding("a", "b", "c"),
    isInData: holding("a", "b", "c"),
  });
  assertEquals([...plan.moved], [["c", 80]]);
});

Deno.test("row motion: a list replaced, a first draw and a change too big all land at once", () => {
  const replaced = planRowMotion({
    before: new Map([["a", 0]]),
    after: new Map([["x", 0]]),
    wasInData: holding("a"),
    isInData: holding("x"),
  });
  assertEquals(replaced, STILL_PLAN);
  const many = new Map<string, number>();
  for (let at = 0; at <= MOST_ROWS_IN_MOTION; at++) many.set(`row-${at}`, at * 40);
  const big = planRowMotion({
    before: new Map([["kept", 0]]),
    after: new Map([["kept", 0], ...many]),
    wasInData: holding("kept"),
    isInData: () => true,
  });
  assertEquals(big, STILL_PLAN);
  // An empty list's first row is new, and fades in.
  const first = planRowMotion({
    before: new Map(),
    after: new Map([["a", 0]]),
    wasInData: () => false,
    isInData: () => true,
  });
  assertEquals(first.added, ["a"]);
});

Deno.test("row motion: keys named like prototype properties are rows like any other", () => {
  const keys = [...PROTOTYPE_WORDS];
  const plan = planRowMotion({
    before: new Map(keys.map((key, at) => [key, at * 40])),
    after: new Map([...keys.slice(1).map((key, at): [string, number] => [key, at * 40]), [
      "new",
      999,
    ]]),
    wasInData: holding(...keys),
    isInData: holding(...keys.slice(1), "new"),
  });
  assertEquals(plan.added, ["new"]);
  assertEquals(plan.removed, keys.slice(0, 1));
  assertEquals(plan.moved.size, keys.length - 1);
});

Deno.test("row motion: a row's place is summed up its offset parents, and a chain with no end stops", () => {
  const list = fakeList(0);
  const box = { offsetTop: 30, offsetLeft: 4, offsetWidth: 0, offsetParent: list };
  const row = { offsetTop: 12, offsetLeft: 2, offsetWidth: 0, offsetParent: box };
  assertEquals(offsetWithin(row, list, "offsetTop"), 42);
  assertEquals(offsetWithin(row, list, "offsetLeft"), 6);
  // A list that is no offset parent of the row: both from the page.
  const page = { offsetTop: 100, offsetLeft: 0, offsetWidth: 0, offsetParent: null };
  const staticList = { offsetTop: 60, offsetLeft: 0, offsetWidth: 0, offsetParent: page };
  const inPage = { offsetTop: 20, offsetLeft: 0, offsetWidth: 0, offsetParent: page };
  assertEquals(offsetWithin(inPage, staticList, "offsetTop"), -40);
  const loop: {
    offsetTop: number;
    offsetLeft: number;
    offsetWidth: number;
    offsetParent: unknown;
  } = {
    offsetTop: 1,
    offsetLeft: 0,
    offsetWidth: 0,
    offsetParent: null,
  };
  loop.offsetParent = loop;
  assert(Number.isFinite(offsetWithin(loop, list, "offsetTop")));
});

Deno.test("row motion: places skip rows with no key, keep the first of two with one key, and stop past the cap", () => {
  const log: Played[] = [];
  const list = fakeList(0);
  list.rows = [
    fakeRow("a", 0, list, log),
    fakeRow("", 40, list, log),
    fakeRow("a", 80, list, log),
    "not a row",
  ];
  const places = placesOf(list);
  assertEquals([...places.keys()], ["a"]);
  assertEquals(places.get("a")?.top, 0);
  list.rows = Array.from(
    { length: MOST_ROWS_READ + 1 },
    (_, at) => fakeRow(`r${at}`, at, list, log),
  );
  assertEquals(rowPlaces(list, "data-row-key"), null);
});

Deno.test("row motion: a new row fades in from space-1 above, ending at its own styles", () => {
  const log: Played[] = [];
  const list = fakeList(0);
  const row = fakeRow("a", 0, list, log);
  const after = new Map<string, RowPlace>([["a", { row, top: 0, left: 0, width: 240 }]]);
  playRowMotion(
    { added: ["a"], removed: [], moved: new Map() },
    { before: new Map(), after, attribute: "data-row-key", put: () => true },
    false,
  );
  assertEquals(log.length, 1);
  assertEquals(log[0]?.keyframes, [{ opacity: 0, transform: "translateY(-4px)", offset: 0 }]);
  assertEquals(log[0]?.options.duration, DURATION["duration-base"]);
  assertEquals(log[0]?.options.easing, EASING["ease-out-strong"]);
});

Deno.test("row motion: a row taken away leaves an inert copy that fades, and its neighbors close the gap after", () => {
  const log: Played[] = [];
  const copies: FakeCopy[] = [];
  const list = fakeList(0);
  const gone = fakeRow("b", 40, list, log, { copies });
  const stays = fakeRow("c", 40, list, log);
  const put: GhostRow[] = [];
  playRowMotion(
    { added: [], removed: ["b"], moved: new Map([["c", 40]]) },
    {
      before: new Map([["b", { row: gone, top: 40, left: 8, width: 240 }]]),
      after: new Map([["c", { row: stays, top: 40, left: 8, width: 240 }]]),
      attribute: "data-row-key",
      put: (copy) => put.push(copy) > 0,
    },
    false,
  );
  const copy = copies[0];
  assert(copy !== undefined);
  assertEquals(put.length, 1);
  for (const name of ["data-row-key", "role", "tabindex"]) assert(!copy.attributes.has(name));
  assertEquals(copy.attributes.get("aria-hidden"), "true");
  assert(copy.attributes.has("inert"));
  assert(copy.attributes.has(ROW_LEAVING_ATTRIBUTE));
  assertEquals([copy.style["top"], copy.style["left"], copy.style["width"]], [
    "40px",
    "8px",
    "240px",
  ]);
  assertEquals(copy.played[0]?.options.duration, DURATION["duration-swap"]);
  assertEquals(copy.played[0]?.options.easing, EASING["ease-exit"]);
  copy.played[0]?.listeners.get("finish")?.();
  assert(copy.removed);
  // The neighbor holds its old place until the copy has faded, then glides.
  const glide = log[0];
  assertEquals(glide?.keyframes, [{ transform: "translateY(40px)", offset: 0 }]);
  assertEquals(glide?.options.delay, DURATION["duration-swap"]);
  assertEquals(glide?.options.fill, "backwards");
  assertEquals(glide?.options.easing, EASING["ease-out-soft"]);
});

Deno.test("row motion: no copy for a row still on the page or one that cannot be put back, and no wait for it", () => {
  const log: Played[] = [];
  const copies: FakeCopy[] = [];
  const list = fakeList(0);
  const reused = fakeRow("b", 40, list, log, { connected: true, copies });
  const lost = fakeRow("d", 80, list, log, { copies });
  const stays = fakeRow("c", 40, list, log);
  playRowMotion(
    { added: [], removed: ["b", "d"], moved: new Map([["c", 40]]) },
    {
      before: new Map([
        ["b", { row: reused, top: 40, left: 0, width: 240 }],
        ["d", { row: lost, top: 80, left: 0, width: 240 }],
      ]),
      after: new Map([["c", { row: stays, top: 40, left: 0, width: 240 }]]),
      attribute: "data-row-key",
      put: () => false,
    },
    false,
  );
  assertEquals(copies.length, 1);
  assertEquals(copies[0]?.played.length, 0);
  assertEquals(log[0]?.options.delay, 0);
});

Deno.test("row motion: under reduced motion nothing fades, leaves or glides", () => {
  const log: Played[] = [];
  const copies: FakeCopy[] = [];
  const list = fakeList(0);
  const row = fakeRow("a", 0, list, log, { copies });
  const place = { row, top: 0, left: 0, width: 240 };
  playRowMotion(
    { added: ["a"], removed: ["a"], moved: new Map([["a", 40]]) },
    {
      before: new Map([["a", place]]),
      after: new Map([["a", place]]),
      attribute: "data-row-key",
      put: () => true,
    },
    true,
  );
  assertEquals(log.length, 0);
  assertEquals(copies.length, 0);
});

Deno.test("row motion: a second change calls off the glide a row was running", () => {
  const log: Played[] = [];
  const list = fakeList(0);
  const row = fakeRow("a", 0, list, log);
  const place = { row, top: 0, left: 0, width: 240 };
  const plan = { added: [], removed: [], moved: new Map([["a", 40]]) };
  const places = {
    before: new Map(),
    after: new Map([["a", place]]),
    attribute: "data-row-key" as const,
    put: () => true,
  };
  playRowMotion(plan, places, false);
  playRowMotion(plan, places, false);
  assertEquals(log.map((played) => played.canceled), [true, false]);
});

Deno.test("row motion: a draw plays only when the data changed, and a first draw plays nothing", () => {
  const log: Played[] = [];
  const list = fakeList(0);
  list.rows = [fakeRow("a", 0, list, log)];
  const memory = rowMotionMemory();
  const data = ["a"];
  startRowMotion(memory, data);
  endRowMotion(memory, list, holding("a"), "data-row-key", false);
  assertEquals(log.length, 0);
  // A draw of the same data (a scroll, a measure) plays nothing.
  const has = memory.has;
  startRowMotion(memory, data);
  endRowMotion(memory, list, has ?? holding("a"), "data-row-key", false);
  assertEquals(log.length, 0);
  list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
  startRowMotion(memory, ["a", "b"]);
  endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
  assertEquals(log.length, 1);
  assertEquals(log[0]?.keyframes[0]?.["opacity"], 0);
});

Deno.test("row motion: a row added above whose place the list keeps by scrolling does not glide", () => {
  const log: Played[] = [];
  const list = fakeList(100);
  list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
  const memory = rowMotionMemory();
  startRowMotion(memory, ["a", "b"]);
  endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
  // A row 40 tall arrives above; the list scrolls 40 to keep the reader's place.
  list.rows = [fakeRow("a", 40, list, log), fakeRow("b", 80, list, log)];
  startRowMotion(memory, ["new", "a", "b"]);
  list.top = 60;
  endRowMotion(memory, list, holding("new", "a", "b"), "data-row-key", false);
  assertEquals(log.length, 0);
});

Deno.test("row motion: a scroll between two changes is not taken for a move", () => {
  const log: Played[] = [];
  const list = fakeList(100);
  list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
  const memory = rowMotionMemory();
  startRowMotion(memory, ["a", "b"]);
  endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
  // The reader scrolls 200; then a row joins below with the rows above where they were.
  list.top = -100;
  list.rows = [
    fakeRow("a", 0, list, log),
    fakeRow("b", 40, list, log),
    fakeRow("c", 80, list, log),
  ];
  startRowMotion(memory, ["a", "b", "c"]);
  endRowMotion(memory, list, holding("a", "b", "c"), "data-row-key", false);
  assertEquals(log.length, 1);
  assertEquals(log[0]?.keyframes[0]?.["opacity"], 0);
});

Deno.test("row motion: a list taken off the page forgets its rows", () => {
  const memory = rowMotionMemory();
  startRowMotion(memory, []);
  endRowMotion(memory, null, holding(), "data-row-key", false);
  assertEquals(memory.places.size, 0);
  assertEquals(memory.list, null);
});

Deno.test("row motion: the key lookup is built once, the first time it is asked", () => {
  let reads = 0;
  const has = lazyMembership(["a", "b"], (row) => {
    reads++;
    return row;
  });
  assertEquals(reads, 0);
  assert(has("a"));
  assert(!has("c"));
  assert(!has("__proto__"));
  assertEquals(reads, 2);
});

Deno.test("row motion: a line above the list that leaves in the draw, its place kept by scrolling, moves no row", () => {
  const log: Played[] = [];
  const list = fakeList(100);
  list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
  let scroll = 36;
  const memory = rowMotionMemory();
  startRowMotion(memory, ["a", "b"], () => scroll);
  endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
  // The draw takes a 36 pixel line from above the list and brings a row below: the list moves up 36
  // in the layout, and the scroll goes 36 back to keep the reader where they were.
  list.rows = [
    fakeRow("a", 0, list, log),
    fakeRow("b", 40, list, log),
    fakeRow("c", 80, list, log),
  ];
  list.top = 64;
  startRowMotion(memory, ["a", "b", "c"], () => scroll);
  list.top = 100;
  scroll = 0;
  endRowMotion(memory, list, holding("a", "b", "c"), "data-row-key", false);
  // Only the new row fades in: a and b are where the reader saw them.
  assertEquals(log.length, 1);
  assertEquals(log[0]?.keyframes[0]?.["opacity"], 0);
});

Deno.test("row motion: a scroll by the reader before the draw is not taken for a line leaving", () => {
  const log: Played[] = [];
  const list = fakeList(100);
  list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
  let scroll = 0;
  const memory = rowMotionMemory();
  startRowMotion(memory, ["a", "b"], () => scroll);
  endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
  // The reader scrolls 200; a row 40 tall then arrives above and the list scrolls 40 to keep the place.
  scroll = 200;
  list.top = -100;
  list.rows = [fakeRow("a", 40, list, log), fakeRow("b", 80, list, log)];
  startRowMotion(memory, ["new", "a", "b"], () => scroll);
  list.top = -140;
  scroll = 240;
  endRowMotion(memory, list, holding("new", "a", "b"), "data-row-key", false);
  assertEquals(log.length, 0);
});

Deno.test("row motion: a scroll reading that is not a number, or none, leaves the shift as the scroll made it", () => {
  for (const reading of [undefined, () => Number.NaN, () => Number.POSITIVE_INFINITY]) {
    const log: Played[] = [];
    const list = fakeList(100);
    list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
    const memory = rowMotionMemory();
    startRowMotion(memory, ["a", "b"], reading);
    endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
    list.rows = [fakeRow("a", 40, list, log), fakeRow("b", 80, list, log)];
    startRowMotion(memory, ["new", "a", "b"], reading);
    list.top = 60;
    endRowMotion(memory, list, holding("new", "a", "b"), "data-row-key", false);
    assertEquals(log.length, 0);
  }
});

Deno.test("row motion: a line leaving and rows added above in one draw move no row that stays", () => {
  const log: Played[] = [];
  const list = fakeList(100);
  list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
  let scroll = 36;
  const memory = rowMotionMemory();
  startRowMotion(memory, ["a", "b"], () => scroll);
  endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
  // The 36 pixel line leaves (the list is 36 higher) and a row 40 tall arrives above; the scroll
  // goes 36 back and 40 on, 4 in all, to keep the reader where they were.
  list.rows = [
    fakeRow("new", 0, list, log),
    fakeRow("a", 40, list, log),
    fakeRow("b", 80, list, log),
  ];
  list.top = 64;
  startRowMotion(memory, ["new", "a", "b"], () => scroll);
  list.top = 60;
  scroll = 40;
  endRowMotion(memory, list, holding("new", "a", "b"), "data-row-key", false);
  // Only the new row fades in.
  assertEquals(log.length, 1);
  assertEquals(log[0]?.keyframes[0]?.["opacity"], 0);
});

Deno.test("row motion: a list origin that is not a number moves nothing and leaves no place to compare with", () => {
  for (const hostile of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const log: Played[] = [];
    const list = fakeList(100);
    list.rows = [fakeRow("a", 0, list, log), fakeRow("b", 40, list, log)];
    const memory = rowMotionMemory();
    startRowMotion(memory, ["a", "b"], () => 0);
    endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
    // The list reads a position that is no number at the start of the next draw, then at its end.
    list.top = hostile;
    list.rows = [fakeRow("a", 40, list, log), fakeRow("b", 80, list, log)];
    startRowMotion(memory, ["new", "a", "b"], () => 0);
    endRowMotion(memory, list, holding("new", "a", "b"), "data-row-key", false);
    // The rows glide for what their tops say (40 each), never by a shift that is no number.
    for (const played of log) {
      for (const frame of played.keyframes) {
        assert(!JSON.stringify(frame).includes("null"), JSON.stringify(frame));
        assert(!JSON.stringify(frame).includes("NaN"), JSON.stringify(frame));
      }
    }
    assertEquals(memory.rest, null);
    // The next draw, with a position again, starts from no rest and shifts as the scroll alone did.
    list.top = 100;
    startRowMotion(memory, ["new", "a", "b", "c"], () => 0);
    endRowMotion(memory, list, holding("new", "a", "b", "c"), "data-row-key", false);
    assertEquals(memory.rest?.origin, 100);
  }
});

Deno.test("row motion: a draw of the same data reads no scroll at its start", () => {
  const list = fakeList(100);
  list.rows = [fakeRow("a", 0, list, []), fakeRow("b", 40, list, [])];
  const data = ["a", "b"];
  let reads = 0;
  const reading = () => {
    reads++;
    return 0;
  };
  const memory = rowMotionMemory();
  startRowMotion(memory, data, reading);
  endRowMotion(memory, list, holding("a", "b"), "data-row-key", false);
  const afterFirst = reads;
  for (let draw = 0; draw < 5; draw++) {
    startRowMotion(memory, data, reading);
    assertEquals(memory.scroll, null);
    assertEquals(memory.origin, null);
  }
  assertEquals(reads, afterFirst);
});
