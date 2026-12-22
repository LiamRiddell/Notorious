/**
 * @module
 * A pasted address (#181, ADR-0120): one web address and nothing else, as text or a dropped
 * address, makes a link card centered on the point, holding the address in its normal form, in the
 * frame there; pasted as it is, laid out as lines, or anything more, it stays a note or stickies.
 * Hostile: `javascript:`, `file:`, a look-alike host, a hidden character, 10 KB, two addresses,
 * prototype names.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  clipboardOperations,
  type ClipboardPasteInput,
  type ClipboardPlace,
  pastedAddress,
} from "@notorious/commands";

/**
 * A place with one frame under (0, 0) and ids counted up.
 */
function place(): ClipboardPlace {
  let next = 0;
  return {
    frameAt: (x, y) => Math.abs(x) < 1000 && Math.abs(y) < 1000 ? "f1" : null,
    newId: () => `b${++next}`,
  };
}

/**
 * The blocks a paste adds, as kind, place, title and address.
 */
function added(input: Omit<ClipboardPasteInput, "at">) {
  return clipboardOperations({ ...input, at: { x: 0, y: 0 } }, place()).operations.flatMap(
    (operation) =>
      operation.action === "add"
        ? [[
          operation.block.kind,
          operation.block.x,
          operation.block.y,
          operation.block.parent ?? null,
          operation.block.title ?? "",
          operation.block.href ?? null,
        ]]
        : [],
  );
}

Deno.test("pasted link: a lone web address is a link card centered on the point", () => {
  assertEquals(added({ text: "  https://Example.com/plan?q=1#top \n" }), [
    ["linkCard", -161, -129, "f1", "", "https://example.com/plan?q=1#top"],
  ]);
  assertEquals(added({ url: "http://example.com" }), [
    ["linkCard", -161, -129, "f1", "", "http://example.com/"],
  ]);
  // Away from the frame it lands on the board.
  const far = clipboardOperations({ text: "https://example.com", at: { x: 5000, y: 0 } }, place());
  const add = far.operations[0];
  assertEquals(add?.action === "add" ? add.block.parent ?? null : "none", null);
  assertEquals(far.created, ["b1"]);
});

Deno.test("pasted link: as it is, as lines, or with more text, it stays text", () => {
  assertEquals(added({ text: "https://example.com", asIs: true }), [
    ["note", -160, -90, "f1", "", null],
  ]);
  assertEquals(added({ text: "https://example.com", as: "lines" }).map((row) => row[0]), [
    "sticky",
  ]);
  // One plain paragraph is a text block (ADR-0417 C4); never a link card.
  assertEquals(added({ text: "see https://example.com" }).map((row) => row[0]), ["textBlock"]);
  assertEquals(added({ text: "https://a.example https://b.example" }).map((row) => row[0]), [
    "textBlock",
  ]);
  assertEquals(added({ html: '<a href="https://example.com">x</a>' }).map((row) => row[0]), [
    "note",
  ]);
});

Deno.test("hostile: what no block may link to is never a link card", () => {
  const strangers = [
    "javascript:alert(1)",
    "file:///C:/Windows/win.ini",
    "mailto:sam@example.com",
    "ftp://example.com",
    `https://example.com/${"a".repeat(10_000)}`,
    "https://",
    ...PROTOTYPE_WORDS,
  ];
  for (const text of strangers) {
    assertEquals(pastedAddress({ text, at: { x: 0, y: 0 } }), null, text.slice(0, 40));
    // Plain text: a text block when one short paragraph, a note otherwise, never a link card.
    for (const row of added({ text })) assert(row[0] !== "linkCard", text.slice(0, 40));
  }
  // A host with a character that draws nothing is the host the browser would visit, and a
  // look-alike host is kept in ASCII, so the card shows where it really goes.
  const hidden = `https://exa${String.fromCodePoint(0x200b)}mple.com`;
  assertEquals(pastedAddress({ text: hidden, at: { x: 0, y: 0 } }), "https://example.com/");
  assertEquals(
    pastedAddress({ text: "https://аpple.com/x", at: { x: 0, y: 0 } }),
    "https://xn--pple-43d.com/x",
  );
});
