/**
 * @module
 * Tests for the face a note's prose is drawn in (#2885, ../src/kitNoteFace.ts): the prose rows read
 * the card's token and fall back to the kit's sans, the Solve lines, the Total strip and inline
 * code are not named, and the rule is part of the amendments the page loads.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { KIT_AMENDMENTS_CSS, NOTE_FACE_CSS, NOTE_PROSE_FONT_TOKEN } from "../module.ts";

Deno.test("note face: the prose rows and headings take the card's token, else the kit's sans", () => {
  assertEquals(NOTE_PROSE_FONT_TOKEN, "--nui-note-prose-font");
  assertStringIncludes(NOTE_FACE_CSS, ".nui-note-text");
  assertStringIncludes(NOTE_FACE_CSS, ".nui-note-heading");
  assertStringIncludes(
    NOTE_FACE_CSS,
    `font-family: var(${NOTE_PROSE_FONT_TOKEN}, var(--font-sans))`,
  );
});

Deno.test("note face: Solve lines, results, the Total strip, the title and inline code are not named", () => {
  for (
    const kept of [
      "nui-note-line",
      "nui-note__result",
      "nui-note__total",
      "nui-note__title",
      "code",
    ]
  ) {
    assert(!NOTE_FACE_CSS.includes(kept), kept);
  }
});

Deno.test("note face: the rule is more specific than the kit's type classes and ships with the amendments", () => {
  assert(NOTE_FACE_CSS.startsWith(":root .nui-note "), "one step more specific (ADR-0410)");
  assertStringIncludes(KIT_AMENDMENTS_CSS, NOTE_FACE_CSS);
  // A card that names no face leaves the token unset, so the fallback is the kit's own face.
  assert(
    !KIT_AMENDMENTS_CSS.includes(`${NOTE_PROSE_FONT_TOKEN}:`),
    "the sheet never sets the token",
  );
});
