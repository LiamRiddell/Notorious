/**
 * @module
 * What the eraser removes (#559, ADR-0215): a drawing, and nothing else, whatever kind, a kind
 * this build does not know, or a name from outside.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  BLOCK_DEFINITIONS,
  BLOCK_KINDS,
  blockDefinition,
  defineBlock,
  erasable,
} from "../blocks.ts";

Deno.test("eraser: it removes drawings only, never another kind", () => {
  // The drawing's definition is the drawings plugin's (ADR-0390), joined only once composed, so
  // no shared kind is erased here; a definition drawn from points is.
  const removed = BLOCK_KINDS.filter((kind) => erasable(blockDefinition(kind)));
  assertEquals(removed, []);
  const drawn = defineBlock({
    ...BLOCK_DEFINITIONS.note,
    kind: "stroke",
    fields: { title: "none", body: false, collapsible: false, target: false, points: true },
  });
  assertEquals(erasable(drawn), true);
  assertEquals(erasable(BLOCK_DEFINITIONS.note), false);
});

Deno.test("hostile: no definition, or a name from outside, is never erased", () => {
  assertEquals(erasable(undefined), false);
  for (const word of [...PROTOTYPE_WORDS, "wormhole", "STROKE"]) {
    assertEquals(erasable(blockDefinition(word)), false, word);
  }
});
