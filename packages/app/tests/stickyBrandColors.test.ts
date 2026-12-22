/**
 * @module
 * Tests of brand colors in the sticky tool (#1708, ADR-0182): the vault's brand colors are the
 * flyout's first swatches, named, three to a row; a choice in one is written `brand_` and its hex
 * digits, read back each way, taken by the tool though no fixed list holds it, kept by the rail
 * and on the device, and places a sticky in that color, its slot's chip in it too; and a color
 * that is not `#rrggbb`, or an id that only looks like a brand color, is refused.
 */
import "#sticky-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { TOOL_INPUT } from "@notorious/commands";
import type { Tool } from "@notorious/canvas";
import type { NuiFlyoutSection } from "@notorious/ui/kit";
import { pickTool } from "../src/boardPort.ts";
import type { DeviceStorage } from "../src/deviceStorage.ts";
import { RAIL_CHOICES_KEY, readRailChoices } from "../src/railChoices.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { slotTints } from "../src/toolRail.tsx";
import { RAIL_SLOTS, slotOf } from "../src/toolSlots.ts";
import { viewOf } from "../src/blocks/registry.ts";

/**
 * The sticky's add tool, as the stickies plugin hands it to the page.
 */
const TOOL = viewOf("sticky")?.tool ?? null;

/**
 * Two brand colors as the vault sends them, and one that is no color.
 */
const BRAND = Object.freeze([
  { name: "Acme blue", hex: "#1a2b3c" },
  { name: "Signal", hex: "#ff5a36" },
  { name: "Broken", hex: "red; x" },
]);

/**
 * The flyout for `variant` with `brand` first.
 */
function flyout(variant: string | undefined, brand = BRAND): NuiFlyoutSection[] {
  return TOOL?.flyout?.(variant, "light", brand) ?? [];
}

/**
 * A section's items as objects.
 */
function itemsOf(section: NuiFlyoutSection | undefined) {
  const items = section?.items;
  return Array.isArray(items)
    ? items.flatMap((item) => typeof item === "string" ? [] : [item])
    : [];
}

Deno.test("sticky brand colors: the vault's colors come first, named, two to a row", () => {
  const sections = flyout("pink-m-rectangle");
  // The brand colors, then the reference whiteboard's one section of sixteen papers with no heading
  // (ADR-0461).
  assertEquals(sections.map((section) => section.label), ["Brand colors", ""]);
  const [brand, colors] = sections;
  assertEquals([brand?.kind, brand?.cols, colors?.cols], ["swatches", 2, 2]);
  // Each keeps the shape and size; the color that is no color is left out.
  assertEquals(itemsOf(brand).map((item) => [item.id, item.color, item.label]), [
    ["brand_1a2b3c-m-rectangle", "#1a2b3c", "Acme blue"],
    ["brand_ff5a36-m-rectangle", "#ff5a36", "Signal"],
  ]);
  // With no brand colors there is no such section.
  assertEquals(flyout("pink-m", []).map((section) => section.label), [""]);
  assertEquals((TOOL?.flyout?.("pink-m", "dark") ?? []).map((section) => section.label), [""]);
});

Deno.test("sticky brand colors: a choice in one is read back each way and places that color", () => {
  const ids = ["brand_1a2b3c-l", "shape-square-l-brand_1a2b3c", "size-l-brand_1a2b3c"];
  for (const id of ids) {
    assert(TOOL?.accepts?.(id) === true, id);
    assertEquals(TOOL_INPUT.read({ tool: "sticky", variant: id }, "input").variant, id);
    assertEquals(TOOL?.addStyle?.(id), { fill: "#1a2b3c" }, id);
    assertEquals(TOOL?.addSize?.(id), { w: 400, h: 400 }, id);
  }
  assertEquals(TOOL?.addStyle?.("brand_1a2b3c-m-rectangle"), {
    fill: "#1a2b3c",
    stickyShape: "rectangle",
  });
  // The rail button carries no color chip, as the reference whiteboard's has none (ADR-0461).
  assertEquals(TOOL?.tint?.("brand_1a2b3c-l"), undefined);
  const slot = slotOf(RAIL_SLOTS, "sticky");
  assert(slot !== undefined);
  assertEquals(slotTints([slot], "select", { [slot.id]: "brand_1a2b3c-l" }), "");
  // A paste and Bulk mode take no name for a brand color, so the sticky's own.
  assertEquals(TOOL?.pasted?.("brand_1a2b3c-l"), { color: "light_yellow", size: "L" });
});

Deno.test("sticky brand colors: the rail keeps a brand choice, as it is, and on the device", () => {
  const store = useBoardStore.getState();
  store.reset();
  const picked: string[] = [];
  const controller = {
    setTool: (tool: Tool, variant?: string) =>
      void picked.push(variant === undefined ? tool : `${tool} ${variant}`),
  };
  pickTool(controller, "sticky", "brand_ff5a36-m");
  assertEquals(useBoardStore.getState().railChoices["sticky"], "brand_ff5a36-m");
  assertEquals(picked, ["sticky brand_ff5a36-m"]);
  // Read back from the device, a brand choice is kept; a look-alike is not.
  const kept = new Map<string, string>([
    [RAIL_CHOICES_KEY, JSON.stringify({ sticky: "brand_ff5a36-m" })],
  ]);
  const storage: DeviceStorage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
  };
  assertEquals(readRailChoices(RAIL_SLOTS, storage)["sticky"], "brand_ff5a36-m");
  kept.set(RAIL_CHOICES_KEY, JSON.stringify({ sticky: "brand_ff5a3-m" }));
  assertEquals(readRailChoices(RAIL_SLOTS, storage)["sticky"], undefined);
  store.reset();
});

Deno.test("hostile: ids that only look like a brand color are the default, and never taken", () => {
  const odd = [
    "brand_1A2B3C-m",
    "brand_1a2b3-m",
    "brand_1a2b3cd-m",
    "brand_ggggggg-m",
    "brand_-m",
    "brand1a2b3c-m",
    "brand_1a2b3c",
    "brand_1a2b3c-m-circle",
    "shape-oval-m-brand_1a2b3c",
    "size-m-brand_1a2b3c-square",
    "brand_1a2b3c-m".padEnd(80, "c"),
    ...PROTOTYPE_WORDS.map((word) => `brand_${word}-m`),
  ];
  for (const id of odd) {
    assertFalse(TOOL?.accepts?.(id) === true, id);
    assertEquals(TOOL?.addStyle?.(id), undefined, id);
  }
  // A brand list with no usable color draws no brand section; names stay words.
  const hostile = [{ name: "<script>", hex: "#ABCDEF" }, { name: "x", hex: "javascript:1" }];
  assertEquals(flyout("pink-m", hostile).map((section) => section.label), [""]);
});
