/**
 * @module
 * The scroll wheel's choice (#2664, design specification 4.18.7): what a kept preference reads as,
 * the two kept in step both ways without an echo, `app.view.wheel` through the page's commands
 * with hostile values refused by name, the board preferences handing the choice to the canvas,
 * and the Settings control's value read from what the radio group reports.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { connectWheelWriter, keptWheelChoice, setWheelPreference } from "../src/wheelPreference.ts";
import {
  BOARD_PREFERENCE_DEFAULTS,
  type BoardPreferences,
  boardPreferences,
} from "../src/boardPreferences.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { wheelChoice } from "../src/settingsScreen.tsx";
import { type DeviceStorage } from "../src/deviceStorage.ts";
import { markWheelAsked, WHEEL_ASKED_KEY, wheelAsked } from "../src/wheelChoiceBanner.tsx";
import { zoomEntries } from "../src/zoomMenu.tsx";
import type { PageCall } from "../src/toolSlots.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("wheel preference: zooms reads as Zooms, anything else as Pans", () => {
  assertEquals(keptWheelChoice("zooms"), "zooms");
  assertEquals(keptWheelChoice("pans"), "pans");
  const hostile = [...VALUE_EDGES, ...PROTOTYPE_WORDS, "Zooms", "ZOOMS", "zoom", "zooms ", ""];
  for (const [index, kept] of hostile.entries()) {
    assertEquals(keptWheelChoice(kept), "pans", `edge ${index}`);
  }
  assertEquals(wheelChoice("zooms"), "zooms");
  for (const value of ["pans", "", "__proto__", "ZOOMS", "zooms\u200b"]) {
    assertEquals(wheelChoice(value), "pans", value);
  }
});

Deno.test("wheel preference: the writer is told of a choice, never of anything else, and never before it is connected", () => {
  const written: string[] = [];
  // Before the app connects its writer a choice goes nowhere.
  setWheelPreference("zooms");
  connectWheelWriter((value) => void written.push(value));
  try {
    setWheelPreference("zooms");
    setWheelPreference("pans");
    for (
      const [index, value] of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "Zooms", "zoom", ""].entries()
    ) {
      setWheelPreference(value);
      assertEquals(written.length, 2, `edge ${index} reached the core`);
    }
    assertEquals(written, ["zooms", "pans"]);
  } finally {
    connectWheelWriter(null);
  }
  setWheelPreference("zooms");
  assertEquals(written.length, 2, "a disconnected writer hears nothing");
});

Deno.test("app.view.wheel: takes Pans or Zooms and refuses everything else by name", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  // The two choices run, each recorded once.
  commands.run("app.view.wheel", { choice: "zooms" });
  commands.run("app.view.wheel", { choice: "pans" });
  assertEquals(log.filter((line) => line.startsWith("wheel")), ["wheel zooms", "wheel pans"]);
  // Anything else is refused: a wrong case, a prototype word, look-alike letters, a hidden
  // character, a number, nothing at all.
  for (
    const choice of [
      "Zooms",
      "zoom",
      "",
      "__proto__",
      "constructor",
      "\uff5a\uff4f\uff4f\uff4d\uff53",
      "zooms\u200b",
      3,
      null,
      undefined,
      {},
    ]
  ) {
    assertThrows(() => commands.run("app.view.wheel", { choice }), Error, "", String(choice));
  }
  assertThrows(() => commands.run("app.view.wheel", {}), Error);
  assertEquals(log.filter((line) => line.startsWith("wheel")).length, 2, "nothing half set");
});

Deno.test("wheel preference: the board preferences carry the choice to the canvas", () => {
  assertEquals(BOARD_PREFERENCE_DEFAULTS.wheel, "pans");
  assertEquals(boardPreferences(undefined).wheel, "pans");
  assertEquals(boardPreferences({ wheel: "zooms" }).wheel, "zooms");
  assertEquals(boardPreferences({ wheel: "zooms", navigation: "trackpad" }).navigation, "trackpad");
  // A value outside the two arrives from a core of another version, so it is read untyped.
  for (const kept of ["", "Zooms", "__proto__", "zoom"]) {
    const read: BoardPreferences = Reflect.apply(boardPreferences, undefined, [{ wheel: kept }]);
    assertEquals(read.wheel, "pans", kept);
  }
});

/**
 * A device state kept in memory, with what it holds readable.
 */
function memoryDevice(initial?: string): DeviceStorage {
  const kept = new Map<string, string>(initial === undefined ? [] : [[WHEEL_ASKED_KEY, initial]]);
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
  };
}

Deno.test("wheel banner: it asks until the device keeps that it asked, and never again after", () => {
  const device = memoryDevice();
  assertEquals(wheelAsked(device), false);
  markWheelAsked(device);
  assertEquals(wheelAsked(device), true);
  // No device state keeps nothing, so it asks and marks nothing.
  assertEquals(wheelAsked(null), false);
  markWheelAsked(null);
});

Deno.test("wheel banner: a kept value that is not the mark of an answer asks once more", () => {
  const hostile = [
    "",
    "asked",
    "true",
    "{",
    "null",
    "[]",
    "{}",
    '{"asked":false}',
    '{"asked":"true"}',
    '{"asked":1}',
    '{"__proto__":{"asked":true}}',
    "x".repeat(100_000),
  ];
  for (const [index, kept] of hostile.entries()) {
    assertEquals(wheelAsked(memoryDevice(kept)), false, `edge ${index}`);
  }
  assertEquals(wheelAsked(memoryDevice('{"asked":true,"later":1}')), true);
});

Deno.test("zoom menu: the Scroll wheel submenu offers both choices with the kept one checked, and runs app.view.wheel", () => {
  const calls: PageCall[] = [];
  const entries = zoomEntries((call) => void calls.push(call), {});
  const row = entries.find((entry) => entry.label === "Scroll wheel");
  assertEquals(row?.items?.map((item) => item.label), ["Pans the board", "Zooms the board"]);
  assertEquals(row?.items?.map((item) => item.checked), [true, false]);
  assertEquals(row?.items?.map((item) => item.type), ["radio", "radio"]);
  row?.items?.[1]?.run?.();
  assertEquals(calls, [{ command: "app.view.wheel", input: { choice: "zooms" } }]);
  // With Zooms kept, it is the one checked; anything else kept reads as Pans.
  const zooming = zoomEntries(() => {}, { wheel: "zooms" }).find((one) =>
    one.label === "Scroll wheel"
  );
  assertEquals(zooming?.items?.map((item) => item.checked), [false, true]);
  for (const wheel of ["", "Zooms", "__proto__", "zoom"]) {
    const read = zoomEntries(() => {}, { wheel }).find((one) => one.label === "Scroll wheel");
    assertEquals(read?.items?.map((item) => item.checked), [true, false], wheel);
  }
});
