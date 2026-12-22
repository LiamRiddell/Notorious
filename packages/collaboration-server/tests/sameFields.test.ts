/**
 * @module
 * `sameFields`, the field by field comparison `replay.compare` uses to tell whether a block
 * changed between two points (#836): the same data in any key order is the same, any field that
 * differs is a change, and anything it cannot prove the same (a value that is not plain data,
 * one nested past MAX_FIELD_DEPTH, one that refers to itself) counts as a change, never a hang
 * or a throw.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { MAX_FIELD_DEPTH, sameFields } from "../src/sameFields.ts";

/**
 * A block's fields as the history reads them, with a style, a lock owner and a picture.
 */
const BLOCK = {
  id: "a",
  kind: "image",
  title: "Plan",
  parent: null,
  collapsed: false,
  style: { fill: "blue", fontSize: 14 },
  z: "a0",
  locked: true,
  lockedBy: { kind: "person", name: "Ana" },
  image: { asset: "f".repeat(64), width: 640, height: 480 },
  points: [0, 0, 1, 1],
};

/**
 * An array or object nested `depth` levels down around `leaf`.
 */
function nested(depth: number, leaf: unknown): unknown {
  let value = leaf;
  for (let level = 0; level < depth; level++) value = level % 2 === 0 ? [value] : { value };
  return value;
}

Deno.test("same fields: the same data in any key order is the same", () => {
  assert(sameFields(BLOCK, structuredClone(BLOCK)));
  const reordered = Object.fromEntries(Object.entries(BLOCK).reverse());
  assert(sameFields(BLOCK, reordered));
  assert(sameFields({ style: { b: 1, a: 2 } }, { style: { a: 2, b: 1 } }));
  assert(sameFields([], []));
  assert(sameFields({}, {}));
  assert(sameFields("text", "text"));
  assert(sameFields(null, null));
});

Deno.test("same fields: any field that differs is a change", () => {
  const changes: Record<string, unknown>[] = [
    { style: { fill: "red", fontSize: 14 } },
    { style: { fill: "blue" } },
    { style: { fill: "blue", fontSize: 14, align: "left" } },
    { z: "a1" },
    { locked: false },
    { lockedBy: { kind: "agent", name: "Ana" } },
    { image: { asset: "f".repeat(64), width: 640, height: 481 } },
    { points: [0, 0, 1] },
    { points: [0, 0, 1, 2] },
    { rotation: 45 },
    { parent: "frame" },
    { kind: "sticky" },
  ];
  for (const change of changes) {
    assert(!sameFields(BLOCK, { ...BLOCK, ...change }), JSON.stringify(change));
    assert(!sameFields({ ...BLOCK, ...change }, BLOCK), `reversed ${JSON.stringify(change)}`);
  }
});

Deno.test("same fields: a field left out is the same as one holding undefined", () => {
  assert(sameFields({ a: 1, rotation: undefined }, { a: 1 }));
  assert(sameFields({ a: 1 }, { a: 1, folded: undefined }));
  assert(!sameFields({ a: 1, folded: true }, { a: 1 }));
  assert(!sameFields({ a: undefined, b: 1 }, { a: 1 }));
  assert(!sameFields([undefined], []), "an array keeps its length");
});

Deno.test("same fields: numbers at the edges", () => {
  for (const edge of NUMERIC_EDGES) {
    assert(sameFields(edge, edge), String(edge));
    assert(sameFields({ rotation: edge }, { rotation: edge }), String(edge));
  }
  assert(sameFields(0, -0), "0 and -0 draw the same");
  assert(sameFields(Number.NaN, Number.NaN));
  assert(!sameFields(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1));
  assert(!sameFields(1, "1"));
  assert(!sameFields(0, null));
  assert(!sameFields(0, false));
});

Deno.test("same fields: values at the depth limit compare, deeper ones count as changed", () => {
  assert(sameFields(nested(MAX_FIELD_DEPTH - 1, 1), nested(MAX_FIELD_DEPTH - 1, 1)));
  assert(!sameFields(nested(MAX_FIELD_DEPTH - 1, 1), nested(MAX_FIELD_DEPTH - 1, 2)));
  assert(!sameFields(nested(MAX_FIELD_DEPTH + 1, 1), nested(MAX_FIELD_DEPTH + 1, 1)));
  // A million levels is a bounded walk, not a stack overflow.
  assert(!sameFields(nested(1_000_000, 1), nested(1_000_000, 1)));
});

Deno.test("same fields: hostile: a value that refers to itself ends", () => {
  const one: Record<string, unknown> = { a: 1 };
  one["self"] = one;
  const other: Record<string, unknown> = { a: 1 };
  other["self"] = other;
  assert(sameFields(one, one), "the same object is the same");
  assert(!sameFields(one, other), "a doubt counts as a change");
  const list: unknown[] = [];
  list.push(list);
  assert(!sameFields(list, [[[[[[[[[[]]]]]]]]]]));
});

Deno.test("same fields: hostile: values that are not plain data are the same only as themselves", () => {
  VALUE_EDGES.forEach((value, place) => {
    assert(sameFields(value, value), `value ${place} is itself`);
  });
  assert(!sameFields(new Map([["a", 1]]), new Map([["a", 1]])));
  assert(!sameFields(new Date(0), new Date(0)));
  assert(!sameFields(() => 1, () => 1));
  assert(!sameFields([1], { 0: 1 }), "an array is not an object with the same keys");
  assert(sameFields(Object.create(null), {}), "an object with no prototype is plain data");
});

Deno.test("same fields: hostile: keys named for inherited properties are data", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const one = JSON.parse(`{"${word}": {"polluted": true}}`);
      const same = JSON.parse(`{"${word}": {"polluted": true}}`);
      const other = JSON.parse(`{"${word}": {"polluted": false}}`);
      assert(sameFields(one, same), word);
      assert(!sameFields(one, other), word);
      assert(!sameFields(one, {}), `${word} is not inherited`);
      assert(!sameFields({}, one), `${word} is not inherited, reversed`);
    }
  });
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});
