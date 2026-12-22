/**
 * @module
 * The main menu's state as the window reads it when the menu opens (#1734): this device's
 * preferences from the app's snapshot, each as its default when the core sent none or sent a value
 * that is no choice, and the preference row's action keeping the choice through the core. Hostile:
 * values that are prototype words, look-alikes and the wrong type.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { mainMenuState } from "../src/mainMenuLive.ts";
import type { AppSnapshot } from "../src/types.ts";

/**
 * An app with no vault open, holding `preferences`.
 */
function appWith(preferences: Record<string, unknown>): AppSnapshot {
  const app: AppSnapshot = {
    vault: null,
    entries: [],
    recent: [],
    defaultLocation: "",
    person: "Sam",
  };
  return Object.assign(app, { preferences });
}

Deno.test("main menu state: the preferences the device kept, and the defaults without them", () => {
  const none = mainMenuState(null, false);
  assertEquals([none.wheel, none.guides, none.singleKeys, none.motion], [
    "pans",
    true,
    true,
    "system",
  ]);
  const kept = mainMenuState(
    appWith({ wheel: "zooms", alignment: "off", singleKeys: "off", motion: "on" }),
    true,
  );
  assertEquals([kept.wheel, kept.guides, kept.singleKeys, kept.motion], [
    "zooms",
    false,
    false,
    "on",
  ]);
  assertEquals(kept.board, true);
  assertEquals(kept.vault, false);
});

Deno.test("main menu state: a kept value that is no choice reads as the default, never as a word", () => {
  const odd = [...PROTOTYPE_WORDS, "", "Zooms", "zооms", "OFF", 1, null, {}, ["off"]];
  for (const value of odd) {
    const state = mainMenuState(
      appWith({ wheel: value, alignment: value, singleKeys: value, motion: value }),
      false,
    );
    assertEquals(state.wheel, "pans", String(value));
    assertEquals(state.guides, true, String(value));
    assertEquals(state.singleKeys, true, String(value));
    assertEquals(state.motion, "system", String(value));
  }
});

Deno.test("main menu state: More contrast and Precise selection are off until the device kept them on (#2964, #2965)", () => {
  const none = mainMenuState(null, false);
  assertEquals([none.contrast, none.precise], [false, false]);
  const kept = mainMenuState(appWith({ contrast: "on", precise: "on" }), true);
  assertEquals([kept.contrast, kept.precise], [true, true]);
  // Anything but the word "on" is off: prototype words, look-alikes, other types.
  for (const value of [...PROTOTYPE_WORDS, "", "ON", "оn", "true", 1, true, null, {}, ["on"]]) {
    const state = mainMenuState(appWith({ contrast: value, precise: value }), false);
    assertEquals([state.contrast, state.precise], [false, false], String(value));
  }
});
