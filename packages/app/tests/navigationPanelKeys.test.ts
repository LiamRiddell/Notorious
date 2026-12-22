/**
 * The navigation panel's list keys: an arrow moves from the row the key landed in, even before any
 * arrow has set the panel's own idea of the active row (Tab puts the keyboard on the first row
 * while that idea is still none). Hostile targets are no row and throw nothing.
 */
import { assertEquals } from "@std/assert";
import { overlayTabTarget, panelKeyHandler, rowOf } from "../src/navigationPanelKeys.ts";
import type { PanelItem } from "../src/navigationPanelModel.ts";

const ITEMS: readonly PanelItem[] = [
  { key: "home", kind: "home", current: false },
  { key: "heading", kind: "heading", heading: "projects" },
  { key: "new", kind: "newProject" },
];

/**
 * A stand-in for an element inside list row `at`.
 */
function insideRow(at: number | string): EventTarget {
  const row = { getAttribute: (name: string) => (name === "data-row" ? String(at) : null) };
  return Object.assign(new EventTarget(), { closest: () => row });
}

function press(key: string, target: EventTarget | null, active: number): number[] {
  const moved: number[] = [];
  const handler = panelKeyHandler({
    items: ITEMS,
    active,
    move: (to) => moved.push(to),
    toggle: () => {},
    askProjectMenu: () => {},
  });
  handler({
    key,
    target,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    repeat: false,
    preventDefault: () => {},
  });
  return moved;
}

Deno.test("list keys: Down in the first row, before any arrow was pressed, moves to the next row", () => {
  assertEquals(press("ArrowDown", insideRow(0), -1), [2]);
});

Deno.test("list keys: the row the key landed in wins over a stale active row", () => {
  assertEquals(press("ArrowUp", insideRow(2), 0), [0]);
});

Deno.test("list keys: with no row under the key the active row is used", () => {
  assertEquals(press("ArrowDown", null, 0), [2]);
});

Deno.test("rowOf: no target, a plain object, a negative, a fraction and a name are no row", () => {
  assertEquals(rowOf(null), null);
  assertEquals(rowOf(new EventTarget()), null);
  assertEquals(rowOf(insideRow(-1)), null);
  assertEquals(rowOf(insideRow(1.5)), null);
  assertEquals(rowOf(insideRow("constructor")), null);
  assertEquals(rowOf(insideRow(3)), 3);
});

Deno.test("overlay tab: Tab wraps from the last stop to the first, Shift+Tab from the first to the last (#3924)", () => {
  assertEquals(overlayTabTarget("Tab", false, 4, 5), 0, "forward from the last");
  assertEquals(overlayTabTarget("Tab", true, 0, 5), 4, "backward from the first");
  assertEquals(overlayTabTarget("Tab", true, -1, 5), 4, "backward from the panel itself");
  assertEquals(overlayTabTarget("Tab", false, 0, 1), 0, "a single stop holds the key");
  assertEquals(overlayTabTarget("Tab", true, 0, 1), 0);
});

Deno.test("overlay tab: inside the panel the browser's own order is left alone", () => {
  assertEquals(overlayTabTarget("Tab", false, 0, 5), null);
  assertEquals(overlayTabTarget("Tab", false, 2, 5), null);
  assertEquals(overlayTabTarget("Tab", true, 3, 5), null);
  assertEquals(
    overlayTabTarget("Tab", false, -1, 5),
    null,
    "forward from the panel goes to its first",
  );
});

Deno.test("overlay tab: other keys, no stops and hostile numbers are left alone", () => {
  assertEquals(overlayTabTarget("Escape", false, 4, 5), null);
  assertEquals(overlayTabTarget("tab", false, 4, 5), null);
  assertEquals(overlayTabTarget("Tab", false, 0, 0), null, "no stops");
  assertEquals(overlayTabTarget("Tab", false, 0, -3), null);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, -2, 9]) {
    assertEquals(overlayTabTarget("Tab", false, bad, 5), null, `place ${bad}`);
    assertEquals(overlayTabTarget("Tab", true, bad, 5), null, `place ${bad}`);
  }
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 2.5]) {
    assertEquals(overlayTabTarget("Tab", false, 1, bad), null, `count ${bad}`);
  }
});
