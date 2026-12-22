import { assertEquals } from "@std/assert";
import { OTHER_PRODUCTS, otherProductsIn, wordsOfSchema } from "../otherProducts.ts";
import { assertFasterThan } from "#test-kit";

Deno.test("other products: finds a name in plain text, with a possessive and in any case", () => {
  assertEquals(otherProductsIn("as in Miro"), ["Miro"]);
  assertEquals(otherProductsIn("Miro's nine basic shapes"), ["Miro"]);
  assertEquals(otherProductsIn("MIRO, then figma."), ["Miro", "Figma"]);
  assertEquals(otherProductsIn("open in draw.io or Google Docs"), ["draw.io", "Google Docs"]);
});

Deno.test("other products: leaves ordinary words and look-alike names alone", () => {
  assertEquals(otherProductsIn("Miroslav and Mirror and miroir"), []);
  assertEquals(otherProductsIn("a notion of order, a mural on a wall, lucid and whimsical"), []);
  assertEquals(otherProductsIn("the obsidian glass; a keynote speech"), []);
  assertEquals(otherProductsIn("Figmas Figma2 Figma_x"), []);
  assertEquals(otherProductsIn("drawXio drawing io"), []);
  assertEquals(otherProductsIn(""), []);
});

Deno.test("other products: a word that is also a product counts when capitalized", () => {
  assertEquals(otherProductsIn("Export to Notion."), ["Notion"]);
  assertEquals(otherProductsIn("Notion: a page"), ["Notion"]);
  assertEquals(otherProductsIn("Obsidian opens it"), ["Obsidian"]);
});

Deno.test("other products: hostile text cannot hide a name", () => {
  // Zero width characters, a soft hyphen and full width letters.
  assertEquals(otherProductsIn("Mi\u200Bro"), ["Miro"]);
  assertEquals(otherProductsIn("Fi\u00ADgma"), ["Figma"]);
  assertEquals(otherProductsIn("\uFF2D\uFF49\uFF52\uFF4F"), ["Miro"]);
  // A name inside script-shaped text and a long run of text is still found, and fast.
  assertEquals(otherProductsIn("<script>alert('Miro')</script>"), ["Miro"]);
  const started = performance.now();
  assertEquals(otherProductsIn(`${"a".repeat(200_000)} Miro`), ["Miro"]);
  assertEquals(otherProductsIn("a".repeat(200_000)), []);
  assertFasterThan(performance.now() - started, 2_000, "the time limit");
  // Prototype words are only words.
  assertEquals(otherProductsIn("__proto__ constructor toString"), []);
});

Deno.test("other products: every listed name is found as itself and is not written twice", () => {
  const names = OTHER_PRODUCTS.map((product) => product.name);
  assertEquals(new Set(names.map((name) => name.toLowerCase())).size, names.length);
  for (const name of names) assertEquals(otherProductsIn(`See ${name} here`), [name], name);
});

Deno.test("other products: reads every description and title in a schema, however deep", () => {
  const schema = {
    type: "object",
    description: "top",
    properties: {
      description: { type: "string", description: "a field called description" },
      items: { type: "array", items: { type: "string", title: "item title" } },
      either: { anyOf: [{ description: "first" }, { description: "second" }] },
    },
    default: "not read",
  };
  assertEquals(wordsOfSchema(schema), [
    "top",
    "a field called description",
    "item title",
    "first",
    "second",
  ]);
  for (const value of [null, undefined, 3, "text", true, []]) {
    assertEquals(wordsOfSchema(value), []);
  }
});
