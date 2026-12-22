/**
 * @module
 * A context toolbar cell naming its choice (#1319): drawn as wide as the name it shows, up to
 * `toolbar-choice-max-width`, so a line's look reads "One to many" whole and "Arrow" leaves no gap
 * before the next cell; and the bar reckons the cell from the longest name it may show, so it
 * folds a section into More before it would overflow. Names from outside (look-alikes, script,
 * oversized text) are drawn as text and never widen the cell past its cap.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneConnector } from "@notorious/canvas";
import { LINE_LOOKS } from "@notorious/model/blocks";
import { SIZE_TOKENS } from "@notorious/ui";
import {
  choiceCellWidth,
  type ComposedSection,
  composeToolbar,
  TOOLBAR_METRICS,
} from "../src/blocks/selectionToolbar.ts";
import { CONNECTOR_SECTION_IDS, CONNECTOR_SECTIONS } from "#connectors-page";
import { CHOICE_CELL, controlCell } from "../src/toolbarCells.tsx";

/**
 * A connector between a and b, styled as given.
 */
function line(id: string, style?: SceneConnector["style"]): SceneConnector {
  return { id, from: "a", to: "b", label: "", ...(style === undefined ? {} : { style }) };
}

/**
 * The bar for `connectors`.
 */
function bar(connectors: readonly SceneConnector[]): readonly ComposedSection[] {
  return composeToolbar(
    [{ kind: "connector", sections: CONNECTOR_SECTIONS, blocks: [], connectors }],
    { editing: false, covers: true, lockedBy: () => undefined },
  );
}

/**
 * The look cell drawn to markup for `connectors`.
 */
function lookCell(connectors: readonly SceneConnector[]): string {
  const sections = bar(connectors);
  const section = sections.find((each) => each.id === CONNECTOR_SECTION_IDS.style);
  const entry = section?.controls.find((each) => each.control.id === "look");
  assert(section !== undefined && entry !== undefined, "the look control");
  return renderToStaticMarkup(
    <>
      {controlCell(section, entry, {
        open: null,
        toggle: () => {},
        run: () => {},
        ports: undefined,
      })}
    </>,
  );
}

Deno.test("choice cell: the look cell is sized to its name, not the typeface cell's width", () => {
  const html = lookCell([line("c1")]);
  assertStringIncludes(html, ">Arrow<", "a plain line names Arrow");
  for (const part of CHOICE_CELL.split(" ")) assertStringIncludes(html, part);
  assertStringIncludes(html, 'data-kind="choice"');
  assertStringIncludes(html, 'aria-haspopup="menu"');
  // Two lines that differ name Mixed in the same cell.
  const mixed = lookCell([line("c1"), line("c2", { stroke: "dashed" })]);
  assertStringIncludes(mixed, ">Mixed<");
});

Deno.test("choice cell: its cap is the toolbar-choice-max-width token", () => {
  assertEquals(SIZE_TOKENS["toolbar-choice-max-width"], TOOLBAR_METRICS.choiceMax);
  assertStringIncludes(CHOICE_CELL, "var(--toolbar-choice-max-width)");
});

Deno.test("choice cell: reckoned from the longest name it may show, inside its bounds", () => {
  const metrics = TOOLBAR_METRICS;
  const names = LINE_LOOKS.map((look) => ({ label: look.name }));
  const longest = Math.max(...LINE_LOOKS.map((look) => look.name.length), "Line look".length);
  assertEquals(
    choiceCellWidth("Line look", names),
    metrics.choiceChrome + longest * metrics.character,
  );
  // "One to many" fits inside the reckoning, which is wider than the old 112 font cell held.
  assert(choiceCellWidth("Line look", names) > metrics.choiceChrome + 11 * metrics.character - 1);
  // Short names reckon short, never under a square cell; Mixed is always room enough.
  assertEquals(
    choiceCellWidth("", [{ label: "S" }]),
    metrics.choiceChrome + "Mixed".length * metrics.character,
  );
  assert(choiceCellWidth("", []) >= metrics.tool);
  // Short names, as a frame's format names are, reckon under the typeface cell.
  const short = ["Custom", "A4", "Letter", "16:9", "4:3", "1:1", "Mobile", "Tablet", "Desktop"];
  assert(
    choiceCellWidth("Desktop", short.map((label) => ({ label }))) < metrics.font,
    "a format cell narrower than a typeface cell",
  );
});

Deno.test("choice cell: names from outside never widen it past its cap", () => {
  const metrics = TOOLBAR_METRICS;
  const hostile = [...TEXT_EDGES, ...PROTOTYPE_WORDS, "W".repeat(100_000), "аrrow"];
  for (const label of hostile) {
    const width = choiceCellWidth(label, [{ label }]);
    assert(width >= metrics.tool && width <= metrics.choiceMax, JSON.stringify(label));
  }
  assertEquals(choiceCellWidth("x".repeat(1_000), []), metrics.choiceMax);
});
