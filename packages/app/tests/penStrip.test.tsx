/**
 * The Pen flyout's strip (../src/railPenStrip.tsx, ../src/penStripEntries.ts, ADR-0469).
 * Ordinary: the strip draws a card toolbar with a button for each tool, the Smart drawing toggle
 * third, a rule and three preset dots, each button named and carrying its key; the tool in use and
 * the chosen preset are pressed. Boundary: the strip is hidden until its spot is measured, then
 * sits 8 pixels right of the rail; no presets, no
 * rule. Hostile: a custom color made of markup is escaped, a thickness that is no number draws the
 * thinnest dot, and a slot with no choices draws an empty strip rather than failing.
 */
import "./strokeStandIn.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_PEN_PRESETS, type PenPresets } from "@notorious/protocol";
import { PROTOTYPE_WORDS } from "#test-kit";
import { PenStrip, type PenStripProps } from "../src/railPenStrip.tsx";
import { penStripEntries } from "../src/penStripEntries.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";
import type { RailSlot } from "../src/toolSlots.ts";

const PEN = RAIL_SLOTS.find((slot) => slot.id === "stroke");

/**
 * The strip as markup, with the presets and the Smart drawing preference given.
 */
function strip(
  over: Partial<PenStripProps> = {},
  presets: PenPresets | null = DEFAULT_PEN_PRESETS,
) {
  assert(PEN !== undefined);
  return renderToStaticMarkup(
    <PenStrip
      slot={PEN}
      value={undefined}
      smart={false}
      presets={presets === null ? undefined : { presets, tool: "pen", theme: "light" }}
      focus={false}
      spot={null}
      pick={() => {}}
      edit={() => {}}
      close={() => {}}
      {...over}
    />,
  );
}

/**
 * How many times `part` is in `text`.
 */
function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

Deno.test("pen strip: a toolbar of the six tools, a rule and three dots, each named", () => {
  const markup = strip();
  assertStringIncludes(markup, "data-pen-strip");
  assertStringIncludes(markup, 'role="toolbar"');
  assertEquals(count(markup, "data-strip-id="), 9);
  for (
    const name of ["Pen", "Highlighter", "Smart drawing", "Eraser", "Precision eraser", "Lasso"]
  ) {
    assertStringIncludes(markup, `aria-label="${name}"`);
  }
  for (const number of [1, 2, 3]) assertStringIncludes(markup, `aria-label="Preset ${number}:`);
  // The keys ride on the buttons that have them.
  assertStringIncludes(markup, 'aria-keyshortcuts="P"');
  assertStringIncludes(markup, "Shift+P");
  assertStringIncludes(markup, 'aria-keyshortcuts="E"');
});

Deno.test("pen strip: the tool in use and the chosen preset are pressed, nothing else", () => {
  assert(PEN !== undefined);
  const view = { presets: DEFAULT_PEN_PRESETS, tool: "pen" as const, theme: "light" as const };
  const entries = penStripEntries(PEN, { value: undefined, smart: false, presets: view });
  const pressed = entries.flatMap((entry) =>
    entry.kind !== "rule" && entry.active ? [entry.id] : []
  );
  assertEquals(pressed, ["pen", `preset:${DEFAULT_PEN_PRESETS.chosen.pen}`]);
  assertEquals(count(strip(), 'aria-pressed="true"'), 2);
  // Smart drawing on is a third pressed button.
  assertEquals(count(strip({ smart: true }), 'aria-pressed="true"'), 3);
  // No Smart drawing preference to show, no toggle.
  assert(!strip({ smart: undefined }).includes("Smart drawing"));
});

Deno.test("pen strip: it is hidden until its spot is measured, then 8 pixels beside the rail", () => {
  assertStringIncludes(strip(), "visibility:hidden");
  const placed = strip({ spot: { left: 8, top: 120, right: 56, bottom: 160 } });
  assert(!placed.includes("visibility:hidden"));
  // 8 pixels from the rail's right edge (its top is `libraryPlace`'s, kept inside the window).
  assertStringIncludes(placed, "left:64px");
});

Deno.test("pen strip: no presets, no rule and no dots", () => {
  const markup = strip({}, null);
  assertEquals(count(markup, "data-strip-id="), 6);
  assert(!markup.includes("data-preset"));
});

Deno.test("pen strip: each dot is as big as its line is thick, in the preset's ink", () => {
  const presets: PenPresets = {
    ...DEFAULT_PEN_PRESETS,
    pen: [
      { color: "#a1b2c3", width: 1 },
      { color: "red", width: 8 },
      { color: "auto", width: 24 },
    ],
  };
  const markup = strip({}, presets);
  assertStringIncludes(markup, "width:var(--space-2)");
  assertStringIncludes(markup, "width:var(--space-4)");
  assertStringIncludes(markup, "width:var(--space-6)");
  assertStringIncludes(markup, "background:#a1b2c3");
});

Deno.test("hostile: a custom ink made of markup is escaped, and a thickness that is no number is the thinnest dot", () => {
  const presets: PenPresets = {
    ...DEFAULT_PEN_PRESETS,
    pen: [
      { color: "<script>alert(1)</script>", width: 4 },
      { color: "auto", width: Number.NaN },
      { color: "auto", width: -3 },
    ],
  };
  const markup = strip({}, presets);
  assert(!markup.includes("<script"));
  assertStringIncludes(markup, "&lt;script&gt;");
  assertEquals(count(markup, "width:var(--space-2)"), 2);
});

Deno.test("hostile: a prototype word as the kept choice, or as the slot's only choice, never fails", () => {
  assert(PEN !== undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertStringIncludes(strip({ value: word }), "data-pen-strip");
  }
  const empty: RailSlot = { ...PEN, variants: [] };
  const markup = strip({ slot: empty, smart: undefined }, null);
  assertStringIncludes(markup, "data-pen-strip");
  assertEquals(count(markup, "data-strip-id="), 0);
});
