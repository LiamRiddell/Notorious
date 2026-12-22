/**
 * @module
 * The names Windows keeps for its devices are refused or changed wherever a name becomes a file
 * or folder (#799): `isDeviceName` reads the part before the first dot without its trailing
 * spaces, and knows the console's own names and the ports Windows numbers with superscript
 * digits. Boundary: the ports 0 and 9, a name one character longer, spaces before the dot.
 * Hostile: look-alike digits, long runs of spaces, prototype words.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { isDeviceName } from "../module.ts";

/**
 * Every device name Windows keeps, as the issue lists them.
 */
const DEVICES = [
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "CONIN$",
  "CONOUT$",
  "COM0",
  "COM9",
  "COM¹",
  "COM²",
  "COM³",
  "LPT0",
  "LPT9",
  "LPT¹",
  "LPT³",
];

Deno.test("device names: each is one, in any case and with any extension", () => {
  for (const device of DEVICES) {
    for (const name of [device, device.toLowerCase(), `${device}.md`, `${device}.tar.gz`]) {
      assert(isDeviceName(name), name);
    }
  }
});

Deno.test("device names: boundary: spaces before the dot, and names that only look close", () => {
  assert(isDeviceName("CON .md"));
  assert(isDeviceName("con   .md"));
  assert(isDeviceName("CON "));
  for (const name of ["CONS", "COM10", "LPT", "COM", "CON-1.md", " CON", "XCON", "CON_", "CONIN"]) {
    assertEquals(isDeviceName(name), false, name);
  }
  assertEquals(isDeviceName(""), false);
  assertEquals(isDeviceName(".con"), false, "the part before the first dot is empty");
});

Deno.test("device names: hostile: look-alike digits, long space runs, prototype words", async () => {
  // Digits from other scripts and subscripts are not ports.
  for (const name of ["COM٣", "COM₁", "COM⁴", "ＣＯＮ", "C​ON", "COM\u{1D7D9}"]) {
    assertEquals(isDeviceName(name), false, name);
  }
  const spaced = "CON" + " ".repeat(1_000_000) + "x.md";
  const started = performance.now();
  assertEquals(isDeviceName(spaced), false);
  assert(isDeviceName("CON" + " ".repeat(1_000_000) + ".md"));
  assertFasterThan(performance.now() - started, 100, "a million spaces are counted quickly");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(isDeviceName(word), false, word);
  });
});
