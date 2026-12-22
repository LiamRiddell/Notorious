/**
 * @module
 * Tests of a tag's shape as it travels (#231, ADR-0123): names of 1 to 60 plain characters, no
 * hidden characters or spaces at the ends; palette names as colors; at most eight tags on a block,
 * none twice; and names compared in any case, compatibility form and look-alike letter, so "Risk",
 * "RISK", "Ｒｉｓｋ" and "Rіsk" with a Cyrillic і are one name and "Rusk" is another.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  BLOCK_TAGS,
  byTagName,
  MAX_BLOCK_TAGS,
  MAX_TAG_NAME,
  TAG,
  TAG_NAME,
  tagNamed,
  tagNameKey,
} from "../module.ts";

Deno.test("tag: names of 1 to 60 plain characters", () => {
  // Plain names of any script, an emoji and the longest allowed are names.
  for (
    const name of [
      "Risk",
      "x",
      "x".repeat(MAX_TAG_NAME),
      "Big idea",
      "Ölçü",
      "\u{1f4a1} idea",
      "a b",
    ]
  ) {
    assert(check(TAG_NAME, name).ok, name);
  }
  for (
    const name of [
      "",
      " Risk",
      "Risk ",
      "x".repeat(MAX_TAG_NAME + 1),
      "Ri\u0000sk",
      "Ri​sk",
      "‮ksiR",
      "Risk\n",
      "\ud800",
      // Invisible characters (#831): the same name with one would read as "Risk" twice.
      "Ri\u00ADsk",
      "Ri\u2060sk",
      "Risk\u{E0041}",
      "Ri\u0085sk",
      "\u061CRisk",
      12,
      null,
    ]
  ) {
    assert(!check(TAG_NAME, name).ok, JSON.stringify(name));
  }
});

Deno.test("tag: a palette name as color and an id as id; eight tags on a block at most", () => {
  assert(check(TAG, { id: "t1", name: "Risk", color: "light_blue" }).ok);
  for (const color of ["#ff0000", "Red", "red ", "rgb(1,2,3)", "", "ʀed"]) {
    assert(!check(TAG, { id: "t1", name: "Risk", color }).ok, color);
  }
  assert(!check(TAG, { id: "t 1", name: "Risk", color: "red" }).ok);
  assert(!check(TAG, { id: "t1", name: "Risk", color: "red", extra: 1 }).ok);
  const eight = Array.from({ length: MAX_BLOCK_TAGS }, (_, index) => `t${index}`);
  assert(check(BLOCK_TAGS, eight).ok);
  assert(!check(BLOCK_TAGS, [...eight, "t9"]).ok, "nine");
  assert(!check(BLOCK_TAGS, ["t1", "t1"]).ok, "twice");
});

Deno.test("tag: names read the same in any case, form or look-alike letter", () => {
  const key = tagNameKey("Risk");
  for (const same of ["risk", "RISK", "Ｒｉｓｋ", "Rіsk", "Rіѕk"]) {
    assertEquals(tagNameKey(same), key, same);
  }
  assert(tagNameKey("Rusk") !== key);
  assertEquals(tagNameKey("Ιdea"), tagNameKey("Idea"), "a Greek capital iota");
  assertEquals(tagNameKey("Ｉｄｅａ"), "idea", "full-width letters");
});

Deno.test("tag: tagNamed finds a tag by any spelling, leaving one out; byTagName orders them", () => {
  const tags = [
    { id: "b", name: "risk", color: "red" },
    { id: "a", name: "Idea", color: "green" },
    { id: "c", name: "Blocker", color: "gray" },
  ];
  assertEquals(tagNamed(tags, "RISK")?.id, "b");
  assertEquals(tagNamed(tags, "Rіsk")?.id, "b", "a Cyrillic і");
  assertEquals(tagNamed(tags, "risk", "b"), undefined, "itself left out");
  assertEquals(tagNamed(tags, "Rusk"), undefined);
  for (const word of PROTOTYPE_WORDS) assertEquals(tagNamed(tags, word), undefined, word);
  assertEquals(tags.toSorted(byTagName).map((tag) => tag.id), ["c", "a", "b"]);
  // Two tags of one name (two replicas at once) keep one order everywhere, by id.
  const twins = [{ id: "z", name: "Risk", color: "red" }, { id: "y", name: "risk", color: "red" }];
  assertEquals(twins.toSorted(byTagName).map((tag) => tag.id), ["y", "z"]);
});
