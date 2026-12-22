/**
 * @module
 * How a pointed table's rows scroll (#1670, #1668): a step past the last row shown moves the span
 * down a row, past the first moves it up, a step to the top or bottom jumps there, and the wheel
 * over a table whose cell is held moves it by the lines it turned, never for a pinch, a table
 * with no more rows than it shows, a turn outside the table or one already at its end. Hostile:
 * torn numbers, a card frame whose id holds selector characters, a row that is not shown.
 */
import { assert, assertEquals } from "@std/assert";
import type { WindowedRows } from "@notorious/app/plugin";
import { scrollRowsFor, wheelRows, type WheelTurn } from "../src/pointedScroll.ts";

/**
 * Rows of a table of `total` rows, showing `shown` of them from `first`, that record the jumps.
 */
function rowsAt(first: number, shown: number, total: number) {
  const jumps: number[] = [];
  const rows = Array.from(
    { length: shown },
    (_value, at) => ({ id: `r${first + at}`, values: ["x"] }),
  );
  const held: Pick<WindowedRows, "state" | "first" | "total" | "visible" | "scrollTo"> = {
    state: { status: "ready", window: { sequence: 1, start: first, total, fields: ["c0"], rows } },
    first,
    total,
    visible: shown,
    scrollTo: (to) => void jumps.push(to),
  };
  return { rows: held, jumps };
}

Deno.test("pointed scroll: a step past the last row shown moves down one row, past the first up one", () => {
  const down = rowsAt(10, 5, 100);
  // Not at the edge: the cell steps within the rows, nothing scrolls.
  assertEquals(scrollRowsFor(down.rows, "r11", "down"), false);
  assertEquals(down.jumps, []);
  // `moved` reads the span after the jump, which a fixed stand-in does not change.
  scrollRowsFor(down.rows, "r14", "down");
  assertEquals(down.jumps, [11]);
  const up = rowsAt(10, 5, 100);
  scrollRowsFor(up.rows, "r10", "up");
  assertEquals(up.jumps, [9]);
});

Deno.test("pointed scroll: the top and the bottom jump, and the ends of the table go no further", () => {
  const middle = rowsAt(10, 5, 100);
  scrollRowsFor(middle.rows, "r12", "bottom");
  scrollRowsFor(middle.rows, "r12", "last");
  scrollRowsFor(middle.rows, "r12", "top");
  scrollRowsFor(middle.rows, "r12", "first");
  assertEquals(middle.jumps, [100, 100, 0, 0]);
  const start = rowsAt(0, 5, 100);
  scrollRowsFor(start.rows, "r0", "up");
  scrollRowsFor(start.rows, "r0", "top");
  assertEquals(start.jumps, []);
  const end = rowsAt(95, 5, 100);
  scrollRowsFor(end.rows, "r99", "down");
  scrollRowsFor(end.rows, "r99", "bottom");
  assertEquals(end.jumps, []);
});

Deno.test("pointed scroll: a row that is not shown, and rows not ready, never scroll", () => {
  const rows = rowsAt(10, 5, 100);
  scrollRowsFor(rows.rows, "nope", "down");
  scrollRowsFor(rows.rows, "__proto__", "up");
  assertEquals(rows.jumps, []);
  const waiting = { ...rows.rows, state: { status: "waiting" } } as const;
  assertEquals(scrollRowsFor(waiting, "r10", "bottom"), false);
});

/**
 * Runs `use` with a page whose one table card, `frame`, sits at 0, 0 to 400, 300.
 */
function onPage<Value>(frame: string, use: () => Value): Value {
  const card = {
    getAttribute: (name: string) => name === "data-table-frame" ? frame : null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 400, bottom: 300 }),
  };
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { querySelectorAll: () => [card] },
  });
  try {
    return use();
  } finally {
    if (saved === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", saved);
  }
}

/**
 * A wheel event as the scroll reads it.
 */
function wheel(fields: Partial<WheelTurn>): WheelTurn {
  return { ctrlKey: false, deltaMode: 0, deltaY: 120, clientX: 50, clientY: 50, ...fields };
}

Deno.test("pointed scroll: the wheel over the table moves it by the lines turned, never past its ends", () => {
  const { rows } = rowsAt(10, 5, 100);
  onPage("t", () => {
    assertEquals(wheelRows(wheel({ deltaY: 120 }), "t", rows), 3);
    assertEquals(wheelRows(wheel({ deltaY: -120 }), "t", rows), -3);
    assertEquals(wheelRows(wheel({ deltaY: 4, deltaMode: 1 }), "t", rows), 4);
    // A flick is cut, and a nudge is still a row.
    assertEquals(wheelRows(wheel({ deltaY: 100_000 }), "t", rows), 20);
    assertEquals(wheelRows(wheel({ deltaY: 5 }), "t", rows), 1);
  });
  onPage("t", () => {
    // At the end it turns toward, the board's own wheel pans.
    assertEquals(wheelRows(wheel({ deltaY: 120 }), "t", rowsAt(95, 5, 100).rows), 0);
    assertEquals(wheelRows(wheel({ deltaY: -120 }), "t", rowsAt(0, 5, 100).rows), 0);
  });
});

Deno.test("pointed scroll: a pinch, a turn outside the table, a table that shows it all and torn numbers move nothing", () => {
  const { rows } = rowsAt(10, 5, 100);
  onPage("t", () => {
    assertEquals(wheelRows(wheel({ ctrlKey: true }), "t", rows), 0);
    assertEquals(wheelRows(wheel({ clientX: 900 }), "t", rows), 0);
    assertEquals(wheelRows(wheel({ clientY: -1 }), "t", rows), 0);
    assertEquals(wheelRows(wheel({ deltaY: 120 }), "t", rowsAt(0, 5, 5).rows), 0);
    assertEquals(wheelRows(wheel({ deltaY: Number.NaN }), "t", rows), 0);
    assertEquals(wheelRows(wheel({ deltaY: Number.POSITIVE_INFINITY }), "t", rows), 0);
    assertEquals(wheelRows(wheel({ deltaY: 0 }), "t", rows), 0);
  });
  // Another table's card, a look-alike id, selector characters: none is the table's.
  onPage("t2", () => assertEquals(wheelRows(wheel({}), "t", rows), 0));
  onPage(`t"] , [data-x="`, () => assertEquals(wheelRows(wheel({}), "t", rows), 0));
  // No page at all.
  assert(wheelRows(wheel({}), "t", rows) === 0);
});
