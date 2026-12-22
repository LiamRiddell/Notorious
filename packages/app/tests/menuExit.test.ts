import { assert, assertEquals } from "@std/assert";
import { DURATION } from "@notorious/ui/motion";
import {
  holdMenuExit,
  MENU_CLOSING_ATTRIBUTE,
  MENU_EXIT_MS,
  type MenuExitClock,
  type MenuExitElement,
} from "../src/menuExit.ts";

/**
 * A menu element that records the attributes set on it.
 */
function fakeMenu(): MenuExitElement & { readonly attributes: Map<string, string> } {
  const attributes = new Map<string, string>();
  return {
    attributes,
    setAttribute: (name, value) => void attributes.set(name, value),
    hasAttribute: (name) => attributes.has(name),
  };
}

/**
 * A clock whose timers run only when the test says, and which reads `reduced`.
 */
function fakeClock(reduced: boolean) {
  const timers: { run: () => void; milliseconds: number; off: boolean }[] = [];
  const clock: MenuExitClock = {
    reduced: () => reduced,
    later: (run, milliseconds) => {
      const timer = { run, milliseconds, off: false };
      timers.push(timer);
      return () => void (timer.off = true);
    },
  };
  const tick = () => timers.filter((timer) => !timer.off).forEach((timer) => timer.run());
  return { clock, timers, tick };
}

Deno.test("menu exit: a closing menu is held for duration-swap, marked and inert, then closes", () => {
  const menu = fakeMenu();
  const { clock, timers, tick } = fakeClock(false);
  let closed = 0;
  holdMenuExit(menu, () => closed++, clock);
  assertEquals(closed, 0, "not yet: the exit runs first");
  assert(menu.attributes.has(MENU_CLOSING_ATTRIBUTE));
  assert(menu.attributes.has("inert"));
  assertEquals(timers[0]?.milliseconds, DURATION["duration-swap"]);
  assertEquals(MENU_EXIT_MS, DURATION["duration-swap"]);
  tick();
  assertEquals(closed, 1);
});

Deno.test("menu exit: reduced motion closes at once and marks nothing", () => {
  const menu = fakeMenu();
  const { clock, timers } = fakeClock(true);
  let closed = 0;
  holdMenuExit(menu, () => closed++, clock);
  assertEquals(closed, 1);
  assertEquals(menu.attributes.size, 0);
  assertEquals(timers.length, 0);
});

Deno.test("menu exit: boundary: no element to hold closes at once", () => {
  const { clock } = fakeClock(false);
  let closed = 0;
  holdMenuExit(null, () => closed++, clock);
  assertEquals(closed, 1);
});

Deno.test("menu exit: a held close called off never closes", () => {
  const { clock, tick } = fakeClock(false);
  let closed = 0;
  const cancel = holdMenuExit(fakeMenu(), () => closed++, clock);
  cancel();
  tick();
  assertEquals(closed, 0);
});

Deno.test("menu exit: hostile: a second close of a menu already leaving adds no second close", () => {
  const menu = fakeMenu();
  const { clock, timers, tick } = fakeClock(false);
  let closed = 0;
  holdMenuExit(menu, () => closed++, clock);
  holdMenuExit(menu, () => closed++, clock);
  assertEquals(timers.length, 1, "one beat");
  tick();
  assertEquals(closed, 1);
});
