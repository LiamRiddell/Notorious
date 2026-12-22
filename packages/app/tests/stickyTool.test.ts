/**
 * @module
 * Tests of the sticky tool's choices (#150, #1800): a color, a shape and a size, written as a
 * swatch's id, a shape's or a size's, read back from each and from nothing; the flyout's sixteen
 * swatches in the board color tokens keeping the shape and size, its two shapes and its three
 * sizes; the style, size and see-through preview a click places; the
 * slot's color shown in a chip beside its glyph, its rule holding nothing from outside; and every choice an id
 * `app.tool.set` takes. The sticky's view is the stickies plugin's, composed here as the app
 * composes it (`#sticky-page`, #1544), and its choices are read through its add tool.
 */
import { stickyChoiceOf as choiceOf } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { TOOL_INPUT } from "@notorious/commands";
import { addPlacement, placeRequest } from "../src/editing/entryRequests.ts";
import { slotTints } from "../src/toolRail.tsx";
import { kindSlot } from "../src/toolSlots.ts";
import { viewOf } from "../src/blocks/registry.ts";

/**
 * The sticky's add tool, as the stickies plugin hands it to the page (#1544), and its choices
 * read through it, as the rail and the board read them.
 */
const STICKY_VIEW = viewOf("sticky");
const TOOL = STICKY_VIEW?.tool ?? null;
const STICKY_CHOICES = TOOL?.variants ?? [];
// The choice in full, its shape too (#1800); a paste and Bulk mode read its color and size.
const stickyChoiceOf = (variant: string | undefined) => choiceOf(variant);
const DEFAULT_STICKY_CHOICE = stickyChoiceOf(undefined);
const stickyFlyout = (variant: string | undefined, theme: "light" | "dark") =>
  TOOL?.flyout?.(variant, theme) ?? [];
const stickyFlyoutValue = (variant: string | undefined) => TOOL?.flyoutValue?.(variant);
const stickyStyleFor = (variant: string | undefined) => TOOL?.addStyle?.(variant);
const stickySizeFor = (variant: string | undefined) => TOOL?.addSize?.(variant);

Deno.test("sticky tool: a pair read from a swatch's id or a size's, the default from nothing", () => {
  assertEquals(stickyChoiceOf("pink-l"), { color: "pink", shape: "square", size: "L" });
  assertEquals(stickyChoiceOf("size-m-light_blue"), {
    color: "light_blue",
    shape: "square",
    size: "M",
  });
  // A rectangle, written each of the three ways.
  assertEquals(stickyChoiceOf("pink-l-rectangle"), {
    color: "pink",
    shape: "rectangle",
    size: "L",
  });
  assertEquals(stickyChoiceOf("size-m-light_blue-rectangle"), {
    color: "light_blue",
    shape: "rectangle",
    size: "M",
  });
  assertEquals(stickyChoiceOf("shape-rectangle-s-pink"), {
    color: "pink",
    shape: "rectangle",
    size: "S",
  });
  assertEquals(stickyChoiceOf("shape-square-l-pink"), {
    color: "pink",
    shape: "square",
    size: "L",
  });
  // Nothing, and anything that names no choice, is the default.
  assertEquals(stickyChoiceOf(undefined), DEFAULT_STICKY_CHOICE);
  assertEquals(DEFAULT_STICKY_CHOICE, { color: "light_yellow", shape: "square", size: "S" });
  for (
    const odd of [
      "",
      "pink",
      "pink-x",
      "white-s",
      "PINK-L",
      "size-l-",
      "size--pink",
      "pink-l ",
      "pink-l-circle",
      "pink-l-square",
      "shape-circle-l-pink",
      "shape-rectangle-x-pink",
      "shape-rectangle-l-",
      "shape-rectangle-l-pink-rectangle",
      "size-l-pink-oval",
      "pink-l-rectangle".padEnd(80, "e"),
      "x".repeat(10_000),
      ...PROTOTYPE_WORDS,
      ...PROTOTYPE_WORDS.map((word) => `${word}-s`),
      ...PROTOTYPE_WORDS.map((word) => `shape-${word}-s-pink`),
      ...PROTOTYPE_WORDS.map((word) => `pink-s-${word}`),
    ]
  ) {
    assertEquals(stickyChoiceOf(odd), DEFAULT_STICKY_CHOICE, odd.slice(0, 20));
  }
});

Deno.test("sticky tool: every choice is an id the tool command takes, each one three ways", () => {
  assertEquals(STICKY_CHOICES.length, 16 * 2 * 3 * 3);
  assertEquals(new Set(STICKY_CHOICES.map((choice) => choice.id)).size, STICKY_CHOICES.length);
  for (const choice of STICKY_CHOICES) {
    assertEquals(
      TOOL_INPUT.read({ tool: "sticky", variant: choice.id }, "input").variant,
      choice.id,
    );
    assertEquals(choice.flyout, false, "the sticky draws its own flyout");
  }
  const pink = STICKY_CHOICES.find((choice) => choice.id === "pink-l");
  assertEquals(pink?.label, "Pink, Large");
  const wide = STICKY_CHOICES.find((choice) => choice.id === "shape-rectangle-l-pink");
  assertEquals(wide?.label, "Pink, Large, Rectangle");
  // Each choice's three ids name the same choice.
  for (const choice of STICKY_CHOICES) {
    assertEquals(
      STICKY_CHOICES.filter((other) =>
        JSON.stringify(stickyChoiceOf(other.id)) === JSON.stringify(stickyChoiceOf(choice.id))
      ).length,
      3,
      choice.id,
    );
  }
});

Deno.test("sticky tool: the flyout is the reference whiteboard's sixteen papers, two to a row, each keeping the shape and size (ADR-0461)", () => {
  const sections = stickyFlyout("pink-m-rectangle", "dark");
  assertEquals(sections.length, 1, "the swatches alone: no Shape or Size rows");
  const [colors] = sections;
  assertEquals(colors?.kind, "swatches");
  assertEquals(colors?.cols, 2);
  const swatches = Array.isArray(colors?.items) ? colors.items : [];
  assertEquals(swatches.length, 16);
  const first = swatches[0];
  assert(typeof first === "object");
  // The reference whiteboard's order starts with light yellow, and a swatch keeps the shape and
  // size.
  assertEquals(first.id, "light_yellow-m-rectangle");
  assertEquals(first.color, "board-sticky-light-yellow");
  assertEquals(
    swatches.map((swatch) => typeof swatch === "object" ? swatch.color : swatch).slice(-2),
    ["board-sticky-gray", "board-sticky-black"],
  );
  // A paper token the theme draws (ADR-0442), never a color written out (#1800).
  for (const swatch of swatches) {
    assert(
      typeof swatch === "object" && swatch.color?.startsWith("board-sticky-"),
      swatch.toString(),
    );
  }
  // The same flyout in both themes, since the tokens follow the theme.
  assertEquals(stickyFlyout("pink-m", "light"), stickyFlyout("pink-m", "dark"));
  // Every id in the flyout is read once, and each is a choice the tool command takes.
  const ids = swatches.map((item) => typeof item === "object" ? item.id : item);
  assertEquals(new Set(ids).size, ids.length);
  assertEquals(stickyFlyoutValue("size-l-pink"), "pink-l", "the swatch of the color now");
  assertEquals(stickyFlyoutValue(undefined), "light_yellow-s");
});

Deno.test("sticky tool: a fresh device's tool starts light yellow, small and square (ADR-0461)", () => {
  // With nothing chosen, as on a new install or profile, the choice is the default, light yellow,
  // and the current swatch of the flyout is light yellow's.
  assertEquals(stickyChoiceOf(undefined), { color: "light_yellow", shape: "square", size: "S" });
  assertEquals(
    stickyStyleFor(undefined),
    undefined,
    "a click places the sticky's own light yellow",
  );
  assertEquals(stickyFlyoutValue(undefined), "light_yellow-s");
  // Anything that is no choice reads as the default, never as a color.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(stickyChoiceOf(word).color, "light_yellow", word);
  }
});

Deno.test("sticky tool: a click places the color and size chosen, and the pointer shows it", () => {
  assertEquals(stickyStyleFor("pink-l"), { fill: "pink" });
  assertEquals(stickyStyleFor("light_yellow-m"), undefined, "the sticky's own color");
  assertEquals(stickySizeFor("pink-l"), { w: 400, h: 400 });
  assertEquals(addPlacement("sticky", true, undefined, undefined, "pink-l"), {
    width: 400,
    height: 400,
    style: { fill: "pink" },
  });
  // S is the kind's own size, so a click says nothing of it.
  assertEquals(addPlacement("sticky", true, undefined, undefined, "pink-s"), {
    style: { fill: "pink" },
  });
  assertEquals(placeRequest("sticky", "pink-l"), { w: 400, h: 400, centered: true, fill: "pink" });
  assertEquals(placeRequest("sticky", undefined), {
    w: 200,
    h: 200,
    centered: true,
    fill: "light_yellow",
  });
  assertEquals(placeRequest("note", undefined), null, "a note shows nothing");
});

Deno.test("sticky tool: a click places a rectangle at its size, and a drag keeps its proportions", () => {
  assertEquals(stickyStyleFor("pink-m-rectangle"), { fill: "pink", stickyShape: "rectangle" });
  assertEquals(stickyStyleFor("light_yellow-s-rectangle"), { stickyShape: "rectangle" });
  assertEquals(stickySizeFor("pink-m-rectangle"), { w: 450, h: 300 });
  assertEquals(stickySizeFor("shape-rectangle-s-pink"), { w: 300, h: 200 });
  assertEquals(addPlacement("sticky", true, undefined, undefined, "pink-m-rectangle"), {
    width: 450,
    height: 300,
    style: { fill: "pink", stickyShape: "rectangle" },
  });
  // The pointer shows the rectangle, which a drag's box keeps the proportions of (1.5 to 1).
  assertEquals(placeRequest("sticky", "shape-rectangle-s-light_yellow"), {
    w: 300,
    h: 200,
    centered: true,
    fill: "light_yellow",
  });
  // A drag adds the rectangle at the box drawn, in the color and shape chosen.
  assertEquals(addPlacement("sticky", true, 600, 400, "pink-l-rectangle"), {
    origin: { x: 0, y: 0 },
    width: 600,
    height: 400,
    style: { fill: "pink", stickyShape: "rectangle" },
  });
  // A hostile choice is the default square, never a style from outside.
  assertEquals(stickyStyleFor("pink-l-rectangle; fill: red"), undefined);
  assertEquals(stickySizeFor("__proto__-l-rectangle"), { w: 200, h: 200 });
});

Deno.test("sticky tool: the rail button is named Sticky note and carries no color chip (ADR-0461)", () => {
  const slot = kindSlot(
    present(STICKY_VIEW, "the sticky's view"),
    TOOL ?? { key: "", railPlace: 0, icon: "", label: "" },
  );
  // Whatever the flyout's choice, the button keeps its own name and glyph, as the reference
  // whiteboard's does.
  for (const chosen of [undefined, "pink-l", "green-s-rectangle", "size-m-red", "brand_1a2b3c-s"]) {
    const face = slot.face("select", chosen);
    assertEquals(
      [face.label, face.icon, face.key],
      ["Sticky note", "sticky-note", "N"],
      `${chosen}`,
    );
    assertEquals(face.tint, undefined, `${chosen}: no chip`);
  }
  // With no tint, no rule is drawn for the slot at all.
  assertEquals(slotTints([slot], "select", { sticky: "pink-l" }), "");
  assertEquals(slot.flyout?.("pink-l", "light").value, "pink-l");
});

Deno.test("sticky tool: a slot id or tint that is not a plain name draws no rule", () => {
  const slot = kindSlot(
    present(STICKY_VIEW, "the sticky's view"),
    TOOL ?? { key: "", railPlace: 0, icon: "", label: "" },
  );
  const ids = ['sticky"] { x', "", "1sticky", ...PROTOTYPE_WORDS.map((word) => `${word}-x`)];
  for (const id of ids) assertEquals(slotTints([{ ...slot, id }], "select", {}), "");
  const loose = { ...slot, face: () => ({ icon: "x", label: "x", tint: "red; } * { color" }) };
  assertEquals(slotTints([loose], "select", {}), "");
  assertEquals(slotTints([], "select", {}), "");
});
