/**
 * @module
 * Tests for a copy of lines alone (../src/lineFragment.ts, ADR-0447): ends on blocks freed where
 * they are drawn, labels, bends and style kept, anchors dropped, bounds from the ends and bends;
 * the read that keeps free lines and refuses an empty copy; the paste's connect edits centered on
 * a point; and hostile input (too many lines, ends past the board, prototype words, a newer
 * version).
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  boundsOfFragment,
  copyOperations,
  type DrawnLine,
  FRAGMENT_VERSION,
  linesFragment,
  MAX_FRAGMENT_CONNECTORS,
  readFragment,
} from "../fragment.ts";
import { MAX_COORDINATE } from "../src/limits.ts";

/**
 * A line from block a to block b, drawn from (10, 20) to (110, 220), with a label, a bend and
 * anchors on both blocks.
 */
function joined(id = "c1"): DrawnLine {
  return {
    connector: {
      id,
      from: "a",
      to: "b",
      label: "yes",
      waypoints: [{ x: 60, y: 300 }],
      fromAnchor: "right",
      toAnchor: "top",
      style: { color: "red" },
    },
    from: { x: 10.4, y: 20 },
    to: { x: 110, y: 219.6 },
  };
}

/**
 * Placement for a paste moved by (dx, dy), with new ids c1, c2 and so on.
 */
function placement(dx: number, dy: number) {
  let next = 0;
  return {
    dx,
    dy,
    frameFor: () => null,
    newId: (prefix: "b" | "c") => `${prefix}${++next}`,
  };
}

Deno.test("lines fragment: ends on blocks are freed where they are drawn, anchors dropped", () => {
  const made = linesFragment([joined()], "01JB8Q00000000000000000BRD");
  assert(made.ok);
  const fragment = made.fragment;
  assertEquals(fragment.blocks, []);
  assertEquals(fragment.version, FRAGMENT_VERSION);
  const [line] = fragment.connectors;
  assertEquals(line?.from, { x: 10, y: 20 });
  assertEquals(line?.to, { x: 110, y: 220 });
  assertEquals(line?.label, "yes");
  assertEquals(line?.waypoints, [{ x: 60, y: 300 }]);
  assertEquals(line?.style, { color: "red" });
  assertEquals(line?.fromAnchor, undefined);
  assertEquals(line?.toAnchor, undefined);
  // The bounds hold both ends and the bend.
  assertEquals(fragment.origin.bounds, { x: 10, y: 20, w: 100, h: 280 });
  assertEquals(boundsOfFragment(fragment), fragment.origin.bounds);
});

Deno.test("lines fragment: a free end stays where it is", () => {
  const free: DrawnLine = {
    connector: { id: "c1", from: { x: 5, y: 5 }, to: "b", label: "" },
    from: { x: 999, y: 999 },
    to: { x: 50, y: 60 },
  };
  const made = linesFragment([free], null);
  assert(made.ok);
  assertEquals(made.fragment.connectors[0]?.from, { x: 5, y: 5 });
  assertEquals(made.fragment.connectors[0]?.to, { x: 50, y: 60 });
});

Deno.test("lines fragment: read back whole, and pasted as free lines centered on a point", () => {
  const made = linesFragment([joined("c1"), joined("c2")], null);
  assert(made.ok);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok, read.ok ? "" : read.message);
  assertEquals(read.fragment.connectors.length, 2);
  const bounds = boundsOfFragment(read.fragment);
  const at = { x: 1000, y: 1000 };
  const dx = Math.round(at.x - (bounds.x + bounds.w / 2));
  const dy = Math.round(at.y - (bounds.y + bounds.h / 2));
  const plan = copyOperations(read.fragment, placement(dx, dy));
  assert(plan.ok);
  // Two connect edits, one change, and no block made.
  assertEquals(plan.created, []);
  assertEquals(plan.operations.map((operation) => operation.action), ["connect", "connect"]);
  const first = plan.operations[0];
  assert(first?.action === "connect");
  assertEquals(first.from, { x: 10 + dx, y: 20 + dy });
  assertEquals(first.waypoints, [{ x: 60 + dx, y: 300 + dy }]);
});

Deno.test("lines fragment: a copy with no block and no free line is refused by name", () => {
  const made = linesFragment([joined()], null);
  assert(made.ok);
  // A line with an end on a block the copy does not hold goes with no copy of lines alone.
  const stray = {
    ...made.fragment,
    connectors: [{ id: "c9", from: "a", to: { x: 1, y: 1 }, label: "" }],
  };
  const read = readFragment(stray);
  assert(!read.ok);
  assertEquals(read.code, "invalid");
  const empty = readFragment({ ...made.fragment, connectors: [] });
  assert(!empty.ok);
  assertEquals(empty.code, "invalid");
});

Deno.test("lines fragment: a newer version is refused as newer, by the one version check", () => {
  const made = linesFragment([joined()], null);
  assert(made.ok);
  const read = readFragment({ ...made.fragment, version: FRAGMENT_VERSION + 1 });
  assert(!read.ok);
  assertEquals(read.code, "newer_fragment");
  const older = readFragment({ ...made.fragment, vault: 2 });
  assert(!older.ok);
  assertEquals(older.code, "older_fragment");
});

Deno.test("lines fragment: none, too many, and lines past the board's edge are refused", () => {
  assertEquals(linesFragment([], null).ok, false);
  const many = Array.from({ length: MAX_FRAGMENT_CONNECTORS + 1 }, (_, at) => joined(`c${at}`));
  const tooMany = linesFragment(many, null);
  assert(!tooMany.ok);
  assertEquals(tooMany.code, "too_large");
  const far = { ...joined(), to: { x: MAX_COORDINATE * 2, y: 0 } };
  const point = { ...joined(), to: { x: 10, y: 20 } };
  const broken = { ...joined(), from: { x: Number.NaN, y: 0 } };
  const refused = linesFragment([far, point, broken], null);
  assert(!refused.ok);
  assertEquals(refused.code, "invalid");
  // The lines that can be copied still are, the rest left out.
  const some = linesFragment([far, joined("c2")], null);
  assert(some.ok);
  assertEquals(some.fragment.connectors.map((line) => line.id), ["c2"]);
});

Deno.test("lines fragment: prototype words as ids paste under new ids, nothing polluted", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const made = linesFragment([joined(word)], null);
      if (!made.ok) continue;
      const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
      if (!read.ok) continue;
      const plan = copyOperations(read.fragment, placement(0, 0));
      assert(plan.ok, word);
      const [first] = plan.operations;
      assert(first?.action === "connect", word);
      assertEquals(first.id, "c1", word);
    }
  });
});
