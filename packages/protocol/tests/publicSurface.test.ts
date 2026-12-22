/**
 * @module
 * The public entry of the protocol package keeps the same export surface when its lines are
 * regrouped: the names a consumer can import are listed in `publicSurface.json`, which was taken
 * from the entry before it was shortened (#3657), and this test holds the entry to that list.
 */
import { assert, assertEquals } from "@std/assert";
import * as entry from "../module.ts";

const SURFACE_URL = new URL("./publicSurface.json", import.meta.url);

/**
 * The most lines the package entry may hold (the size rule's limit).
 */
const MAX_ENTRY_LINES = 1_000;

Deno.test("the protocol entry exports exactly the names it exported before it was shortened", async () => {
  const expected: unknown = JSON.parse(await Deno.readTextFile(SURFACE_URL));
  assert(Array.isArray(expected));
  assertEquals(Object.keys(entry).sort(), expected);
});

Deno.test("the protocol entry lists no name twice and no name that could reach a prototype", async () => {
  const expected: string[] = JSON.parse(await Deno.readTextFile(SURFACE_URL));
  assertEquals(new Set(expected).size, expected.length);
  for (const name of ["__proto__", "constructor", "prototype", "default"]) {
    assert(!expected.includes(name), `${name} is exported`);
    assert(!Object.hasOwn(entry, name), `${name} is exported`);
  }
});

Deno.test("the protocol entry stays under the size rule", async () => {
  const text = await Deno.readTextFile(new URL("../module.ts", import.meta.url));
  assert(text.split("\n").length <= MAX_ENTRY_LINES);
});
