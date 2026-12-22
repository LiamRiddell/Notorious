/**
 * @module
 * Whether Windows is saving power (#160, ADR-0280): the status bytes are read the way
 * `SYSTEM_POWER_STATUS` lays them out, a wrong-sized or hostile buffer says no, and a probe that
 * cannot look (no FFI grant, no Windows) never holds work back.
 */
import { assertEquals } from "@std/assert";
import { LOW_BATTERY_PERCENT, savesPower, systemPowerSaving } from "../module.ts";

/**
 * A status buffer: mains (0 battery, 1 mains, 255 unknown), battery flag, level, system flag.
 */
function status(mains: number, level: number, flags: number, size = 12): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes[0] = mains;
  bytes[1] = 0;
  bytes[2] = level;
  bytes[3] = flags;
  return bytes;
}

Deno.test("power: battery saver being on is saving power, on mains or not", () => {
  assertEquals(savesPower(status(1, 100, 1)), true);
  assertEquals(savesPower(status(0, 90, 1)), true);
});

Deno.test("power: a battery at or below the low mark saves power, above it or on mains does not", () => {
  assertEquals(savesPower(status(0, LOW_BATTERY_PERCENT, 0)), true);
  assertEquals(savesPower(status(0, LOW_BATTERY_PERCENT + 1, 0)), false);
  assertEquals(savesPower(status(1, 5, 0)), false);
  assertEquals(savesPower(status(255, 5, 0)), false);
});

Deno.test("power: an unknown battery level is not low", () => {
  assertEquals(savesPower(status(0, 255, 0)), false);
});

Deno.test("power: a buffer of the wrong size, and the flag's other values, say no", () => {
  assertEquals(savesPower(new Uint8Array(0)), false);
  assertEquals(savesPower(status(0, 1, 1, 11)), false);
  assertEquals(savesPower(status(1, 100, 2)), false);
  assertEquals(savesPower(status(1, 100, 255)), false);
});

Deno.test("power: the probe answers a boolean and never throws", () => {
  assertEquals(typeof systemPowerSaving(), "boolean");
});
