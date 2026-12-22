/**
 * @module
 * The size of the template a card carries (#3431): read from the fragment's bounds, so the ghost is
 * the template's own frame at the board's zoom. Hostile: text that is not JSON, not a fragment, a
 * newer one, bounds with no size, and prototype names, all read as no size and never thrown.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BUILT_IN_TEMPLATES } from "@notorious/model/fragment";
import { controlOwnsPress, fragmentSize, type PressTarget } from "../src/panelDrag.ts";

Deno.test("panel drag: a template's size is its fragment's bounds", () => {
  const template = BUILT_IN_TEMPLATES[0];
  const text = JSON.stringify(template?.fragment);
  const size = fragmentSize(text);
  assertEquals(size, {
    w: template?.fragment.origin.bounds.w,
    h: template?.fragment.origin.bounds.h,
  });
});

Deno.test("panel drag: hostile: text that is no fragment has no size", () => {
  const fragment = BUILT_IN_TEMPLATES[0]?.fragment;
  const flat = { ...fragment, origin: { ...fragment?.origin, bounds: { x: 0, y: 0, w: 0, h: 0 } } };
  const newer = { ...fragment, vault: 99 };
  const bad = [
    "",
    "{not json",
    "null",
    "[]",
    "7",
    '"fragment"',
    "{}",
    '{"__proto__":{"w":5,"h":5}}',
    JSON.stringify(flat),
    JSON.stringify(newer),
    "x".repeat(100_000),
    ...PROTOTYPE_WORDS,
  ];
  for (const text of bad) assertEquals(fragmentSize(text), undefined, text.slice(0, 40));
});

/**
 * A press target whose closest control is `control`, which matches only the selectors in `matches`.
 */
function pressOn(control: string | null, matches: readonly string[] = []): PressTarget {
  return {
    closest: () => control === null ? null : { matches: (selector) => matches.includes(selector) },
  };
}

Deno.test("panel drag: a press on an action button or the rename field is the control's own", () => {
  assertEquals(controlOwnsPress(pressOn("button")), true);
  assertEquals(controlOwnsPress(pressOn("input")), true);
  assertEquals(controlOwnsPress(pressOn("menuitem")), true);
});

Deno.test("panel drag: a press on the card's stretched title button, or on the card, drags (#3431)", () => {
  assertEquals(controlOwnsPress(pressOn("button", [".nui-list-row__hit"])), false);
  assertEquals(controlOwnsPress(pressOn(null)), false);
});

Deno.test("panel drag: hostile: no target, and a button that only looks like the title button", () => {
  assertEquals(controlOwnsPress(null), false);
  assertEquals(controlOwnsPress(pressOn("button", [".nui-list-row__hit-fake", "button"])), true);
});
