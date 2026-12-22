/**
 * The Pen flyout's Smart drawing toggle (#168, ../src/railSmart.ts, ADR-0469). Ordinary: the
 * pen's strip has it third, pressed while the preference is on, and pressing it flips the device's
 * preference through the rail's setter, leaving the flyout open. Boundary: no setter, no toggle;
 * another slot never has one. Hostile: prototype words as the slot id and as a choice, a flyout opened on a slot that does
 * not exist, and repeated choices flipping from what the preference says now.
 */
import "./strokeStandIn.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { SMART_ICON, SMART_PREFERENCE, SMART_ROW, smartFlipped } from "../src/railSmart.ts";
import { penStripEntries } from "../src/penStripEntries.ts";
import { flyoutSections, ToolRail } from "../src/toolRail.tsx";
import { RAIL_SLOTS, slotOf } from "../src/toolSlots.ts";

const PEN = slotOf(RAIL_SLOTS, "stroke");

Deno.test("smart drawing toggle: the strip has it third, after the pen and the highlighter", () => {
  assert(PEN !== undefined);
  assertEquals(PEN.smart, "Smart drawing");
  const ids = (smart: boolean | undefined) =>
    penStripEntries(PEN, { value: undefined, smart, presets: undefined }).flatMap((entry) =>
      entry.kind === "tool" ? [entry.id] : []
    );
  assertEquals(ids(false).slice(0, 4), ["pen", "highlighter", SMART_ROW, "eraser"]);
  const entries = penStripEntries(PEN, { value: undefined, smart: true, presets: undefined });
  const toggle = entries.find((entry) => entry.kind === "tool" && entry.id === SMART_ROW);
  assertEquals(toggle, {
    kind: "tool",
    id: SMART_ROW,
    icon: SMART_ICON,
    label: "Smart drawing",
    active: true,
    toggle: true,
  });
  const off = penStripEntries(PEN, { value: undefined, smart: false, presets: undefined });
  assert(off.some((entry) => entry.kind === "tool" && entry.id === SMART_ROW && !entry.active));
});

Deno.test("smart drawing toggle: with no preference to show there is no toggle", () => {
  assert(PEN !== undefined);
  const entries = penStripEntries(PEN, { value: undefined, smart: undefined, presets: undefined });
  assert(!JSON.stringify(entries).includes(SMART_ROW));
  assert(!JSON.stringify(flyoutSections(PEN)).includes(SMART_ROW));
});

Deno.test("smart drawing row: only the pen has it", () => {
  for (const slot of RAIL_SLOTS) {
    if (slot.id === "stroke") continue;
    assertEquals(slot.smart, undefined, slot.id);
    assert(!JSON.stringify(flyoutSections(slot)).includes(SMART_ROW), slot.id);
  }
});

Deno.test("smart drawing row: choosing it flips what the preference says now", () => {
  assertEquals(smartFlipped(false), "on");
  assertEquals(smartFlipped(true), "off");
  assertEquals(SMART_PREFERENCE, "smartDrawing");
  // Flipping twice from the reading each time lands where it began.
  let on = false;
  for (let times = 0; times < 5; times++) on = smartFlipped(on) === "on";
  assertEquals(on, true);
});

/**
 * The rail with the Pen's flyout open, as markup.
 */
function penRail(
  smartDrawing: boolean | undefined,
  preference: ((name: string, value: string) => void) | undefined,
  slot = "stroke",
): string {
  return renderToStaticMarkup(
    <ToolRail
      slots={RAIL_SLOTS}
      active="stroke"
      chosen={{}}
      flyout={{ slot, focus: true }}
      history={{ undo: 0, redo: 0 }}
      run={() => {}}
      choose={() => {}}
      openFlyout={() => {}}
      focusBoard={() => {}}
      {...(smartDrawing === undefined ? {} : { smartDrawing })}
      {...(preference === undefined ? {} : { preference })}
    />,
  );
}

Deno.test("smart drawing toggle: the open Pen flyout shows it, pressed while the preference is on", () => {
  const off = penRail(false, () => {});
  assertStringIncludes(off, "Smart drawing");
  assertStringIncludes(off, 'data-strip-id="smart:toggle"');
  // One more button is pressed while the preference is on.
  const pressed = (markup: string) => markup.split('aria-pressed="true"').length;
  assertEquals(pressed(penRail(true, () => {})), pressed(off) + 1);
  // Without a way to set it the toggle is not offered.
  assert(!penRail(true, undefined).includes("Smart drawing"));
});

Deno.test("smart drawing toggle: hostile: a flyout on a prototype word or another slot has none", () => {
  for (const slot of [...PROTOTYPE_WORDS, "", "select", "shape"]) {
    assert(!penRail(true, () => {}, slot).includes("Smart drawing"), slot);
  }
});
