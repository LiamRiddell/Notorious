/**
 * @module
 * The shape tool on a page composed with the shapes plugin (#63, #131, ADR-0364 addendum): the
 * rail's Shapes slot is its view's, its face showing the outline last picked, a choice picking the
 * tool with it, More shapes naming its library; S picks the tool and R and O pick it with their
 * outline; and the block the tool adds takes the outline chosen. A page composed without the
 * plugin has no Shapes slot and no S, R or O.
 */
import "#plugin-words";
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { composePage } from "@notorious/app/page";
import { addBlock, APP_KEY_MAP, RAIL_SLOTS, railSlots } from "@notorious/app";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

/**
 * The key a chord is, as a person names it.
 */
function keysOf(input: unknown): string[] {
  return APP_KEY_MAP.keysFor("app.tool.set", input).map((key) => key.chord.key.toUpperCase());
}

Deno.test("shape rail: a page composed without the shapes plugin has no Shapes slot", () => {
  assertEquals(RAIL_SLOTS.find((slot) => slot.id === "shape"), undefined);
  assertEquals(keysOf({ tool: "shape" }), []);
});

Deno.test("shape rail: the composed page's Shapes slot, its keys and the block it adds", () => {
  composePage(PAGE_PLUGIN_PACKAGES);
  const slot = railSlots().find((each) => each.id === "shape");
  assert(slot !== undefined, "the Shapes slot joins with the plugin's view");
  // Shapes and lines (fiveStars 02): the line's presets and L join it, and Line has no slot.
  assert(slot.keys.some((binding) => binding.keys === "L"), "L arms the line from the Shapes slot");
  assert(slot.tools.includes("connect"));
  assertEquals(railSlots().find((each) => each.id === "line"), undefined, "no Line slot");
  assertEquals(slot.kitFlyout, undefined, "the app draws the flyout beside the slot");
  assertEquals(slot.library, "More shapes");
  // The slot's face shows the last outline picked; a choice picks the tool with it.
  // The slot is named as the reference whiteboard names it, whatever was picked (#2310); the glyph
  // is the pick's.
  const rhombus = slot.face("shape", "rhombus");
  assertEquals(rhombus.label, "Shapes and lines");
  assertEquals(slot.face("shape").label, "Shapes and lines");
  assertEquals(rhombus.icon, "glyph:rhombus");
  assertEquals(slot.face("shape").icon === rhombus.icon, false, "the glyph follows the pick");
  assertEquals(slot.pick?.("star"), {
    command: "app.tool.set",
    input: { tool: "shape", variant: "star" },
  });
  assertEquals(keysOf({ tool: "shape" }), ["S"]);
  assertEquals(keysOf({ tool: "shape", variant: "rectangle" }), ["R"]);
  assertEquals(keysOf({ tool: "shape", variant: "circle" }), ["O"]);
  const added = addBlock("shape", { x: 0, y: 0 }, [], "s1", "", undefined, {
    style: { fill: "none", shape: "star" },
  });
  assertEquals(added.calls[0]?.input, {
    block: {
      id: "s1",
      kind: "shape",
      x: -60,
      y: -60,
      w: 120,
      h: 120,
      style: { fill: "none", shape: "star" },
      title: "",
    },
  });
});
