/**
 * @module
 * How the canvas draws a link card (#181, ADR-0120): its title at the top, or else its site or its
 * email address drawn lighter, as plain text; "No address" for a card whose address was damaged;
 * its fill from its style; its original size its kind's; and a kind of its own in the table.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { LINK_CARD, NO_ADDRESS_TEXT, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { setCanvasWords } from "../src/canvasWords.ts";
import { HEADER_GRIP } from "../src/blocks/drawing.ts";
import { LINK_CARD_DRAWING } from "../src/blocks/linkCard.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A link card to example.com, with `fields` over it.
 */
function card(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "c1",
    kind: "linkCard",
    x: 0,
    y: 0,
    w: 320,
    h: 80,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    href: "https://example.com/plan",
    ...fields,
  };
}

/**
 * The title line the drawing writes for `block`, and how opaque it is.
 */
function titleOf(block: SceneBlock): [string, number] {
  const title = LINK_CARD_DRAWING.textLook(block, FALLBACK_THEME).title;
  return [title?.text ?? "", title?.alpha ?? 0];
}

Deno.test("link card drawing: its title, else its site or address drawn lighter", () => {
  assertEquals(drawingOf("linkCard"), LINK_CARD_DRAWING);
  const [titled, full] = titleOf(card({ title: "Ferry times" }));
  assertEquals(titled, "Ferry times");
  const [site, light] = titleOf(card());
  assertEquals(site, "example.com");
  assert(light < full, "an untitled card's site is drawn lighter");
  assertEquals(titleOf(card({ href: "mailto:sam@example.com" }))[0], "sam@example.com");
  const { href: _href, ...damaged } = card();
  assertEquals(titleOf(damaged)[0], NO_ADDRESS_TEXT);
  assertEquals(LINK_CARD_DRAWING.textLook(card(), FALLBACK_THEME).body, null);
  // The word for a card with no address is the catalog's, handed in by the page.
  try {
    setCanvasWords({ noAddress: () => "Sans adresse" });
    assertEquals(titleOf(damaged)[0], "Sans adresse");
    assertEquals(titleOf(card({ title: "Plan" }))[0], "Plan");
  } finally {
    setCanvasWords();
  }
});

Deno.test("hostile: a script-shaped or huge title is drawn as plain text on one line", () => {
  for (const title of ["<img src=x onerror=alert(1)>", "line\none", "a".repeat(10_000)]) {
    const [text] = titleOf(card({ title }));
    assert(!text.includes("\n"), "one line");
    assert(text.length <= 10_000, "never longer than given");
  }
  // A title of characters that draw nothing shows the site instead.
  const unseen = String.fromCodePoint(0x200b, 0x200e);
  assertEquals(titleOf(card({ title: unseen })), titleOf(card()));
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(titleOf(card({ title: word }))[0], word.trim() === "" ? "example.com" : word);
  }
});

Deno.test("link card drawing: its original size is its kind's, and it never edits on a click", () => {
  assertEquals(LINK_CARD_DRAWING.originalSize(card({ w: 900, h: 400 })), LINK_CARD.defaultSize);
  assertEquals(LINK_CARD_DRAWING.clickEdits, false);
  assertEquals(LINK_CARD_DRAWING.grip, HEADER_GRIP, "dragged by its shared header");
  const map = LINK_CARD_DRAWING.mapLook(card(), FALLBACK_THEME);
  assert(Number.isFinite(map.color));
});
