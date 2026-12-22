/**
 * @module
 * Tests of a style preset's shape as it travels (#223, ADR-0233): ids as a block's, names as a
 * brand color's, a kind that is a block kind's name and never a prototype member, a style that is
 * a block's style with no field of its own, at most 50 in a vault, names compared in any case and
 * look-alike letter, and the order every replica lists them in.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  byPresetName,
  MAX_STYLE_PRESETS,
  STYLE_PRESET,
  STYLE_PRESET_ID,
  STYLE_PRESET_KIND,
  STYLE_PRESET_NAME,
  STYLE_PRESETS,
  stylePresetNamed,
} from "../module.ts";

/**
 * A preset of a sticky's style.
 */
const NOTE = Object.freeze({ id: "note", name: "Note", kind: "sticky", style: { fill: "red" } });

Deno.test("style preset: names as a brand color's, kinds as a block kind's", () => {
  for (const name of ["Note", "x", "x".repeat(64), "Callout red", "Ölçü"]) {
    assert(check(STYLE_PRESET_NAME, name).ok, name);
  }
  for (const name of ["", "x".repeat(65), " Note", "Note ", "No\nte", "No​te", "‮etoN", "\ud800"]) {
    assert(!check(STYLE_PRESET_NAME, name).ok, JSON.stringify(name));
  }
  for (const kind of ["sticky", "shape", "boardLink", "text"]) {
    assert(check(STYLE_PRESET_KIND, kind).ok, kind);
  }
  for (const kind of ["", "1sticky", "a b", "a-b", "x".repeat(33), "constructor", "__proto__"]) {
    assert(!check(STYLE_PRESET_KIND, kind).ok, kind);
  }
});

Deno.test("style preset: prototype words are ordinary ids and names", () => {
  for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]{1,64}$/.test(one))) {
    assert(check(STYLE_PRESET, { ...NOTE, id: word, name: word }).ok, word);
  }
  assert(check(STYLE_PRESET_ID, "__proto__").ok);
  assert(!check(STYLE_PRESET_ID, "a.b").ok);
});

Deno.test("style preset: the style is a block's, with no field of its own", () => {
  assert(check(STYLE_PRESET, { ...NOTE, style: {} }).ok);
  for (
    const style of [{ fill: 7 }, { glow: 1 }, { fontSize: -1 }, { shape: "blob" }, "red", null]
  ) {
    assert(!check(STYLE_PRESET, { ...NOTE, style }).ok, JSON.stringify(style));
  }
  // An extra field is refused, as every message's is.
  assert(!check(STYLE_PRESET, { ...NOTE, z: "V1" }).ok);
});

Deno.test("style preset: a vault keeps at most 50", () => {
  const presets = Array.from(
    { length: MAX_STYLE_PRESETS + 1 },
    (_, index) => ({ ...NOTE, id: `p${index}`, name: `Preset ${index}` }),
  );
  assert(check(STYLE_PRESETS, presets.slice(0, MAX_STYLE_PRESETS)).ok);
  assert(!check(STYLE_PRESETS, presets).ok);
});

Deno.test("style preset: names that read the same are one name, listed alike everywhere", () => {
  const presets = [NOTE, { ...NOTE, id: "go", name: "go" }];
  assertEquals(stylePresetNamed(presets, "NOTE")?.id, "note");
  // A Cyrillic о reads as a Latin o.
  assertEquals(stylePresetNamed(presets, "Nоte")?.id, "note");
  assertEquals(stylePresetNamed(presets, "Note", "note"), undefined);
  // By name in any case, then as written, then by id.
  const listed = [
    { id: "b", name: "Note" },
    { id: "a", name: "note" },
    { id: "c", name: "Go" },
    { id: "d", name: "Note" },
  ].sort(byPresetName);
  assertEquals(listed.map((one) => one.id), ["c", "b", "d", "a"]);
});
