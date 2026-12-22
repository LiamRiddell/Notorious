/**
 * @module
 * The registry id a picture's or a row file's name points at (#1985, ADR-0486): the 26 characters
 * before the dot of `<id>.<extension>`, and nothing for a legacy blob name or any other spelling.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { registryIdOf } from "../module.ts";

const ID = "01JB8Q0000000000000000ABCD";
const BLOB = "ab".repeat(32);

Deno.test("registry ids: the id comes out of the first form only", async () => {
  assertEquals(registryIdOf(`${ID}.png`), ID);
  assertEquals(registryIdOf(`${ID}.pdf`), ID);
  for (const name of [`${BLOB}.png`, ID, "", ".png", `${ID}x.png`, `${ID.slice(1)}.png`]) {
    assertEquals(registryIdOf(name), null, name);
  }
  // The suffix is dropped and never validated here: a reader checks the name against its pattern
  // first. A suffix that is long is still refused.
  assertEquals(registryIdOf(`${ID}.${"x".repeat(40)}`), null);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(registryIdOf(word), null, word);
  });
});
