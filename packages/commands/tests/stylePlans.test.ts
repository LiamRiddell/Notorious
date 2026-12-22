/**
 * @module
 * Copying and pasting a style (#127, ADR-0183): a copy is every field the block's kind declares,
 * its defaults included; a paste sets on each block only the fields its kind takes with values it
 * allows, naming the rest, so a sticky keeps its sixteen colors and an outline goes only to a
 * shape; one paste is one change over several kinds; a block not there refuses it whole; a stale
 * copy (an unknown typeface, a field from a newer build, prototype names) pastes without it; and
 * Ctrl+Alt+C and Ctrl+Alt+V are the only Ctrl+Alt chords a binding may take.
 */
import "#sticky-kind";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError, copiedStyle, parseChord, pastePatch, planStylePaste } from "../module.ts";
import { KeyBindingError } from "../module.ts";

Deno.test("style copy: every field the kind declares, its defaults filled in", () => {
  // A shape's copy, its outline among its fields, is the shapes plugin's (its rules test).
  const style = copiedStyle("note", { fill: "#1a2b3c", border: "red" });
  assertEquals([style["fill"], style["border"]], ["#1a2b3c", "red"]);
  assertEquals(style["borderStyle"], "solid", "a field the note leaves unset reads as its own");
  assertEquals(copiedStyle("wormhole", { fill: "red" }), {});
});

Deno.test("style paste: each kind takes what it can, and the rest is named", () => {
  const copied = copiedStyle("note", { fill: "#1a2b3c", border: "red", fontFamily: "serif" });
  const sticky = pastePatch("sticky", copied);
  // A sticky takes a custom fill (#1800) but no border, which is named.
  assertEquals(sticky.patch["fill"], "#1a2b3c");
  assertEquals(sticky.patch["border"], undefined);
  assertEquals(sticky.skipped.includes("border") && !sticky.skipped.includes("fill"), true);
  assertEquals(sticky.patch["fontFamily"], "serif");
  const frame = pastePatch("frame", copied);
  assertEquals(frame.patch["fill"], "#1a2b3c");
  // An outline goes only to a shape (the shapes plugin's rules test).
  assertEquals(pastePatch("note", { shape: "circle" }).skipped, ["shape"]);
});

Deno.test("hostile: a stale or odd copy pastes without what no kind takes", async () => {
  await expectPrototypeUntouched(() => {
    const odd: Record<string, unknown> = { fontFamily: "comic", fill: "pink", widthMode: "fixed" };
    for (const word of PROTOTYPE_WORDS) odd[word] = "red";
    const pasted = pastePatch("note", odd);
    assertEquals(pasted.patch, { fill: "pink" });
    assertEquals(pasted.skipped.includes("fontFamily"), true);
    assertEquals(pastePatch("wormhole", { fill: "pink" }), { patch: {}, skipped: ["fill"] });
    assertEquals(pastePatch("note", { fill: Number.NaN, fontSize: Infinity }).patch, {});
  });
});

Deno.test("style paste: one change over several kinds; a block not there refuses it whole", () => {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 });
  board.addBlock({ id: "s1", kind: "sticky", x: 400, y: 0, w: 220, h: 200 });
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 400, w: 720, h: 460 });
  const style = copiedStyle("note", { fill: "#1a2b3c", border: "red" });
  const plan = planStylePaste(board, ["n1", "s1", "f1"], style);
  assertEquals(plan.map((edit) => "id" in edit ? edit.id : ""), ["n1", "s1", "f1"]);
  const refused = assertThrows(
    () => planStylePaste(board, ["n1", "gone"], style),
    CommandError,
    "no block gone",
  );
  assertEquals(refused.reason, "missing");
});

Deno.test("key bindings: only the keys read by their place take Ctrl with Alt", () => {
  assertEquals(parseChord("Ctrl+Alt+C").key, "C");
  assertEquals(parseChord("Ctrl+Alt+V").alt, true);
  for (const chord of ["Ctrl+Alt+X", "Ctrl+Alt+Shift+C", "Ctrl+Alt+8", "Ctrl+Alt+Delete"]) {
    assertThrows(() => parseChord(chord), KeyBindingError, "AltGr");
  }
});
