/**
 * The More tools panel in the reference whiteboard's shape (fiveStars 07): rows found by name or
 * description, case blind and as plain text, grouped in the reference whiteboard's order with empty
 * groups left out, a press arming the tool, pinning it when it is not on the rail and closing the
 * panel, and the drawn panel with its search first, its group headings, its rows' tiles and
 * descriptions, and no pin on Select.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { ToolGroup } from "../src/blocks/shared/contract.ts";
import { type RailSlot, SELECT_SLOT } from "../src/toolSlots.ts";
import {
  pickCalls,
  toolGroups,
  toolRows,
  TOOLS_PANEL_TOP,
  ToolsPanel,
} from "../src/toolsPanel.tsx";

/**
 * A stand-in slot with a name, a description and a group.
 */
function slot(id: string, label: string, description: string, group?: ToolGroup): RailSlot {
  return Object.freeze({
    id,
    place: 2,
    tools: Object.freeze([]),
    keys: Object.freeze([]),
    variants: Object.freeze([]),
    description,
    ...(group === undefined ? {} : { group }),
    face: () => ({ icon: "square", label, key: "K" }),
    press: () => ({ command: "app.tool.set", input: { tool: "sticky" } }),
  });
}

/**
 * Select and Hand, a sticky, a table and a diagram.
 */
const SLOTS: readonly RailSlot[] = [
  SELECT_SLOT,
  slot("sticky", "Sticky note", "A colored note for a quick idea"),
  slot("table", "Table", "Rows and columns of records", "formats"),
  slot("mermaid", "Mermaid diagram", "A diagram drawn from Mermaid text", "diagramming"),
];

Deno.test("tools panel: search finds a tool by its name or its description", () => {
  const ids = (query: string) => toolRows(SLOTS, ["select"], query).map((row) => row.id);
  assertEquals(ids("table"), ["table"]);
  assertEquals(ids("RECORDS"), ["table"], "by its description, case blind");
  assertEquals(ids("  quick idea "), ["sticky"]);
  assertEquals(ids("diagram"), ["mermaid"]);
  assertEquals(ids(""), ["select", "sticky", "table", "mermaid"]);
  // Look-alikes, script-shaped text, prototype words and a huge query find nothing and break nothing.
  for (
    const query of ["tаble", "<script>alert(1)</script>", ...PROTOTYPE_WORDS, "x".repeat(10_000)]
  ) {
    assertEquals(ids(query), [], query.slice(0, 20));
  }
  assert(ids("table" + " ".repeat(10_000)).length === 1, "a search is read to 64 characters");
});

Deno.test("tools panel: groups follow the reference whiteboard's order, and a group with no tool is left out", () => {
  const groups = toolGroups(toolRows(SLOTS, [], ""));
  assertEquals(groups.map((each) => each.group), ["essentials", "formats", "diagramming"]);
  assertEquals(groups[0]?.rows.map((row) => row.id), ["select", "sticky"]);
  assertEquals(toolGroups([]), []);
  assertEquals(toolGroups(toolRows(SLOTS, [], "table")).map((each) => each.group), ["formats"]);
});

Deno.test("tools panel: a press arms the tool, pins it when it is off the rail, and closes", () => {
  const [select, sticky] = toolRows(SLOTS, ["select"], "");
  if (select === undefined || sticky === undefined) throw new RangeError("the rows");
  assertEquals(pickCalls(sticky, SLOTS[1]), [
    { command: "app.tool.set", input: { tool: "sticky" } },
    { command: "app.tool.pin", input: { tool: "sticky" } },
    { command: "app.tool.panel", input: { visible: false } },
  ]);
  const pinned = toolRows(SLOTS, ["select", "sticky"], "")[1];
  if (pinned === undefined) throw new RangeError("the pinned row");
  assertEquals(pickCalls(pinned, SLOTS[1]).map((call) => call.command), [
    "app.tool.set",
    "app.tool.panel",
  ]);
  // Select is never pinned again, and a row whose slot is gone only closes the panel.
  assertEquals(pickCalls(select, SLOTS[0]).map((call) => call.command), [
    "app.tool.set",
    "app.tool.panel",
  ]);
  assertEquals(pickCalls(sticky, undefined).map((call) => call.command), [
    "app.tool.pin",
    "app.tool.panel",
  ]);
});

Deno.test("tools panel: search first, group headings, tiles and descriptions, no pin on Select", () => {
  const html = renderToStaticMarkup(
    <ToolsPanel slots={SLOTS} pinned={["select"]} run={() => {}} />,
  );
  assert(html.indexOf('aria-label="Search tools"') < html.indexOf("data-tools-group"));
  assertStringIncludes(html, 'data-tools-group="essentials"');
  assertStringIncludes(html, ">Formats</h3>");
  assertStringIncludes(html, ">Diagramming</h3>");
  assertStringIncludes(html, "nui-tools-row__tile");
  assertStringIncludes(html, "Rows and columns of records");
  assertStringIncludes(html, 'data-pin-toggle="table"');
  assert(!html.includes('data-pin-toggle="select"'));
  assertStringIncludes(html, "Pin Table");
  assertStringIncludes(html, "Reset to default");
  const none = renderToStaticMarkup(<ToolsPanel slots={[]} pinned={[]} run={() => {}} />);
  assertStringIncludes(none, "No tools match");
});

Deno.test("tools panel: a closed panel is drawn for its exit, inert, and an open one is not (parity pass 8)", () => {
  const leaving = renderToStaticMarkup(
    <ToolsPanel slots={SLOTS} pinned={["select"]} run={() => {}} leaving />,
  );
  assertStringIncludes(leaving, 'data-menu-closing=""');
  assertStringIncludes(leaving, "inert");
  const open = renderToStaticMarkup(
    <ToolsPanel slots={SLOTS} pinned={["select"]} run={() => {}} />,
  );
  assert(!open.includes("data-menu-closing"), "open, it takes the keyboard");
});

Deno.test("tools panel: it starts below the board island, so the island never covers its search", () => {
  const html = renderToStaticMarkup(
    <ToolsPanel slots={SLOTS} pinned={[]} run={() => {}} />,
  );
  // The island sits at the same corner and is `island-size` tall; the panel clears it by a gap.
  assertEquals(TOOLS_PANEL_TOP, "calc(var(--island-size) + var(--chrome-gap))");
  assertStringIncludes(html, `top:${TOOLS_PANEL_TOP}`);
  // The old top-0 class would put it back under the island.
  assert(!/class="[^"]*\btop-0\b/.test(html), "no top-0 on the panel");
});
