import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  type ControlElement,
  type ControlHolder,
  keepOutOfTabOrder,
  OUT_OF_TAB_ORDER,
  TABBABLE,
} from "../src/cardTabOrder.ts";

/**
 * A control that keeps its attributes in a map, as an element does.
 */
function control(attributes: Record<string, string> = {}): ControlElement & {
  readonly attributes: Map<string, string>;
} {
  const map = new Map(Object.entries(attributes));
  return {
    attributes: map,
    getAttribute: (name) => map.get(name) ?? null,
    setAttribute: (name, value) => void map.set(name, value),
  };
}

/**
 * A card holding `controls`, recording the selectors it was asked for.
 */
function card(controls: readonly ControlElement[]): ControlHolder & { readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    querySelectorAll: (selectors) => {
      asked.push(selectors);
      return controls;
    },
  };
}

Deno.test("card tab order: every control of a card leaves the Tab order", () => {
  const collapse = control();
  const more = control({ "aria-label": "More" });
  const holder = card([collapse, more]);
  assertEquals(keepOutOfTabOrder(holder), 2);
  assertEquals(collapse.getAttribute("tabindex"), OUT_OF_TAB_ORDER);
  assertEquals(more.getAttribute("tabindex"), OUT_OF_TAB_ORDER);
  // Its other attributes stay as they were.
  assertEquals(more.getAttribute("aria-label"), "More");
  assertEquals(holder.asked, [TABBABLE]);
});

Deno.test("card tab order: a card drawn again changes only what is new", () => {
  // React draws a card again after an edit; the controls already out are left alone.
  const kept = control({ tabindex: OUT_OF_TAB_ORDER });
  const fresh = control();
  assertEquals(keepOutOfTabOrder(card([kept, fresh])), 1);
  assertEquals(keepOutOfTabOrder(card([kept, fresh])), 0);
});

Deno.test("card tab order: a card with no controls, or an explicit stop, is handled", () => {
  assertEquals(keepOutOfTabOrder(card([])), 0);
  // A control the kit made a stop on purpose (a roving index of 0) is still the board's to reach.
  const roving = control({ tabindex: "0" });
  assertEquals(keepOutOfTabOrder(card([roving])), 1);
  assertEquals(roving.getAttribute("tabindex"), OUT_OF_TAB_ORDER);
});

Deno.test("card tab order: the selector names every kind of control a browser tabs to", () => {
  for (const kind of ["button", "a[href]", "input", "select", "textarea", "iframe", "[tabindex]"]) {
    assert(TABBABLE.split(", ").includes(kind), kind);
  }
  assert(TABBABLE.includes('[contenteditable="true"]'));
});

Deno.test("card tab order: hostile: odd Tab index values are replaced, prototypes untouched", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "-1 ", "−1", "-01", "NaN"]) {
      const odd = control({ tabindex: value });
      // Only the exact "-1" counts as out; a look-alike minus or a padded one does not.
      assertEquals(keepOutOfTabOrder(card([odd])), 1, JSON.stringify(value.slice(0, 20)));
      assertEquals(odd.getAttribute("tabindex"), OUT_OF_TAB_ORDER);
    }
  });
});

Deno.test("card tab order: hostile: a card of many controls is handled in one pass", () => {
  const many = Array.from({ length: 10_000 }, () => control());
  assertEquals(keepOutOfTabOrder(card(many)), 10_000);
  assert(many.every((each) => each.getAttribute("tabindex") === OUT_OF_TAB_ORDER));
});
