/**
 * @module
 * The mouse opened menu check (../scripts/menuRingProbe.ts, #3528): a menu is right when it is open
 * with rows, none of them ringed, and no tooltip over it; what the page answers is read with care.
 */
import { assertEquals } from "@std/assert";
import { menuFaults, type MenuState, menuState } from "../scripts/menuRingProbe.ts";

const GOOD: MenuState = { menus: 1, rows: 4, ringed: 0, focusedRow: false, tooltips: 0 };

Deno.test("menu ring probe: an open menu with no ring and no tooltip has no fault", () => {
  assertEquals(menuFaults(GOOD), []);
  assertEquals(menuFaults({ ...GOOD, focusedRow: true }), []);
});

Deno.test("menu ring probe: a ringed row, a tooltip, no menu or two menus are each a fault", () => {
  assertEquals(menuFaults({ ...GOOD, ringed: 1 }).length, 1);
  assertEquals(menuFaults({ ...GOOD, tooltips: 1 }).length, 1);
  assertEquals(menuFaults({ ...GOOD, menus: 0 }).length, 1);
  assertEquals(menuFaults({ ...GOOD, menus: 2 }).length, 1);
  assertEquals(menuFaults({ ...GOOD, rows: 0 }).length, 1);
  assertEquals(
    menuFaults({ menus: 0, rows: 0, ringed: 2, focusedRow: false, tooltips: 1 }).length,
    4,
  );
});

Deno.test("menu ring probe: what the page answers is read back, anything else is no state", () => {
  assertEquals(menuState({ ...GOOD, extra: 1 }), GOOD);
  for (const hostile of [null, undefined, 3, "x", [], {}, { ...GOOD, rows: "4" }]) {
    assertEquals(menuState(hostile), null);
  }
  assertEquals(menuState({ ...GOOD, ringed: -1 }), null);
  assertEquals(menuState({ ...GOOD, ringed: 1.5 }), null);
  assertEquals(menuState({ ...GOOD, ringed: Number.NaN }), null);
  assertEquals(menuState({ ...GOOD, focusedRow: "no" }), null);
});

Deno.test("menu ring probe: prototype names are not read as the state's fields", () => {
  const hostile = JSON.parse(
    '{"__proto__":{"menus":1,"rows":4,"ringed":0,"focusedRow":false,"tooltips":0}}',
  );
  assertEquals(menuState(hostile), null);
});
