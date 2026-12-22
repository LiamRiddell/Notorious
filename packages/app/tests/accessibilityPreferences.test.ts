/**
 * @module
 * Precise selection as the board reads it (#2965): off by default, on only for the kept word
 * `on`, whatever else the core sent (prototype words, look-alikes, other types) reading as off,
 * and found by name in Settings with More contrast (#2964).
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  BOARD_PREFERENCE_DEFAULTS,
  boardPreferences,
  type KeptBoardPreferences,
} from "../src/boardPreferences.ts";
import { SETTINGS_MESSAGES } from "../src/messages/lazy/settings.ts";
import type { MessageId } from "../src/messages/english.ts";
import { findSettings, settingEntry } from "../src/settingsIndex.ts";

Deno.test("board preferences: Precise selection is off by default and on only when kept as on", () => {
  assertEquals(BOARD_PREFERENCE_DEFAULTS.preciseSelection, false);
  assertEquals(boardPreferences(undefined).preciseSelection, false);
  assertEquals(boardPreferences({}).preciseSelection, false);
  assertEquals(boardPreferences({ precise: "off" }).preciseSelection, false);
  assertEquals(boardPreferences({ precise: "on" }).preciseSelection, true);
});

Deno.test("board preferences: hostile kept values for Precise selection read as off", () => {
  const hostile = [...VALUE_EDGES, ...PROTOTYPE_WORDS, "ON", "On", "оn", "on ", "true", ""];
  for (const [index, kept] of hostile.entries()) {
    // Set from outside the types, as a snapshot from an older or hostile core arrives.
    const sent: KeptBoardPreferences = Object.create(null);
    Reflect.set(sent, "precise", kept);
    const read = boardPreferences(sent);
    assertEquals(read.preciseSelection, false, `edge ${index}`);
  }
});

Deno.test("settings index: More contrast and Precise selection are found by their names, in their sections", () => {
  const say = (message: MessageId): string => {
    const words: unknown = Reflect.get(SETTINGS_MESSAGES, message);
    return typeof words === "string" ? words : message;
  };
  assertEquals(findSettings("contrast", say).map((entry) => entry.id), ["contrast"]);
  assertEquals(findSettings("precise", say).map((entry) => entry.id), ["precise"]);
  assertEquals(settingEntry("contrast")?.section, "appearance");
  assertEquals(settingEntry("precise")?.section, "appearance");
});
