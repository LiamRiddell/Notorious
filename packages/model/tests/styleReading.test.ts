/**
 * @module
 * Tests of reading stored style values (#199): `readAllowed` answers a value it has read before
 * from memory, with the same answer it reads fresh, forgets past REMEMBERED_VALUES so a hostile
 * document cannot grow it, and never mistakes -0 for 0; `storedPatch` reads the fields named
 * exactly as `patchBack(readStyle(...))` does.
 */
import { STICKY } from "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { FRAME, NOTE, readStyle } from "../module.ts";
import {
  declarationOf,
  patchBack,
  readAllowed,
  REMEMBERED_VALUES,
  storedPatch,
  type StyledKind,
} from "../src/blocks/style.ts";
import { STYLE_FIELDS, type StyleField } from "@notorious/protocol";

/**
 * Raw values a stored style field might hold: good ones, near misses and hostile ones.
 */
const RAW_VALUES: readonly unknown[] = [
  "blue",
  "light_yellow",
  "#a1b2c3",
  "#A1B2C3",
  "#abc",
  "none",
  "auto",
  "dashed",
  "center",
  "rectangle",
  0,
  1,
  0.5,
  2,
  14,
  24,
  288,
  -1,
  ...NUMERIC_EDGES,
  ...TEXT_EDGES,
  ...PROTOTYPE_WORDS,
  null,
  undefined,
  true,
  { fill: "blue" },
  ["blue"],
];

const KINDS: readonly StyledKind[] = [NOTE, STICKY, FRAME];

/**
 * `raw` read as `field` of `kind` with nothing remembered: through a stored style, as `readStyle`
 * reads it.
 */
function freshRead(kind: StyledKind, field: StyleField, raw: unknown): unknown {
  const stored: Record<string, unknown> = {};
  Object.defineProperty(stored, field, { value: raw, enumerable: true });
  return readStyle(kind, stored)[field];
}

Deno.test("style reading: a remembered value reads as it does fresh, for every kind and field", () => {
  for (const kind of KINDS) {
    for (const field of STYLE_FIELDS) {
      const declaration = declarationOf(kind.style, field);
      if (declaration === undefined) continue;
      for (const raw of RAW_VALUES) {
        const first = readAllowed(field, raw, declaration);
        const again = readAllowed(field, raw, declaration);
        assertEquals(first, again, `${field} ${String(raw)}`);
        if (raw !== undefined) assertEquals(first, freshRead(kind, field, raw), `${field}`);
      }
    }
  }
});

Deno.test("style reading: -0 is read every time and keeps its sign as fresh reading does", () => {
  const declaration = declarationOf(NOTE.style, "fillOpacity");
  if (declaration === undefined) throw new Error("a note takes a fill opacity");
  readAllowed("fillOpacity", 0, declaration);
  const read = readAllowed("fillOpacity", -0, declaration);
  assertEquals(Object.is(read, freshRead(NOTE, "fillOpacity", -0)), true);
});

Deno.test("style reading: past the values remembered, answers stay right", () => {
  const declaration = declarationOf(NOTE.style, "fontSize");
  if (declaration === undefined) throw new Error("a note takes a font size");
  for (let size = 0; size < REMEMBERED_VALUES * 3; size++) {
    assertEquals(readAllowed("fontSize", size, declaration), freshRead(NOTE, "fontSize", size));
  }
  assertEquals(readAllowed("fontSize", 14, declaration), 14);
  assertEquals(readAllowed("fontSize", "14", declaration), undefined);
});

Deno.test("style reading: a stored patch reads as the patch back of the style read", () => {
  for (const kind of KINDS) {
    for (const raw of RAW_VALUES) {
      const stored: Record<string, unknown> = {};
      for (const field of STYLE_FIELDS) {
        Object.defineProperty(stored, field, { value: raw, enumerable: true });
      }
      const expected = patchBack(readStyle(kind, stored), STYLE_FIELDS);
      assertEquals(storedPatch(kind, STYLE_FIELDS, () => raw), expected, String(raw));
    }
  }
});

Deno.test("style reading: a stored patch names only the fields asked, null for unset ones", () => {
  const read: StyleField[] = [];
  const patch = storedPatch(STICKY, ["fill", "border"], (field) => {
    read.push(field);
    return field === "fill" ? "pink" : undefined;
  });
  assertEquals(patch, { fill: "pink", border: null });
  assertEquals(read, ["fill", "border"]);
  assertEquals(storedPatch(STICKY, [], () => "pink"), {});
  // A sticky's fill outside its palette reads as unset; a custom hex is its own (#1800).
  assertEquals(storedPatch(STICKY, ["fill"], () => "white"), { fill: null });
  assertEquals(storedPatch(STICKY, ["fill"], () => "#123456"), { fill: "#123456" });
});

Deno.test("style reading: prototype words read as refused values and touch nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      for (const field of STYLE_FIELDS) {
        const declaration = declarationOf(NOTE.style, field);
        if (declaration === undefined) continue;
        assertEquals(readAllowed(field, word, declaration), undefined);
        assertEquals(readAllowed(field, word, declaration), undefined);
      }
    }
  });
});
