/**
 * @module
 * Reading the device's choices and the developer's environment value: ordinary, boundary and
 * hostile input, never a throw and never a name that is no flag taking effect.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  MAX_PLUGIN_FIELDS,
  MAX_PLUGIN_TEXT,
  PLUGIN_IDS,
  readEnvironmentOverrides,
  readStoredOverrides,
  writeStoredOverrides,
} from "../module.ts";

Deno.test("the device's choices read back as they were written, in the table's order", () => {
  const written = writeStoredOverrides(new Map([["tables", true], ["notes", false]]));
  assertEquals(written, '{"notes":false,"tables":true}');
  const read = readStoredOverrides(written);
  assertEquals(read.overrides.get("tables"), true);
  assertEquals(read.overrides.get("notes"), false);
  assertEquals(read.ignored, 0);
});

Deno.test("stored choices: a name that is no flag, or a value that is not true or false, is left out and counted", () => {
  const read = readStoredOverrides(
    JSON.stringify({ tables: true, shapes: "yes", imaginary: true, Tables: true, images: 1 }),
  );
  assertEquals([...read.overrides], [["tables", true]]);
  assertEquals(read.ignored, 4);
});

Deno.test("stored choices: anything that is not a small JSON object reads as nothing set", () => {
  for (const hostile of [...VALUE_EDGES, ...TEXT_EDGES, "[]", "null", "42", '"tables"', "{"]) {
    assertEquals(readStoredOverrides(hostile).overrides.size, 0);
  }
  assertEquals(readStoredOverrides("x".repeat(MAX_PLUGIN_TEXT + 1)).overrides.size, 0);
  const wide = Object.fromEntries(
    Array.from({ length: MAX_PLUGIN_FIELDS + 1 }, (_, at) => [`flag${at}`, true]),
  );
  assertEquals(readStoredOverrides(JSON.stringify(wide)).overrides.size, 0);
});

Deno.test("stored choices: a field named like what every object inherits sets nothing, and the text may be refused whole", () => {
  for (const word of PROTOTYPE_WORDS) {
    const text = `{"tables":true,${JSON.stringify(word)}:true}`;
    const read = readStoredOverrides(text);
    assert([...read.overrides.keys()].every((name) => name === "tables"), word);
  }
  assertEquals(readStoredOverrides('{"tables":true,"__proto__":true}').overrides.size, 0);
  assertEquals(Reflect.get(Object.prototype, "tables"), undefined, "nothing leaked");
});

Deno.test("the environment value turns flags on, off, all, none and back to defaults, in order", () => {
  const on = readEnvironmentOverrides("tables, +shapes -notes");
  assertEquals([...on.overrides], [["tables", true], ["shapes", true], ["notes", false]]);
  assertEquals(readEnvironmentOverrides("all").overrides.size, PLUGIN_IDS.length);
  assertEquals(readEnvironmentOverrides("all -tables").overrides.get("tables"), false);
  assertEquals(readEnvironmentOverrides("none").overrides.get("notes"), false);
  assertEquals(readEnvironmentOverrides("tables defaults").overrides.size, 0);
  assertEquals(readEnvironmentOverrides("  ,, tables ,\n shapes\t").overrides.size, 2);
});

Deno.test("the environment value: a missing value sets nothing, an unknown word is counted, a hostile value is refused", () => {
  assertEquals(readEnvironmentOverrides(undefined).ignored, 0);
  assertEquals(readEnvironmentOverrides("").overrides.size, 0);
  const unknown = readEnvironmentOverrides("tables imaginary -__proto__ constructor");
  assertEquals([...unknown.overrides], [["tables", true]]);
  assertEquals(unknown.ignored, 3);
  assertEquals(readEnvironmentOverrides("x".repeat(MAX_PLUGIN_TEXT + 1)).ignored, 1);
  for (const value of VALUE_EDGES) {
    if (typeof value !== "string" && value !== undefined && value !== null) {
      assertEquals(readEnvironmentOverrides(value).overrides.size, 0);
    }
  }
});
