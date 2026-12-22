/**
 * @module
 * Tests of what the pointer walk leaves out (#3687): a control mostly cut off, measured against its
 * own box and not its text's, and the controls that hold a look under the pointer because they are
 * part of an open menu. Each has a control that is still walked or still reported.
 */
import { assert, assertEquals } from "@std/assert";
import { holdsMenuLook, mostlyCut } from "../core/collector.ts";

const box = (width: number, height: number) => ({ width, height });

Deno.test("mostlyCut: a fully visible control, text button included, is reachable", () => {
  // A 280 by 40 button whose text is a small part of it: the visible share is of its own box.
  assertEquals(mostlyCut(box(280, 40), box(280, 40)), false);
  assertEquals(mostlyCut(box(36, 36), box(36, 36)), false);
});

Deno.test("mostlyCut: under half visible is cut, half and over is reachable", () => {
  assertEquals(mostlyCut(box(100, 100), box(100, 49)), true, "49 percent");
  assertEquals(mostlyCut(box(100, 100), box(100, 50)), false, "exactly half");
  assertEquals(mostlyCut(box(100, 100), box(100, 51)), false, "51 percent");
  assertEquals(mostlyCut(box(154, 40), box(154, 4)), true, "a sliver of a row under a head");
});

Deno.test("mostlyCut: nothing showing, no area and numbers that are not numbers are cut", () => {
  assertEquals(mostlyCut(box(100, 40), null), true);
  assertEquals(mostlyCut(box(0, 40), box(0, 40)), true, "zero width");
  assertEquals(mostlyCut(box(100, 0), box(100, 0)), true, "zero height");
  assertEquals(mostlyCut(box(Number.NaN, 40), box(10, 10)), true, "NaN whole");
  assertEquals(mostlyCut(box(100, 40), box(Number.NaN, 40)), true, "NaN shown");
  assertEquals(mostlyCut(box(Number.POSITIVE_INFINITY, 40), box(10, 10)), true, "infinite");
  assertEquals(mostlyCut(box(-5, 40), box(10, 10)), true, "negative");
});

/**
 * An attribute reader over a table, as the page's element would answer.
 */
function reader(attributes: Record<string, string>) {
  return (name: string): string | null =>
    Object.entries(attributes).find(([key]) => key === name)?.[1] ?? null;
}

Deno.test("holdsMenuLook: an open menu's opener and its highlighted row hold their look", () => {
  assert(holdsMenuLook(reader({ "aria-haspopup": "menu", "aria-expanded": "true" })));
  assert(holdsMenuLook(reader({ "aria-haspopup": "true", "aria-expanded": "true" })));
  assert(holdsMenuLook(reader({ role: "menuitem", "data-highlighted": "true" })));
  assert(holdsMenuLook(reader({ role: "menuitemcheckbox", "data-highlighted": "true" })));
});

Deno.test("holdsMenuLook: negative controls are still reported", () => {
  // An opener whose menu is closed.
  assertEquals(holdsMenuLook(reader({ "aria-haspopup": "menu", "aria-expanded": "false" })), false);
  assertEquals(holdsMenuLook(reader({ "aria-haspopup": "menu" })), false);
  // An expanded control that opens no menu (a disclosure, a tree row).
  assertEquals(holdsMenuLook(reader({ "aria-expanded": "true" })), false);
  assertEquals(holdsMenuLook(reader({ "aria-haspopup": "false", "aria-expanded": "true" })), false);
  // A highlighted part that is no menu row, and a menu row not highlighted.
  assertEquals(holdsMenuLook(reader({ role: "button", "data-highlighted": "true" })), false);
  assertEquals(holdsMenuLook(reader({ "data-highlighted": "true" })), false);
  assertEquals(holdsMenuLook(reader({ role: "menuitem", "data-highlighted": "false" })), false);
});

Deno.test("holdsMenuLook: look-alike and hostile values hold nothing", () => {
  for (const value of ["TRUE", "true ", " true", "1", "yes", "", "__proto__", "true;true"]) {
    assertEquals(holdsMenuLook(reader({ "aria-haspopup": "menu", "aria-expanded": value })), false);
    assertEquals(holdsMenuLook(reader({ role: "menuitem", "data-highlighted": value })), false);
  }
  assertEquals(
    holdsMenuLook(reader({ "aria-haspopup": "__proto__", "aria-expanded": "true" })),
    false,
  );
  assertEquals(holdsMenuLook(reader({ role: "<script>", "data-highlighted": "true" })), false);
  assertEquals(holdsMenuLook(() => null), false);
});
