/**
 * The contextmenu event the browser raises after the menu key (ADR-0565): an echo of the ask the
 * panel already answered, skipped, while a mouse right press is never skipped. The clock is
 * monotonic but the check holds if it is not: a bad reading only lets a duplicate through.
 */
import { assertEquals } from "@std/assert";
import {
  ECHO_MS,
  isMenuKeyEcho,
  menuKeyDown,
  menuKeyUp,
  NO_MENU_KEY,
  STALE_HOLD_MS,
} from "../src/menuKeyEcho.ts";

const KEYBOARD = { button: 0 };
const MOUSE_RIGHT = { button: 2 };

Deno.test("menu key echo: no menu key pressed, no echo", () => {
  assertEquals(isMenuKeyEcho(NO_MENU_KEY, 1_000, KEYBOARD), false);
  assertEquals(isMenuKeyEcho(NO_MENU_KEY, 0, KEYBOARD), false);
});

Deno.test("menu key echo: just inside the window after the key is let go is an echo, just outside is not", () => {
  const released = menuKeyUp(10_000);
  assertEquals(isMenuKeyEcho(released, 10_000, KEYBOARD), true);
  assertEquals(isMenuKeyEcho(released, 10_000 + ECHO_MS - 1, KEYBOARD), true);
  assertEquals(isMenuKeyEcho(released, 10_000 + ECHO_MS, KEYBOARD), false);
  assertEquals(isMenuKeyEcho(released, 60_000, KEYBOARD), false);
});

Deno.test("menu key echo: a key held down is an echo however long, until it is taken as lost", () => {
  const held = menuKeyDown(1_000);
  // Held for a second, and for two seconds, past the old 400 ms window: the key up brings the event.
  assertEquals(isMenuKeyEcho(held, 2_000, KEYBOARD), true);
  assertEquals(isMenuKeyEcho(held, 3_000, KEYBOARD), true);
  // A key up that never arrived (focus left) does not swallow events for ever.
  assertEquals(isMenuKeyEcho(held, 1_000 + STALE_HOLD_MS, KEYBOARD), false);
});

Deno.test("menu key echo: a mouse right press is never an echo, whatever the key did a moment ago", () => {
  assertEquals(isMenuKeyEcho(menuKeyDown(1_000), 1_001, MOUSE_RIGHT), false);
  assertEquals(isMenuKeyEcho(menuKeyUp(1_000), 1_001, MOUSE_RIGHT), false);
});

Deno.test("menu key echo: a clock that goes backwards or is no number swallows nothing", () => {
  assertEquals(isMenuKeyEcho(menuKeyUp(10_000), 9_000, KEYBOARD), false);
  assertEquals(isMenuKeyEcho(menuKeyDown(10_000), 9_999, KEYBOARD), false);
  for (const now of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(isMenuKeyEcho(menuKeyUp(10_000), now, KEYBOARD), false, String(now));
    assertEquals(isMenuKeyEcho(menuKeyDown(10_000), now, KEYBOARD), false, String(now));
  }
  // A state read from a bad clock is no echo either.
  assertEquals(isMenuKeyEcho(menuKeyUp(Number.NaN), 1_000, KEYBOARD), false);
});
