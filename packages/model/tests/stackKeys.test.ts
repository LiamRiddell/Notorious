/**
 * @module
 * Tests of the stacking keys (#187, ADR-0070): a key between any two others and at either end,
 * short runs spread through a gap, keys that never pass 64 characters however many times an item
 * goes to the front, and bounds an agent made up, hostile ones included, answered with null
 * rather than a key out of order.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_STACK_KEY, STACK_KEY_DIGITS, STACK_KEY_PATTERN } from "@notorious/protocol";
import {
  FIRST_STACK_KEY,
  keyAfter,
  keyBefore,
  keyBetween,
  type KeyedItem,
  keysBetween,
  placeRun,
} from "../blocks.ts";
import { seededRandom } from "../module.ts";

/**
 * A random key of 1 to `longest` digits, from `random`.
 */
function randomKey(random: () => number, longest = 6): string {
  const length = 1 + Math.floor(random() * longest);
  let key = "";
  for (let at = 0; at < length; at++) {
    key += STACK_KEY_DIGITS.charAt(Math.floor(random() * STACK_KEY_DIGITS.length));
  }
  return key;
}

/**
 * Whether a list of keys rises strictly, each a stacking key.
 */
function risesStrictly(keys: readonly string[]): boolean {
  return keys.every((key, at) =>
    STACK_KEY_PATTERN.test(key) && (at === 0 || present(keys[at - 1]) < key)
  );
}

Deno.test("stack keys: above the top and below the bottom, keys count like whole numbers", () => {
  assertEquals(keyBetween(null, null), FIRST_STACK_KEY, "the first key of a band");
  assertEquals(FIRST_STACK_KEY, "V1");
  assertEquals(keyAfter("V1"), "V2");
  assertEquals(keyAfter("Vz"), "W01", "past Vz the next key has one digit more");
  assertEquals(keyAfter("Wzz"), "X001");
  assertEquals(keyAfter("V"), "V1", "a short key counts as padded with zeros");
  assertEquals(keyAfter("U5"), FIRST_STACK_KEY, "a key below the middle has the first key above");
  assertEquals(keyBefore("V1"), "Uz");
  assertEquals(keyBefore("Uz"), "Uy");
  assertEquals(keyBefore("U0"), "Tzz", "past U0 the next key down has one digit more");
  assertEquals(keyBetween("", "V1"), "Uz", "an empty key below is no bound");
  assertEquals(keyBetween("V", "X"), "W");
  const between = present(keyBetween("V", "W"));
  assert("V" < between && between < "W", between);
});

Deno.test("stack keys: any two keys have a key strictly between them, or an honest null", () => {
  const random = seededRandom(187);
  let nulls = 0;
  for (let round = 0; round < 20_000; round++) {
    const first = randomKey(random);
    const second = randomKey(random);
    // The next key up and down from any key is a key on the right side of it.
    const after = keyAfter(first);
    assert(after !== null && after > first && STACK_KEY_PATTERN.test(after), first);
    const before = keyBefore(first);
    assert(before === null ? /^0+$/.test(first) : before < first, first);
    if (first === second) continue;
    const [low, high] = first < second ? [first, second] : [second, first];
    const key = keyBetween(low, high);
    if (key === null) {
      nulls++;
      // Only a key directly after another, such as a and a0, leaves no room.
      assert(high.startsWith(low) && /^0+$/.test(high.slice(low.length)), `${low} ${high}`);
      continue;
    }
    assert(low < key && key < high, `${low} < ${key} < ${high}`);
    assert(STACK_KEY_PATTERN.test(key) && !key.endsWith("0"), key);
  }
  assert(nulls < 200, `${nulls} pairs had no room`);
});

Deno.test("stack keys: boundary: equal, reversed and adjacent bounds have no key between", () => {
  assertEquals(keyBetween("V", "V"), null);
  assertEquals(keyBetween("W", "V"), null);
  assertEquals(keyBetween("a", "a0"), null);
  assertEquals(keyBetween(null, "0"), null, "nothing sorts under 0 but the empty key");
  assertEquals(keyBetween(null, ""), null);
  assertEquals(keyBetween("z".repeat(MAX_STACK_KEY), null), null, "no room within 64 characters");
  const long = `${"V".repeat(MAX_STACK_KEY - 1)}W`;
  assertEquals(keyBetween(`${"V".repeat(MAX_STACK_KEY)}`, long), null);
});

Deno.test("stack keys: hostile bounds outside the alphabet are answered with null", async () => {
  await expectPrototypeUntouched(() => {
    // A prototype word of letters is a key like any other; one with an underscore is none.
    for (const word of PROTOTYPE_WORDS) {
      const above = keyBetween(word, null);
      if (STACK_KEY_PATTERN.test(word)) assert(above !== null && above > word, word);
      else assertEquals(above, null, word);
    }
    // A Cyrillic a, a script tag, a space or a control character are no digits: the answer is
    // null when the key would have to be read past one, and otherwise a key above the bound.
    for (const bound of ["\u0430", "<script>", "a b", "V\u0000"]) {
      const above = keyBetween(bound, null);
      assert(above === null || (STACK_KEY_PATTERN.test(above) && above > bound), bound);
    }
    assertEquals(keyBetween("\u0430", null), null);
    assertEquals(keyBetween("<script>", null), null);
  });
});

Deno.test("stack keys: a run is spread evenly and stays short, at the ends and in a gap", () => {
  const above = present(keysBetween("V1", null, 5_000));
  assertEquals(above.length, 5_000);
  assert(risesStrictly(above) && present(above[0]) > "V1");
  const below = present(keysBetween(null, "V1", 5_000));
  assert(risesStrictly(below) && present(below.at(-1)) < "V1");
  assert(below.every((key) => key.length <= 4), "5,000 keys under the bottom in four characters");
  assert(above.every((key) => key.length <= 4), "5,000 keys above the top in four characters");
  const gap = present(keysBetween("a", "b", 1_000));
  assert(risesStrictly(gap) && gap.every((key) => "a" < key && key < "b"));
  assertEquals(keysBetween(null, null, 0), []);
  assertEquals(keysBetween(null, null, -1), null);
  assertEquals(keysBetween(null, null, Number.NaN), null);
  assertEquals(keysBetween("a", "a0", 2), null);
});

/**
 * A band of `count` items keyed evenly, from the bottom.
 */
function band(count: number): KeyedItem[] {
  const keys = present(keysBetween(null, null, count));
  return keys.map((z, at) => ({ id: `b${at}`, item: "block", z }));
}

Deno.test("stack keys: 10,000 bring to front moves never pass 64 characters", () => {
  let items = band(3);
  const longest = { key: 0, rekeyed: 0 };
  for (let move = 0; move < 10_000; move++) {
    // The lowest item goes to the top, as Page Up on it would.
    const moving = present(items[0]);
    const rest = items.slice(1);
    const placed = placeRun(rest, rest.length, 1);
    const z = present(placed.placed[0], "a key for the moved item");
    const neighbors = new Map(placed.neighbors.map(({ entry, z: key }) => [entry.id, key]));
    longest.rekeyed = Math.max(longest.rekeyed, neighbors.size);
    items = [...rest.map((item) => ({ ...item, z: neighbors.get(item.id) ?? item.z })), {
      ...moving,
      z,
    }];
    longest.key = Math.max(longest.key, ...items.map((item) => item.z.length));
    assert(risesStrictly(items.map((item) => item.z)), `move ${move}`);
  }
  assert(longest.key <= MAX_STACK_KEY, `${longest.key} characters`);
  assert(longest.rekeyed <= 2, "only the items in the way were given new keys");
});

Deno.test("stack keys: a run that does not fit takes in its neighbors, never the whole band", () => {
  const keyed = band(1_000);
  const shared = present(keyed[500]).z;
  const items = keyed.map((item, at) => at === 501 ? { ...item, z: shared } : item);
  // Two neighbors share a key: nothing fits between them, so those two get new keys.
  const placed = placeRun(items, 501, 3);
  assertEquals(placed.placed.length, 3);
  assert(placed.neighbors.length > 0 && placed.neighbors.length < 10, `${placed.neighbors.length}`);
  const rekeyed = new Map(placed.neighbors.map(({ entry, z }) => [entry.id, z]));
  const result = [
    ...items.slice(0, 501).map((item) => rekeyed.get(item.id) ?? item.z),
    ...placed.placed,
    ...items.slice(501).map((item) => rekeyed.get(item.id) ?? item.z),
  ];
  assert(risesStrictly(result), "the band still rises after the run is placed");
});

Deno.test("stack keys: items with no key are given keys when a run must go under them", () => {
  const items: KeyedItem[] = [
    { id: "a", item: "block", z: "" },
    { id: "b", item: "connector", z: "" },
    { id: "c", item: "block", z: "V" },
  ];
  const placed = placeRun(items, 0, 1);
  const rekeyed = new Map(placed.neighbors.map(({ entry, z }) => [entry.id, z]));
  const result = [
    present(placed.placed[0]),
    ...items.map((item) => rekeyed.get(item.id) ?? item.z),
  ];
  assert(risesStrictly(result), result.join(" "));
  assertEquals(placeRun([], 0, 2).placed.length, 2, "an empty band takes a run");
});
