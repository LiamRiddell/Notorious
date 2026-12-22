/**
 * @module
 * The registry assets a run's commands name (ADR-0486, #1985): the pointers in an add, a picture,
 * a row's files and a point, read from a command's input within a fixed bound, and nothing else. A
 * name that is not an id, a field named `asset` outside a pointer, prototype names and inputs that
 * are deep, wide or hostile name none and cost no more than the bound.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { MAX_POINTER_GRANTS } from "@notorious/protocol/contentPointer";
import { namedAssets } from "../src/namedAssets.ts";

const FIRST = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";
const SECOND = "01JB8Q6Z3V4K5M6N7P8Q9R0S1E";
const THIRD = "01JB8Q6Z3V4K5M6N7P8Q9R0S1F";

Deno.test("named assets: an image, a row's files and a content pointer name their ids, in order, each once", () => {
  const rows = [
    { id: "r1", files: [{ asset: `${SECOND}.pdf` }, { asset: `${FIRST}.png` }] },
    { id: "r2", files: [{ asset: `${"ab".repeat(32)}.pdf` }] },
  ];
  const image = { asset: `${FIRST}.png`, width: 4, height: 3 };
  const input = { block: { id: "x", image, content: { asset: THIRD }, table: { rows } } };
  assertEquals(namedAssets(input), [FIRST, THIRD, SECOND]);
  // Without bare ids, only the pictures and files name theirs.
  assertEquals(namedAssets(input, MAX_POINTER_GRANTS, false), [FIRST, SECOND]);
});

Deno.test("named assets: an asset field anywhere else, a legacy blob and every malformed spelling name none", () => {
  const spellings = [
    `${FIRST}`,
    `${FIRST}.`,
    `${FIRST.toLowerCase()}.png`,
    `${FIRST.slice(1)}.png`,
    `${FIRST}0.png`,
    `../${FIRST}.png`,
    `${FIRST}/x.png`,
    `${"ab".repeat(32)}.png`,
    "",
    "image.png",
  ];
  for (const asset of spellings) {
    assertEquals(namedAssets({ image: { asset } }, MAX_POINTER_GRANTS, false), [], asset);
  }
  assertEquals(namedAssets({ asset: `${FIRST}.png` }), []);
  assertEquals(namedAssets({ note: { asset: `${FIRST}.png` } }), []);
  assertEquals(namedAssets({ image: { asset: [`${FIRST}.png`] } }), []);
  assertEquals(namedAssets({ image: { asset: { asset: `${FIRST}.png` } } }), []);
});

Deno.test("named assets: hostile and oversized inputs are bounded and name nothing they should not", async () => {
  for (const value of VALUE_EDGES) assertEquals(namedAssets(value), []);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(namedAssets({ image: { asset: word } }), []);
      assertEquals(namedAssets(JSON.parse(`{"${word}": {"image": {"asset": "${FIRST}.png"}}}`)), [
        FIRST,
      ]);
    }
  });
  // More ids than a run may be vouched for: the first of them.
  const many = Array.from({ length: 500 }, (_, at) => ({
    asset: `${FIRST.slice(0, 20)}${String(at).padStart(6, "0").replace(/[ILOU]/g, "0")}.png`,
  }));
  assertEquals(namedAssets({ files: many }).length <= MAX_POINTER_GRANTS, true);
  // Nested far past the depth bound, and wide past the node bound: nothing is read past them.
  let deep: unknown = { image: { asset: `${FIRST}.png` } };
  for (let level = 0; level < 20; level++) deep = { wrap: deep };
  assertEquals(namedAssets(deep), []);
  const wide = Array.from({ length: 20_000 }, () => ({ nothing: 1 }));
  assertEquals(namedAssets([...wide, { image: { asset: `${SECOND}.png` } }]), []);
});
