/**
 * @module
 * A drawing a plugin package hands the canvas (ADR-0364 addendum): it joins the same table the
 * shared drawings are in, once, so `drawingOf` finds it as it finds every kind's, and the same
 * drawing handed in again changes nothing. Hostile: a kind no build lists, a prototype name, a
 * look-alike spelling, a second drawing of a kind already drawn and a shared kind's replacement are
 * refused by name, and the table keeps what it had.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BLOCK_DEFINITIONS, BLOCK_KINDS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { type BlockDrawing, FALLBACK_DRAWING } from "../src/blocks/drawing.ts";
import { BLOCK_DRAWINGS, drawingOf, joinBlockDrawings } from "../src/blocks/registry.ts";

/**
 * A kind the shared drawings leave to a plugin package: the stamp, which the stand-in below joins.
 */
const HANDED_IN =
  BLOCK_KINDS.find((kind) => kind === "stamp" && !Object.hasOwn(BLOCK_DRAWINGS, kind)) ??
    "stamp";

// The kind's definition is its plugin's model part (ADR-0368): a stand-in joins it first, as the
// app's composition joins the plugin's, since a drawing joins only for a kind the model knows.
assertEquals(
  joinModelParts([{
    plugin: "stamps",
    release: "0.15.0",
    version: 1,
    blockKinds: ["stamp"],
    commands: { names: [], prefixes: [] },
    kinds: [
      defineBlock({ ...BLOCK_DEFINITIONS.note, kind: "stamp", noun: BLOCK_DEFINITIONS.note.noun }),
    ],
    migrations: [],
  }]),
  [],
);

/**
 * A drawing of `kind`, which may be no kind's name: the fallback's look, filed under it.
 */
function drawingFor(kind: unknown): BlockDrawing {
  const made: BlockDrawing = { ...FALLBACK_DRAWING };
  Reflect.set(made, "kind", kind);
  return Object.freeze(made);
}

Deno.test("a plugin's drawing joins the canvas's table, once", () => {
  const drawing = drawingFor(HANDED_IN);
  assertEquals(drawingOf(HANDED_IN), FALLBACK_DRAWING, "the fallback until it joins");
  assertEquals(joinBlockDrawings([drawing]), []);
  assertStrictEquals(drawingOf(HANDED_IN), drawing);
  assertEquals(joinBlockDrawings([drawing]), [], "the same drawing again changes nothing");
  // A second drawing of the kind, or a shared kind's replacement, is refused by name.
  assertEquals(joinBlockDrawings([drawingFor(HANDED_IN)]), [HANDED_IN]);
  assertEquals(joinBlockDrawings([drawingFor("note")]), ["note"]);
  assertStrictEquals(drawingOf(HANDED_IN), drawing);
  assertStrictEquals(drawingOf("note"), BLOCK_DRAWINGS.note);
});

Deno.test("hostile: a drawing of no kind is refused, and the table keeps what it had", () => {
  const names: unknown[] = [...PROTOTYPE_WORDS, "hologram", "nоte", "Note", "", 7, null];
  const refused = joinBlockDrawings(names.map(drawingFor));
  assertEquals(refused, names.map((name) => String(name)));
  for (const name of names) assertStrictEquals(drawingOf(name), FALLBACK_DRAWING, String(name));
});
