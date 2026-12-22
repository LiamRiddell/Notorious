/**
 * @module
 * The chat's title row and the room under it (the owner's feedback of 5 December 2026): the row sits
 * `space-4` from the top and sides on the panel and the column and `space-6` from the corners in full
 * screen, the content starts `chat-header-height` below the top, and the first message therefore
 * always clears the layout buttons at every shape. Plain style objects, no page.
 */
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { SIZE, SPACING } from "@notorious/ui";
import {
  backplateStyle,
  contentInsetStart,
  hostStyle,
  ISLAND_BOTTOM,
  ISLAND_END,
  islandTop,
  pillsStyle,
} from "../src/chatHostStyle.ts";
import type { ChatShape } from "../src/chatShape.ts";

const SHAPES: readonly ChatShape[] = ["bar", "floating", "docked", "fullScreen", "closed"];

/**
 * Every spacing and size token by name, so a reference is looked up and never cast.
 */
const TOKENS: ReadonlyMap<string, number> = new Map([
  ...Object.entries(SPACING),
  ...Object.entries(SIZE),
]);

/**
 * The pixels a token reference such as `var(--space-3)` stands for.
 */
function pixelsOf(reference: unknown): number {
  assert(typeof reference === "string", "a style value is a string");
  const named = /^var\(--([a-z0-9-]+)\)$/.exec(reference);
  assert(named !== null, `a token reference: ${reference}`);
  const name = named[1] ?? "";
  const value = TOKENS.get(name);
  assert(value !== undefined, `a known token: ${name}`);
  return value;
}

/**
 * The tallest the pill group is: its button, its padding and its hairline, as the kit draws it.
 */
const PILL_GROUP_HEIGHT = SPACING["space-1"] * 8 + 2 * SPACING["space-0-5"] + 2;

Deno.test("the title row is inset by tokens from the top and both sides, and the same on each side", () => {
  for (const shape of SHAPES) {
    const style = pillsStyle(shape);
    assertEquals(style.insetBlockStart, style.insetInline, shape);
    assert(pixelsOf(style.insetBlockStart) >= SPACING["space-4"], shape);
  }
});

Deno.test("the row has more room than before on the panel and the column, and most in full screen", () => {
  assertEquals(pixelsOf(pillsStyle("floating").insetBlockStart), SPACING["space-4"]);
  assertEquals(pixelsOf(pillsStyle("docked").insetBlockStart), SPACING["space-4"]);
  assertEquals(pixelsOf(pillsStyle("fullScreen").insetBlockStart), SPACING["space-6"]);
  assertNotEquals(pillsStyle("floating").insetBlockStart, "var(--space-2)");
  assertNotEquals(pillsStyle("floating").insetBlockStart, "var(--space-3)");
});

Deno.test("the row mirrors: it is placed by logical insets, never by left or right", () => {
  for (const shape of SHAPES) {
    const style = pillsStyle(shape);
    assertEquals(style.left, undefined);
    assertEquals(style.right, undefined);
    assertEquals(style.insetInlineStart, undefined);
    assert(style.insetInline !== undefined);
  }
});

Deno.test("the first message clears the row's foot with at least space-3 of air at every shape", () => {
  const header = SIZE["chat-header-height"];
  const floating = pixelsOf(pillsStyle("floating").insetBlockStart) + PILL_GROUP_HEIGHT;
  assert(header - floating >= SPACING["space-3"], `floating air ${header - floating}`);
  assertEquals(contentInsetStart("docked"), "var(--chat-header-height)");
  const fullScreen = pixelsOf(pillsStyle("fullScreen").insetBlockStart) + PILL_GROUP_HEIGHT;
  const start = header + SPACING["space-2"];
  assert(start - fullScreen >= SPACING["space-3"], `full screen air ${start - fullScreen}`);
  assertEquals(contentInsetStart("fullScreen"), "calc(var(--chat-header-height) + var(--space-2))");
});

Deno.test("the row ignores the pointer except on its buttons and stays above the content", () => {
  const style = pillsStyle("docked");
  assertEquals(style.pointerEvents, "none");
  assertEquals(style.zIndex, "var(--z-float)");
  assertEquals(style.justifyContent, "space-between");
});

// The column stands the window's full height (ADR-0631), so its island keeps `chrome-inset` from the
// window's top, or clears the caption buttons the title bar floats over it, whichever is more.
const ISLAND_TOP = "max(var(--chrome-inset), var(--window-caption-clear, var(--chrome-inset)))";

Deno.test("the docked column is an island in the family of docked panels: inset, radius, material, edge, shadow", () => {
  const back = backplateStyle("docked");
  assertEquals(back.borderRadius, "var(--radius-island)");
  assertEquals(back.boxShadow, "var(--shadow-float)");
  assertEquals(back.background, "var(--material-float-fill)");
  // No blur: only the uniform window ground is under it. A hairline transparent border gives a
  // contrast theme an edge to paint, as the kit's floating surfaces have.
  assertEquals(back.backdropFilter, undefined);
  assertEquals(back.border, "var(--stroke-hairline) solid transparent");
  assertEquals(back.insetInlineEnd, ISLAND_END);
  assertEquals(back.insetInlineStart, 0);
  // Logical insets only, so the mirrored language swaps the sides with no extra code.
  assertEquals(back.left, undefined);
  assertEquals(back.right, undefined);
});

Deno.test("the island's top is chrome-inset from the window's top, clear of floated caption buttons; its foot is chrome-inset", () => {
  assertEquals(islandTop(), ISLAND_TOP);
  assertEquals(backplateStyle("docked").insetBlockStart, ISLAND_TOP);
  // The caption buttons' reach is a property the title bar sets; unset it falls back to the inset.
  assertStringIncludes(islandTop(), "var(--window-caption-clear, var(--chrome-inset))");
  // The chat is the one member of the family that keeps the full height, on purpose: no zoom stack
  // is in its column, so its foot is only `chrome-inset` above the window's.
  assertEquals(ISLAND_BOTTOM, "var(--chrome-inset)");
  assertEquals(backplateStyle("docked").insetBlockEnd, ISLAND_BOTTOM);
  assertEquals(ISLAND_END, "var(--chrome-inset)");
  // The other shapes' backplates do not take the island's top.
  for (const shape of ["bar", "floating", "fullScreen"] as const) {
    assertEquals(backplateStyle(shape).insetBlockStart === ISLAND_TOP, false, shape);
  }
});

Deno.test("the host pads the content into the island and keeps the reserved column as it was", () => {
  const rect = { x: 880, y: 0, w: 400, h: 800 };
  const host = hostStyle("docked", rect, true);
  assertEquals([host.left, host.top, host.width, host.height], [880, 0, 400, 800]);
  assertEquals(host.paddingBlockStart, ISLAND_TOP);
  assertEquals(host.paddingBlockEnd, ISLAND_BOTTOM);
  assertEquals(host.paddingInlineEnd, ISLAND_END);
  for (const shape of ["bar", "floating"] as const) {
    assertEquals(hostStyle(shape, rect, true).paddingBlockStart, undefined, shape);
  }
});

Deno.test("the title row moves into the island by margins and the other shapes' rows do not move", () => {
  assertEquals(pillsStyle("docked").marginBlockStart, ISLAND_TOP);
  assertEquals(pillsStyle("docked").marginInlineEnd, ISLAND_END);
  for (const shape of ["bar", "floating", "fullScreen"] as const) {
    assertEquals(pillsStyle(shape).marginBlockStart, undefined, shape);
  }
});
