/**
 * @module
 * Where the keyboard goes after Delete on a board (#1732): the handlers of the removal run whatever
 * the target was, a refusal is handed on, and a target that is not a page element finds no neighbor.
 * The focus itself, on the page, is checked by the "Home's keyboard" stories.
 */
import { assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type DeleteHandOver, useDeleteHandOver } from "../src/homeEntryActions.ts";

/**
 * The hook's answer, read from one render.
 */
function handOver(): DeleteHandOver {
  let held: DeleteHandOver | null = null;
  function Probe() {
    held = useDeleteHandOver();
    return null;
  }
  renderToStaticMarkup(<Probe />);
  if (held === null) throw new TypeError("the probe was not drawn");
  return held;
}

Deno.test("delete hand over: a done removal runs its handler with its value", () => {
  const seen: unknown[] = [];
  const hand = handOver();
  hand.arm(null);
  hand.done((value: string | null) => seen.push(value))("removal-1");
  hand.done((value: string | null) => seen.push(value))(null);
  assertEquals(seen, ["removal-1", null]);
});

Deno.test("delete hand over: a refused removal runs its handler with the refusal", () => {
  const seen: unknown[] = [];
  const hand = handOver();
  hand.arm({});
  hand.refused((refusal) => seen.push(refusal))("refused");
  assertEquals(seen, ["refused"]);
});

Deno.test("delete hand over: a target that is not a page element, however hostile, finds no neighbor", () => {
  const hand = handOver();
  const seen: unknown[] = [];
  for (const target of [undefined, 42, "button", [], { closest: () => null }, ...PROTOTYPE_WORDS]) {
    hand.arm(target);
    hand.done((value: number) => seen.push(value))(1);
  }
  assertEquals(seen.length, 5 + PROTOTYPE_WORDS.length);
  assertEquals(seen.every((value) => value === 1), true);
});
