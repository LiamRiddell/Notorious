/**
 * @module
 * Tests of a toolbar menu drawn as a library (#1029): it lists its categories one at a time, each
 * within the kit's 64; it opens on the category of the selection's choice, or on its first over a
 * mixed selection, a choice it does not know or a prototype word; Recent is the slot's, and a
 * choice made in the menu joins it; a search looks across every category, at most 64 tiles; a tile
 * runs its row, one change for every selected block, and nothing else runs; folded into More it is
 * a submenu for each category; and hostile searches (prototype words, look-alike letters,
 * script-shaped and oversized text) find nothing or what they say, never a crash. The library is
 * shown with a stand-in of the shape type menu, whose own choices are the shapes plugin's
 * (`packages/plugin-shapes/tests/shapeLibrary.test.ts`).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import type { NuiFlyoutSection } from "@notorious/ui/kit";
import { choiceRows, libraryRows } from "../src/blocks/selectionToolbar.ts";
import type {
  ControlChoice,
  ControlState,
  MenuRow,
  SelectionView,
} from "../src/blocks/shared/contract.ts";
import {
  libraryCategories,
  librarySections,
  MAX_QUERY,
  MAX_TILES,
  openingCategory,
  RECENT_PREFIX,
  recentSection,
  searchWords,
} from "../src/railLibrary.tsx";
import { useBoardStore } from "../src/store/boardStore.ts";
import {
  chosenRow,
  keepUsed,
  librarySource,
  slotRecent,
  ToolbarLibrary,
} from "../src/toolbarLibrary.tsx";

/**
 * The stand-in's outlines: each its id, its name, its category and the words it is found by, as
 * the shapes plugin's type menu lists them.
 */
const OUTLINES: readonly (readonly [string, string, string, readonly string[]])[] = [
  ["rectangle", "Rectangle", "Basic", []],
  ["circle", "Oval", "Basic", ["ellipse"]],
  ["rhombus", "Rhombus", "Basic", ["diamond"]],
  ["hexagon", "Hexagon", "Basic", ["hex"]],
  ["star", "Star", "Basic", []],
  ["can", "Can", "Basic", ["storage", "database"]],
  ["flow_chart_decision", "Decision", "Flowchart", ["diamond"]],
  ["flow_chart_preparation", "Preparation", "Flowchart", ["hex"]],
  ["flow_chart_delay", "Delay", "Flowchart", []],
  ["flow_chart_magnetic_disk", "Database", "Flowchart", ["storage"]],
  ["uml_actor", "Actor", "UML", []],
  ["network_router", "Router", "Network", []],
  ["network_database", "Database", "Network", ["storage"]],
];

/**
 * The one input making every selected block `id`, or none for no block.
 */
function typeInputs(id: string): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, shape: id }];
  };
}

/**
 * The stand-in type menu's choices.
 */
const CHOICES: readonly ControlChoice[] = OUTLINES.map(([id, label, category, keywords]) => ({
  id,
  label,
  category,
  keywords,
  command: "board.shape.switch",
  inputs: typeInputs(id),
}));

/**
 * The stand-in library.
 */
const SOURCE = librarySource(CHOICES);

/**
 * A block of the stand-in's kind, its outline as given.
 */
function shape(id: string, outline?: string): SceneBlock {
  const style: Readonly<Record<string, unknown>> = outline === undefined
    ? NO_STYLE
    : { shape: outline };
  return {
    id,
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * The outlines the stand-in knows.
 */
const KNOWN: ReadonlySet<string> = new Set(OUTLINES.map(([id]) => id));

/**
 * The outline every block is, `mixed` when they differ, a rectangle for one the stand-in does not
 * know.
 */
function typeState(selection: SelectionView): ControlState {
  const outlines = new Set(selection.blocks.map((block) => {
    const stored = Object.hasOwn(block.style, "shape") ? block.style["shape"] : undefined;
    return typeof stored === "string" && KNOWN.has(stored) ? stored : "rectangle";
  }));
  const [only] = outlines;
  return outlines.size > 1 ? "mixed" : only;
}

/**
 * The type menu's rows over `blocks`.
 */
function typeRows(blocks: readonly SceneBlock[]): readonly MenuRow[] {
  const selection = { blocks };
  return choiceRows(CHOICES, selection, typeState(selection));
}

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
 * The labels a search of the type menu finds.
 */
function found(query: string): string[] {
  return librarySections(SOURCE, query, "Basic").flatMap((section) =>
    Array.isArray(section.items)
      ? section.items.map((item) => typeof item === "string" ? item : item.label ?? item.id)
      : []
  );
}

/**
 * The type menu drawn to markup over `blocks`.
 */
function drawn(blocks: readonly SceneBlock[]): string {
  return renderToStaticMarkup(
    <ToolbarLibrary
      label="Shape"
      library={{ search: "Search shapes", recent: "shape" }}
      choices={CHOICES}
      rows={typeRows(blocks)}
      autoFocus={false}
      onChoose={() => {}}
      onClose={() => {}}
    />,
  );
}

Deno.test("type menu: its categories in order, one at a time, each within the kit's 64", () => {
  assertEquals(libraryCategories(SOURCE), ["Basic", "Flowchart", "UML", "Network"]);
  const counts = [["Basic", 6], ["Flowchart", 4], ["UML", 1], ["Network", 2]] as const;
  let listed = 0;
  for (const [category, count] of counts) {
    const shown = outline(librarySections(SOURCE, "", category));
    assertEquals(shown.map(([label, ids]) => [label, ids.length]), [[category, count]]);
    assert(count <= MAX_TILES, category);
    listed += count;
  }
  assertEquals(listed, OUTLINES.length, "every outline in one category");
});

Deno.test("type menu: opens on the selected shape's category, Basic when mixed or unknown", () => {
  assertEquals(openingCategory(SOURCE, "flow_chart_decision"), "Flowchart");
  assertEquals(openingCategory(SOURCE, "uml_actor"), "UML");
  assertEquals(openingCategory(SOURCE, "network_router"), "Network");
  assertEquals(openingCategory(SOURCE, "hexagon"), "Basic");
  for (
    const value of [undefined, "mixed", "", "blob_of_the_future", "Rectangle", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(openingCategory(SOURCE, value), "Basic", String(value));
  }
  // Drawn: a decision opens on the flowchart's tiles, a mixed selection on Basic's.
  const decision = drawn([shape("s", "flow_chart_decision")]);
  assert(decision.includes("Decision") && !decision.includes("Hexagon"), "the flowchart's");
  const mixed = drawn([shape("s", "flow_chart_decision"), shape("t", "uml_actor")]);
  assert(mixed.includes("Hexagon") && !mixed.includes("Decision"), "Basic's over a mixed one");
  // An outline from a newer build reads as a rectangle, on Basic.
  const newer = drawn([shape("s", "__proto__")]);
  assert(newer.includes("Hexagon") && !newer.includes("Decision"), "Basic for an unknown one");
});

Deno.test("type menu: drawn as a dialog with its search, the picker and one category", () => {
  const html = drawn([shape("s", "circle")]);
  assertStringIncludes(html, 'role="dialog"');
  assertStringIncludes(html, 'aria-label="Shape"');
  assertStringIncludes(html, 'placeholder="Search shapes"');
  assertStringIncludes(html, 'aria-label="Search Shape"');
  assertStringIncludes(html, "data-library-categories");
  // The oval is checked among Basic's tiles.
  assertStringIncludes(html, "Oval");
  assert(!html.includes("Recent"), "no Recent before anything is used");
});

Deno.test("type menu: Recent is the Shapes slot's, and a choice made here joins it", async () => {
  const store = useBoardStore.getState();
  store.reset();
  store.chooseVariant("shape", "star");
  keepUsed("shape", "flow_chart_delay");
  const recent = slotRecent(useBoardStore.getState().railRecent, "shape");
  assertEquals(recent, ["flow_chart_delay", "star"]);
  // The rail keeps its own choice: a type chosen in the menu changes no tool.
  assertEquals(useBoardStore.getState().railChoices["shape"], "star");
  const section = recentSection(SOURCE, [...recent, "gone"]);
  assertEquals(section === null ? null : outline([section]), [["Recent", [
    `${RECENT_PREFIX}flow_chart_delay`,
    `${RECENT_PREFIX}star`,
  ]]]);
  // A slot that names a prototype word reads as none and keeps none of the prototype's.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(slotRecent(useBoardStore.getState().railRecent, word), [], word);
    }
    keepUsed("__proto__", "star");
  });
  assertEquals(slotRecent(useBoardStore.getState().railRecent, "__proto__"), ["star"]);
  useBoardStore.getState().reset();
});

Deno.test("type menu: a search looks across every category, at most 64 tiles", () => {
  assertEquals(found("hex"), ["Hexagon", "Preparation"]);
  assertEquals(found("  DIAMOND "), ["Rhombus", "Decision"]);
  assertEquals(found("router"), ["Router"]);
  const across = outline(librarySections(SOURCE, "storage", "Basic"));
  assertEquals(across.map(([label]) => label), ["Basic", "Flowchart", "Network"]);
  const wide = outline(librarySections(SOURCE, "e", "Basic")).flatMap(([, ids]) => ids);
  assert(wide.length <= MAX_TILES && wide.length > 6, String(wide.length));
  // A menu of more outlines than the kit holds still shows 64, whether searched or not.
  const many: ControlChoice[] = Array.from({ length: 200 }, (_, index) => ({
    id: `outline_${index}`,
    label: `Outline ${index}`,
    category: "Wireframe",
    command: "board.shape.switch",
    inputs: () => [],
  }));
  const big = librarySource(many);
  for (const query of ["", "outline", "1"]) {
    const ids = outline(librarySections(big, query, "Wireframe")).flatMap(([, each]) => each);
    assertEquals(ids.length, MAX_TILES, query);
  }
});

Deno.test("hostile: type menu searches that are no outline find nothing and say so", async () => {
  await expectPrototypeUntouched(() => {
    for (const query of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "<script>alert(1)</script>"]) {
      const sections = librarySections(SOURCE, query, "Basic");
      assert(sections.length >= 1, JSON.stringify(query));
    }
  });
  assertEquals(found("__proto__"), ["No shapes match"]);
  assertEquals(found("<img src=x onerror=alert(1)>"), ["No shapes match"]);
  // A Cyrillic е is no e: the look-alike finds nothing.
  assertEquals(found("hеx"), ["No shapes match"]);
  assertEquals(searchWords("hex".repeat(100_000)).length, MAX_QUERY);
  assert(found("x".repeat(100_000)).length >= 1, "an oversized search ends");
});

Deno.test("type menu: a tile runs its outline's row, one change for every shape", async () => {
  const rows = typeRows([shape("s"), shape("t", "star")]);
  assertEquals(chosenRow(rows, "flow_chart_decision")?.does, {
    command: "board.shape.switch",
    each: [{ ids: ["s", "t"], shape: "flow_chart_decision" }],
  });
  await expectPrototypeUntouched(() => {
    for (const id of [...PROTOTYPE_WORDS, "library:none", "", "Hexagon", "category:Basic"]) {
      assertEquals(chosenRow(rows, id), undefined, id);
    }
  });
  // A row that cannot run now runs nothing.
  const dimmed = rows.map((row) => row.id === "star" ? { ...row, disabled: "Not now" } : row);
  assertEquals(chosenRow(dimmed, "star"), undefined);
});

Deno.test("type menu: folded into More, a submenu for each category, none past 64", async () => {
  const rows = typeRows([shape("s", "flow_chart_delay")]);
  const folded = libraryRows(CHOICES, rows);
  assertEquals(folded.map((row) => row.label), ["Basic", "Flowchart", "UML", "Network"]);
  const inner = folded.map((row) => "items" in row.does ? row.does.items : []);
  assert(inner.every((items) => items.length > 0 && items.length <= MAX_TILES));
  assertEquals(inner.flat().map((row) => row.id).sort(), OUTLINES.map(([id]) => id).sort());
  const checked = inner.flat().filter((row) => row.checked === true).map((row) => row.id);
  assertEquals(checked, ["flow_chart_delay"]);
  // Rows of no category follow as they are; category names that are prototype words stay data.
  await expectPrototypeUntouched(() => {
    const odd: ControlChoice[] = [
      {
        id: "a",
        label: "A",
        category: "__proto__",
        command: "board.shape.switch",
        inputs: () => [],
      },
      {
        id: "b",
        label: "B",
        category: "constructor",
        command: "board.shape.switch",
        inputs: () => [],
      },
      { id: "c", label: "C", command: "board.shape.switch", inputs: () => [] },
    ];
    const grouped = libraryRows(odd, choiceRows(odd, { blocks: [] }, undefined));
    assertEquals(grouped.map((row) => row.label), ["__proto__", "constructor", "C"]);
  });
});
