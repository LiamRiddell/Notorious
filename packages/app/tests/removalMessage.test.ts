/**
 * @module
 * Tests for what an edit says when its block is removed (../src/editing/removalMessage.ts):
 * the remover named, the person's own removal, an unknown remover, and names built to disguise
 * themselves or overflow the message.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { MAX_REMOVER_NAME, removalMessage, shownName } from "../src/editing/removalMessage.ts";

Deno.test("removal message: names the remover, says You for the person, Someone otherwise", () => {
  assertEquals(
    removalMessage("sticky", { block: "s1", name: "Sam", yours: false }),
    "Sam removed this sticky",
  );
  assertEquals(
    removalMessage("note", { block: "n1", name: "Research agent", yours: false }),
    "Research agent removed this note",
  );
  assertEquals(
    removalMessage("frame", { block: "f1", name: "Sam", yours: true }),
    "You removed this frame",
  );
  assertEquals(
    removalMessage("sticky", { block: "s1", name: null, yours: false }),
    "Someone removed this sticky",
  );
  assertEquals(removalMessage("sticky", undefined), "Someone removed this sticky");
});

Deno.test("removal message: a name is shown as plain text, one line, at most 80 code units", () => {
  assertEquals(shownName("  Sam  "), "Sam");
  assertEquals(shownName("Fen\nnic\t2"), "Fen nic 2");
  assertEquals(shownName("‮evil.txt"), "evil.txt", "a right-to-left override is taken out");
  assertEquals(shownName("a⁦b⁩c"), "a b c", "isolates are taken out");
  assertEquals(shownName("\u0000nul"), "nul");
  assertEquals(shownName("x\uD800y"), "x y", "half of a character is taken out");
  assertEquals(shownName("<script>alert(1)</script>"), "<script>alert(1)</script>");
  assertEquals(shownName("аdmin"), "аdmin", "a look-alike stays as it is, as text");
  assertEquals(shownName("x".repeat(MAX_REMOVER_NAME)), "x".repeat(MAX_REMOVER_NAME));
  assertEquals(shownName("x".repeat(MAX_REMOVER_NAME + 1))?.length, MAX_REMOVER_NAME);
  // A character made of two units is never cut in half at the limit.
  const emoji = "x".repeat(MAX_REMOVER_NAME - 1) + "\u{1F600}";
  assertEquals(shownName(emoji), "x".repeat(MAX_REMOVER_NAME - 1));
});

Deno.test("removal message: a name that is nothing, or no string, is Someone", () => {
  for (const value of [...VALUE_EDGES.filter((entry) => typeof entry !== "string"), "", " "]) {
    assertEquals(shownName(value), null, String(typeof value));
    // A remover as a broken patch would carry it, given as plain JavaScript would give it.
    const remover = { block: "s1", name: value, yours: false };
    assertEquals(
      Reflect.apply(removalMessage, undefined, ["sticky", remover]),
      "Someone removed this sticky",
    );
  }
  for (const text of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    const shown = shownName(text);
    assert(shown === null || shown.length <= MAX_REMOVER_NAME, JSON.stringify(text.slice(0, 20)));
    const codes = [...(shown ?? "")].map((character) => character.codePointAt(0) ?? 0);
    assert(codes.every((code) => code >= 0x20 && (code < 0x202a || code > 0x202e)));
  }
});
