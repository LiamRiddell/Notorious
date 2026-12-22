/**
 * @module
 * Tests of a rail slot's library (#131, #994): a slot whose choices name categories shows one
 * category at a time, chosen from a plain dropdown, the ones used last above it under Recent; a
 * search looks across every category and keeps the choices whose name or words hold it, in any
 * case and spacing, at most 64, and says so when nothing matches; a tile picks its choice, a Recent
 * tile too; the flyout's last row opens it; and hostile searches (prototype words, look-alike
 * letters, script-shaped and oversized text) find nothing or what they say, never a crash. Each
 * slot's Recent is kept newest first, once each, six at most, and read back on start only for
 * choices the slot still offers. The library is shown with a stand-in of the Shapes slot, whose
 * own outlines, categories and words are the shapes plugin's
 * (`packages/plugin-shapes/tests/shapeLibrary.test.ts`).
 */
import "./frameStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { NuiFlyoutSection } from "@notorious/ui/kit";
import type { DeviceStorage } from "../src/deviceStorage.ts";
import { keepRailRecent, RAIL_RECENT_KEY, readRailRecent } from "../src/railChoices.ts";
import {
  hasLibrary,
  LIBRARY_ROW,
  libraryCategories,
  libraryChoice,
  LibraryFlyout,
  libraryPlace,
  librarySections,
  MAX_QUERY,
  MAX_TILES,
  openingCategory,
  RECENT_PREFIX,
  recentSection,
  searchWords,
} from "../src/railLibrary.tsx";
import { RECENT_KEPT, recentWith, useBoardStore } from "../src/store/boardStore.ts";
import { flyoutSections } from "../src/toolRail.tsx";
import { kindSlot, RAIL_SLOTS, type RailSlot, slotOf } from "../src/toolSlots.ts";
import { BLOCK_VIEWS } from "../src/blocks/registry.ts";
import type { BlockKindView, ToolVariant } from "../src/blocks/shared/contract.ts";

/**
 * The stand-in's choices: each its id, its name, its category and the words it is found by, the
 * first two in the flyout itself, as the Shapes slot lists them.
 */
const OUTLINES: readonly (readonly [string, string, string, readonly string[]])[] = [
  ["rectangle", "Rectangle", "Basic", []],
  ["circle", "Oval", "Basic", ["ellipse"]],
  ["rhombus", "Rhombus", "Basic", ["diamond"]],
  ["hexagon", "Hexagon", "Basic", ["hex"]],
  ["star", "Star", "Basic", []],
  ["can", "Can", "Basic", ["storage", "database"]],
  ["right_arrow", "Block arrow", "Basic", ["arrow"]],
  ["flow_chart_decision", "Decision", "Flowchart", ["diamond"]],
  ["flow_chart_preparation", "Preparation", "Flowchart", ["hex"]],
  ["flow_chart_delay", "Delay", "Flowchart", []],
  ["flow_chart_document", "Document", "Flowchart", []],
  ["flow_chart_off_page_connector", "Off-page connector", "Flowchart", ["off page"]],
  ["flow_chart_magnetic_disk", "Magnetic disk", "Flowchart", ["storage"]],
  ["uml_actor", "Actor", "UML", []],
  ["uml_use_case", "Use case", "UML", ["ellipse"]],
  ["network_router", "Router", "Network", ["gateway"]],
  ["network_database", "Database server", "Network", ["storage"]],
];

/**
 * The stand-in's choices as its flyout takes them.
 */
const VARIANTS: readonly ToolVariant[] = OUTLINES.map((
  [id, label, category, keywords],
  at,
): ToolVariant => ({
  id,
  icon: "square",
  label,
  category,
  keywords,
  ...(at < 2 ? {} : { flyout: false }),
}));

/**
 * The stand-in's view: the note's, under the shape's name, with a tool whose choices name
 * categories.
 */
const STAND_IN_VIEW: BlockKindView = { ...BLOCK_VIEWS.note, kind: "shape" };

/**
 * A stand-in of the Shapes slot, made as every kind's slot is, from `variants`.
 */
function slotWith(variants: readonly ToolVariant[]): RailSlot {
  return kindSlot(STAND_IN_VIEW, {
    key: "S",
    railPlace: 5,
    icon: "square",
    label: "Shapes",
    variants,
    library: "More shapes",
  });
}

/**
 * The stand-in Shapes slot.
 */
const STAND_IN = slotWith(VARIANTS);

/**
 * The Shapes slot.
 */
function shapes(): RailSlot {
  return STAND_IN;
}

/**
 * The rail's slots with the stand-in Shapes slot, as a page composed with the shapes plugin has.
 */
const SLOTS: readonly RailSlot[] = [...RAIL_SLOTS, STAND_IN];

/**
 * Each section's name and its items' ids.
 */
function outline(sections: readonly NuiFlyoutSection[]): [string, string[]][] {
  return sections.map((section) => [
    section.label ?? "",
    Array.isArray(section.items)
      ? section.items.map((item) => typeof item === "string" ? item : item.id)
      : [],
  ]);
}

/**
 * The labels a search finds.
 */
function found(query: string): string[] {
  return librarySections(shapes(), query, "Basic").flatMap((section) =>
    Array.isArray(section.items)
      ? section.items.map((item) => typeof item === "string" ? item : item.label ?? item.id)
      : []
  );
}

Deno.test("library: one category at a time, as tiles, in the order the choices name them", () => {
  const slot = shapes();
  assert(hasLibrary(slot));
  assertEquals(libraryCategories(slot), ["Basic", "Flowchart", "UML", "Network"]);
  const counts = [["Basic", 7], ["Flowchart", 6], ["UML", 2], ["Network", 2]] as const;
  for (const [category, count] of counts) {
    const shown = outline(librarySections(slot, "", category));
    assertEquals(shown.map(([label, ids]) => [label, ids.length]), [[category, count]]);
    assert(count <= MAX_TILES);
  }
  assert(librarySections(slot, "", "Flowchart").every((section) => section.kind === "tiles"));
  // A category of more choices than the kit's flyout keeps shows 64 of them.
  const many = Array.from({ length: 200 }, (_, at): ToolVariant => ({
    id: `outline_${at}`,
    icon: "square",
    label: `Outline ${at}`,
    category: "Wireframe",
  }));
  const big = slotWith(many);
  for (const query of ["", "outline", "1"]) {
    const ids = outline(librarySections(big, query, "Wireframe")).flatMap(([, each]) => each);
    assertEquals(ids.length, MAX_TILES, query);
  }
});

Deno.test("library: it opens on the category of the choice made, or the first", () => {
  const slot = shapes();
  assertEquals(openingCategory(slot, "flow_chart_delay"), "Flowchart");
  assertEquals(openingCategory(slot, "uml_actor"), "UML");
  assertEquals(openingCategory(slot, "network_router"), "Network");
  assertEquals(openingCategory(slot, "hexagon"), "Basic");
  // No choice and a choice from outside open on the first category.
  for (const value of [undefined, "", "gone", ...PROTOTYPE_WORDS]) {
    assertEquals(openingCategory(slot, value), "Basic", String(value));
  }
  // A category that is no category of the slot shows nothing but the no match row.
  for (const category of ["Cloud", "uml", "network", "", "__proto__"]) {
    const shown = librarySections(slot, "", category);
    assertEquals(outline(shown).map(([label]) => label), [""], category);
  }
});

Deno.test("library: Recent holds the six used last that are still offered", () => {
  const slot = shapes();
  const recent = recentSection(slot, ["hexagon", "flow_chart_delay", "gone"]);
  assertEquals(recent === null ? null : outline([recent]), [["Recent", [
    `${RECENT_PREFIX}hexagon`,
    `${RECENT_PREFIX}flow_chart_delay`,
  ]]]);
  const all = recentSection(slot, slot.variants.map((variant) => variant.id));
  assertEquals(all === null ? 0 : outline([all])[0]?.[1].length, 6, "six recent at most");
  assertEquals(recentSection(slot, []), null);
  assertEquals(recentSection(slot, [...PROTOTYPE_WORDS]), null);
});

Deno.test("library: a search finds names and the words people use, in any case", () => {
  assertEquals(found("hex"), ["Hexagon", "Preparation"]);
  assertEquals(found("  DIAMOND "), ["Rhombus", "Decision"]);
  assertEquals(found("oval"), ["Oval"]);
  assertEquals(found("ellipse"), ["Oval", "Use case"]);
  assertEquals(found("off page"), ["Off-page connector"]);
  assertEquals(found("off-page"), ["Off-page connector"]);
  assertEquals(found("gateway"), ["Router"]);
  // A search looks across every category, whichever is chosen, and holds no Recent.
  const across = outline(librarySections(shapes(), "storage", "Basic"));
  assertEquals(across.map(([label]) => label), ["Basic", "Flowchart", "Network"]);
  assert(!across.some(([label]) => label === "Recent"));
  assertEquals(found("database"), ["Can", "Database server"]);
});

Deno.test("hostile: searches that are no choice find nothing and say so", async () => {
  await expectPrototypeUntouched(() => {
    for (const query of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "hеx", "<script>alert(1)</script>"]) {
      const sections = librarySections(shapes(), query, "Basic");
      assert(sections.length >= 1, JSON.stringify(query));
    }
  });
  const none = librarySections(shapes(), "squircle", "Basic");
  assertEquals(none.length, 1);
  const [row] = Array.isArray(none[0]?.items) ? none[0].items : [];
  assert(row !== undefined && typeof row !== "string");
  assertEquals([row.label, row.disabled], ["No shapes match", true]);
  // A look-alike letter is no match; an oversized search is read to its limit.
  assertEquals(found("hеx"), ["No shapes match"]);
  assertEquals(searchWords("x".repeat(10_000)).length, MAX_QUERY);
  assertEquals(searchWords(" Hex\t\nAGON "), "hex agon");
  assert(found("x".repeat(100_000)).length >= 1, "an oversized search ends");
});

Deno.test("library: a tile picks its choice, a Recent tile too; nothing else does", async () => {
  const slot = shapes();
  assertEquals(libraryChoice(slot, "hexagon"), "hexagon");
  assertEquals(libraryChoice(slot, `${RECENT_PREFIX}flow_chart_delay`), "flow_chart_delay");
  await expectPrototypeUntouched(() => {
    for (const id of [...PROTOTYPE_WORDS, "library:none", LIBRARY_ROW, `${RECENT_PREFIX}`, ""]) {
      assertEquals(libraryChoice(slot, id), undefined, id);
    }
  });
  // The flyout's last row opens the library; a slot with no library has no row for one.
  assert(outline(flyoutSections(slot)).some(([, ids]) => ids.includes(LIBRARY_ROW)));
  const frame = slotOf(RAIL_SLOTS, "frame");
  assert(frame !== undefined && !hasLibrary(frame));
  assert(!outline(flyoutSections(frame)).some(([, ids]) => ids.includes(LIBRARY_ROW)));
});

Deno.test("library: drawn with its search field, Recent, the picker and one category", () => {
  const html = renderToStaticMarkup(
    <LibraryFlyout
      slot={shapes()}
      spot={{ left: 12, top: 200, right: 60, bottom: 240 }}
      value="hexagon"
      recent={["star"]}
      pick={() => {}}
      close={() => {}}
    />,
  );
  assert(html.includes('role="dialog"') && html.includes('aria-label="More shapes"'), "a dialog");
  assert(html.includes('aria-label="Search More shapes"'), "the search field");
  assert(html.includes('placeholder="Search shapes"'), "its placeholder");
  assert(html.includes("Recent") && html.includes("data-library-categories"), "Recent, picker");
  // It opens on Basic, the hexagon's category: its tiles, and none of the flowchart's.
  assert(html.includes("Hexagon") && !html.includes("Document"), "the Basic tiles alone");
});

Deno.test("library: placed beside the rail, kept inside the window", () => {
  const spot = { left: 12, top: 600, right: 60, bottom: 640 };
  assertEquals(libraryPlace(spot, 300, { width: 1280, height: 800 }), {
    left: 68,
    top: 492,
    maxHeight: 784,
  });
  // Taller than the window: from the top, scrolling inside.
  assertEquals(libraryPlace(spot, 2_000, { width: 1280, height: 800 }).top, 8);
  // A window with no room still gives a place, never a negative height.
  assertEquals(libraryPlace(spot, 100, { width: 0, height: 0 }).maxHeight, 0);
});

Deno.test("recent: newest first, once each, six at most, per slot", () => {
  let recent: Readonly<Record<string, readonly string[]>> = {};
  for (const id of ["a", "b", "c", "a", "d", "e", "f", "g"]) {
    recent = { ...recent, shape: recentWith(recent, "shape", id) };
  }
  assertEquals(recent["shape"], ["g", "f", "e", "d", "a", "c"]);
  assertEquals(recent["shape"]?.length, RECENT_KEPT);
  assertEquals(recentWith(recent, "__proto__", "x"), ["x"]);
  // Choosing in the store keeps the choice and puts it first in Recent.
  const store = useBoardStore.getState();
  store.reset();
  store.chooseVariant("shape", "star");
  store.chooseVariant("shape", "cloud");
  assertEquals(useBoardStore.getState().railRecent["shape"], ["cloud", "star"]);
  assertEquals(useBoardStore.getState().railChoices["shape"], "cloud");
});

/**
 * A storage that keeps what it is given.
 */
function memoryStorage(): DeviceStorage & { kept: Map<string, string> } {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
  };
}

Deno.test("recent: kept on this device and read back only for choices still offered", async () => {
  const storage = memoryStorage();
  keepRailRecent({ shape: ["star", "flow_chart_delay"] }, storage);
  assertEquals(readRailRecent(SLOTS, storage), { shape: ["star", "flow_chart_delay"] });
  // A choice from a newer build, or a slot taken away, is dropped; a repeat is read once.
  storage.kept.set(
    RAIL_RECENT_KEY,
    JSON.stringify({ shape: ["squircle", "star", "star"], gone: ["x"] }),
  );
  assertEquals(readRailRecent(SLOTS, storage), { shape: ["star"] });
  await expectPrototypeUntouched(() => {
    const raws = [
      "null",
      "1",
      '"star"',
      "[]",
      "{",
      '{"__proto__":["star"]}',
      '{"shape":"star"}',
      '{"shape":[1,2]}',
      '{"Shape":["star"]}',
    ];
    for (const raw of raws) {
      storage.kept.set(RAIL_RECENT_KEY, raw);
      assertEquals(readRailRecent(SLOTS, storage), {}, raw);
    }
  });
  // Too many kept is read as none; a refusing storage keeps nothing and throws nothing.
  storage.kept.set(RAIL_RECENT_KEY, JSON.stringify({ shape: Array(7).fill("star") }));
  assertEquals(readRailRecent(SLOTS, storage), {});
  const refusing: DeviceStorage = {
    getItem: () => null,
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  keepRailRecent({ shape: ["star"] }, refusing);
  assertEquals(readRailRecent(SLOTS, null), {});
});
