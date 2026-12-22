/**
 * @module
 * The selected connector's context toolbar (#62): its sections in the reference whiteboard's order,
 * each control a registered command reading every selected connector (Mixed when they differ, one
 * change for all), the line style popover's fields standing for the line's, a selection of blocks
 * and connectors showing only what both share, the offers following the selection and its patches,
 * and the style ports setting a line style as one `board.connector.style`.
 */
import { STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { CONNECTORS_REGISTRY } from "#connectors-registry";
import { CONNECTOR_CAPS, NO_STYLE } from "@notorious/model/blocks";
import { capDrawing, capIcon, registerCapIcons } from "#connectors-page";
import { gridStep } from "../src/choiceGrid.tsx";
import { BLOCK_VIEWS } from "../src/blocks/registry.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import {
  type ComposedSection,
  composeToolbar,
  foldedRows,
} from "../src/blocks/selectionToolbar.ts";
import {
  CONNECTOR_SECTION_IDS,
  CONNECTOR_SECTIONS,
  LABEL_SIZE_PRESETS,
  labelLook,
  labelLookInputs,
  labelOrientation,
  lineTextRows,
  orientationInputs,
} from "#connectors-page";
import { connectorField, lineRows } from "../src/blocks/lineStyle.ts";
import { controlCommands, registerSections } from "../src/blocks/toolbarRegistry.ts";
import { ConnectorOffers, SelectionToolbarSource } from "../src/connectorOffers.ts";
import { BoardStyles } from "../src/boardStyles.ts";
import { linePatch } from "../src/stylePanel.tsx";
import type { ActionTarget } from "../src/blocks/shared/contract.ts";

/**
 * A connector between a and b, styled as given.
 */
function line(id: string, style?: SceneConnector["style"]): SceneConnector {
  return { id, from: "a", to: "b", label: "", ...(style === undefined ? {} : { style }) };
}

/**
 * A sticky.
 */
function sticky(id: string): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * The connector's offer for `connectors`.
 */
function offer(connectors: readonly SceneConnector[]): ToolbarOffer {
  return { kind: "connector", sections: CONNECTOR_SECTIONS, blocks: [], connectors };
}

/**
 * The bar for `offers`.
 */
function bar(...offers: ToolbarOffer[]): readonly ComposedSection[] {
  return composeToolbar(offers, { editing: false, covers: true, lockedBy: () => undefined });
}

/**
 * The composed control `id` of section `section`.
 */
function control(sections: readonly ComposedSection[], section: string, id: string) {
  const found = sections.find((each) => each.id === section)?.controls.find((each) =>
    each.control.id === id
  );
  assert(found !== undefined, `${section}.${id}`);
  return found;
}

Deno.test("connector toolbar: the K2 slot order, kind controls first, then text, color, Comment, Lock (#1901)", () => {
  const sections = bar(offer([line("c1")]));
  assertEquals(
    sections.map((section) => `${section.id}.${section.controls.map((each) => each.control.id)}`),
    [
      "lineCaps.start,reverse,end,shape",
      "lineInsert.end,along",
      "lineStyle.look,flow",
      "lineText.text",
      "lineColor.color",
      "lineStroke.line",
      "comment.comment",
      "lock.lock",
    ],
  );
  // A plain line matches the default look, Arrow (#516).
  assertEquals(control(sections, CONNECTOR_SECTION_IDS.style, "look").state, "arrow");
  // A line stored without a shape reads straight (#57).
  assertEquals(control(sections, CONNECTOR_SECTION_IDS.caps, "shape").state, "straight");
  // The kind's controls share a group, then the text, the color and the line style; Comment and
  // Lock (#1099) stand apart, as a block's do (ADR-0461).
  assertEquals(
    [...new Set(sections.map((section) => section.group))],
    ["line", "text", "appearance", "comment", "lock"],
  );
  assertEquals(control(sections, CONNECTOR_SECTION_IDS.caps, "end").state, "stealth");
  assertEquals(control(sections, CONNECTOR_SECTION_IDS.caps, "start").state, "none");
  assertEquals(control(sections, CONNECTOR_SECTION_IDS.caps, "reverse").enabled, true);
});

Deno.test("connector toolbar: every control runs a registered command, none twice", () => {
  // Every command the registry holds: the board's edits and the connectors plugin's, which the
  // toolbar's rows run (Add text, #67, ADR-0393).
  const names = new Set(CONNECTORS_REGISTRY.list().map((command) => command.name));
  for (
    const section of registerSections([{ kind: "connector", toolbar: CONNECTOR_SECTIONS }]).values()
  ) {
    for (const each of section.controls) {
      for (const action of controlCommands(each)) assert(names.has(action.command), action.command);
    }
  }
});

Deno.test("connector toolbar: several lines read as one, Mixed where they differ, one change", () => {
  const sections = bar(offer([line("c1"), line("c2", { endCap: "none", color: "red" })]));
  const end = control(sections, CONNECTOR_SECTION_IDS.caps, "end");
  assertEquals(end.state, "mixed");
  const rows = "items" in end.does ? end.does.items : [];
  const none = rows.find((row) => row.id === "none");
  assertEquals(none?.does, {
    command: "board.connector.style",
    each: [{ ids: ["c1", "c2"], patch: { endCap: "none" } }],
  });
  const reverse = control(sections, CONNECTOR_SECTION_IDS.caps, "reverse");
  assertEquals(reverse.does, { command: "board.connector.reverse", each: [{ ids: ["c1", "c2"] }] });
  // The line type sets both at once (#57).
  const shape = control(sections, CONNECTOR_SECTION_IDS.caps, "shape");
  const elbowed = ("items" in shape.does ? shape.does.items : []).find((row) =>
    row.id === "elbowed"
  );
  assertEquals(elbowed?.does, {
    command: "board.connector.style",
    each: [{ ids: ["c1", "c2"], patch: { shape: "elbowed" } }],
  });
  // And the curved line (#85), with its own icon.
  const curvedRow = ("items" in shape.does ? shape.does.items : []).find((row) =>
    row.id === "curved"
  );
  assertEquals(curvedRow?.label, "Curved line");
  assertEquals(curvedRow?.does, {
    command: "board.connector.style",
    each: [{ ids: ["c1", "c2"], patch: { shape: "curved" } }],
  });
  // The color dot's popover is the line's colors, two for lines that differ (#1901).
  const color = control(sections, CONNECTOR_SECTION_IDS.color, "color");
  assertEquals(color.panel?.ids, ["c1", "c2"]);
  assertEquals(color.panel?.values["border"], "mixed");
  assertEquals(color.panel?.colors, ["auto", "red"]);
  assertEquals(color.panel?.item.panel, "color");
});

Deno.test("connector toolbar: blocks and lines together show only what both offer", () => {
  const view = [...Object.values(BLOCK_VIEWS), STICKY_VIEW].find((each) => each.kind === "sticky");
  assert(view !== undefined);
  const mixed = bar(
    { kind: "sticky", sections: view.toolbar, blocks: [sticky("s1")] },
    offer([line("c1")]),
  );
  assertEquals(mixed.filter((section) => section.id.startsWith("line")), []);
  assertEquals(bar(offer([])).length > 0, true, "the sections stand, each dimmed");
  const empty = control(bar(offer([])), CONNECTOR_SECTION_IDS.caps, "reverse");
  assertEquals(empty.enabled, { reason: "Nothing selected" });
});

Deno.test("connector toolbar: More holds the line styles and widths when the bar is short", () => {
  const rows = lineRows({ blocks: [], connectors: [line("c1", { stroke: "dashed", width: 4 })] });
  assertEquals(rows.filter((row) => row.checked === true).map((row) => row.id), [
    "line.stroke.dashed",
    "line.width.4",
  ]);
  assertEquals(rows[0]?.does, {
    command: "board.connector.style",
    input: { ids: ["c1"], patch: { stroke: "solid" } },
  });
  const folded = foldedRows(bar(offer([line("c1")])));
  assert(folded.some((row) => row.id === `${CONNECTOR_SECTION_IDS.caps}.reverse`));
});

Deno.test("connector toolbar: the popover's stroke fields stand for the line's", () => {
  assertEquals(
    ["border", "borderOpacity", "borderStyle", "borderWidth", "fill"].map(connectorField),
    ["color", "opacity", "stroke", "width", null],
  );
  assertEquals(linePatch({ borderWidth: 8 }), { width: 8 });
  assertEquals(linePatch({ fill: "red" }), null);
  assertEquals(linePatch(null), null);
  for (const word of PROTOTYPE_WORDS) assertEquals(connectorField(word), null);
});

Deno.test("connector offers: follow the selection and the patches that touch it", () => {
  let selected: readonly string[] = [];
  const lines = new Map([["c1", line("c1")], ["c2", line("c2")]]);
  const offers = new ConnectorOffers({
    connectorSelection: () => selected,
    connector: (id) => lines.get(id),
  });
  const heard: number[] = [];
  const stop = offers.subscribe(() => heard.push(offers.snapshot()));
  assertEquals(offers.offer(), null);
  selected = ["c1", "gone"];
  offers.changed();
  assertEquals(offers.offer()?.connectors?.map((each) => each.id), ["c1"]);
  // A patch of another connector changes nothing; one of a selected connector does.
  offers.patched({ connectors: [{ id: "c2" }], disconnected: [] });
  assertEquals(heard.length, 1);
  lines.set("c1", line("c1", { width: 6 }));
  offers.patched({ connectors: [{ id: "c1" }], disconnected: [] });
  assertEquals(offers.offer()?.connectors?.[0]?.style, { width: 6 });
  offers.patched({ connectors: [], disconnected: ["c1"] });
  assertEquals(heard.length, 3);
  stop();
  // The source goes up when either part does, and offers both.
  const instances = {
    subscribe: () => () => {},
    snapshot: () => 1,
    toolbarOffers: () => [],
    covers: () => true,
  };
  const source = new SelectionToolbarSource(instances, offers);
  const first = source.snapshot();
  assertEquals(source.snapshot(), first);
  offers.changed();
  assert(source.snapshot() > first);
  assertEquals(source.toolbarOffers().length, 1);
  assertEquals(source.covers(), true);
});

Deno.test("connector style ports: a line style is one board.connector.style, previewed first", () => {
  const ran: ActionTarget[] = [];
  const previews: unknown[] = [];
  const styles = new BoardStyles({
    previewStyle: () => {},
    runAction: (target) => ran.push(target),
    previewLines: (ids, patch) => previews.push([ids, patch]),
    lineOnBoard: (id) => id !== "gone",
  });
  styles.previewLines(["c1"], { color: "#ABCDEF" });
  styles.previewLines(["c1"], { color: "ultraviolet" });
  styles.previewLines(["c1"], null);
  assertEquals(previews, [[["c1"], { color: "#abcdef" }], [["c1"], null], [["c1"], null]]);
  styles.restyleLines(["c1", "gone"], { color: "#abcdef" });
  styles.restyleLines(["gone"], { width: 4 });
  assertEquals(ran, [{
    command: "board.connector.style",
    input: { ids: ["c1"], patch: { color: "#abcdef" } },
  }]);
  assertEquals(styles.recentColors(), ["#abcdef"]);
});

Deno.test("cap pickers: every reference whiteboard cap at each end, drawn from its geometry and named", () => {
  const sections = bar(offer([line("c1", { startCap: "erd_many" })]));
  const start = control(sections, CONNECTOR_SECTION_IDS.caps, "start");
  const rows = "items" in start.does ? start.does.items : [];
  assertEquals(rows.map((row) => row.id), [...CONNECTOR_CAPS]);
  assertEquals(rows.find((row) => row.checked === true)?.label, "Many");
  assertEquals(new Set(rows.map((row) => row.label)).size, 16, "a name each");
  assertEquals(rows[0]?.icon, capIcon("none", "start"));
  const drawings = new Set<string>();
  for (const cap of CONNECTOR_CAPS) {
    for (const end of ["start", "end"] as const) {
      const drawing = capDrawing(cap, end);
      assert(/^[MLZ0-9 .-]+$/.test(drawing), `${cap} at the ${end} is plain path data`);
      drawings.add(drawing);
    }
  }
  assertEquals(drawings.size, 32, "every cap at each end drawn apart");
  assert(registerCapIcons() >= 0, "registering again adds nothing and never throws");
});

Deno.test("choice grid: the arrows wrap through four to a row, Home and End go to the ends", () => {
  assertEquals(gridStep("ArrowRight", 3, 16), 4);
  assertEquals(gridStep("ArrowRight", 15, 16), 0);
  assertEquals(gridStep("ArrowLeft", 0, 16), 15);
  assertEquals(gridStep("ArrowDown", 13, 16), 1);
  assertEquals(gridStep("ArrowUp", 1, 16), 13);
  assertEquals(gridStep("Home", 9, 16), 0);
  assertEquals(gridStep("End", 0, 16), 15);
  assertEquals(gridStep("Enter", 0, 16), null);
  assertEquals(gridStep("ArrowRight", 0, 0), null, "an empty grid moves nowhere");
  for (const word of PROTOTYPE_WORDS) assertEquals(gridStep(word, 0, 16), null);
});

Deno.test("connector toolbar: Add object at the end and Insert into the line put a block into one line (#45, #1901)", () => {
  const one = bar(offer([line("c1")]));
  const selection = { blocks: [], connectors: [line("c1")] };
  for (const place of ["end", "along"] as const) {
    const insert = control(one, CONNECTOR_SECTION_IDS.insert, place);
    assertEquals(insert.enabled, true);
    const action = insert.control.action;
    assert("choices" in action);
    assertEquals(
      action.choices.map((choice) => choice.id),
      ["sticky", "note", "shape", "textBlock"],
    );
    assertEquals(action.choices[0]?.inputs(selection), [{ id: "c1", kind: "sticky", place }]);
    assertEquals(
      action.choices.every((choice) => choice.command === "board.connector.insert_block"),
      true,
    );
  }
  const insert = control(one, CONNECTOR_SECTION_IDS.insert, "along");
  const action = insert.control.action;
  assert("choices" in action);
  // Two lines, or a line with a block, insert nothing and say why.
  const two = control(bar(offer([line("c1"), line("c2")])), CONNECTOR_SECTION_IDS.insert, "end");
  assertEquals(two.enabled, { reason: "Select one line" });
  assertEquals(action.choices[0]?.inputs({ blocks: [], connectors: [line("c1"), line("c2")] }), []);
  assertEquals(
    action.choices[0]?.inputs({ blocks: [sticky("s1")], connectors: [line("c1")] }),
    [],
  );
});

Deno.test("connector toolbar: the flow picker offers still, forward and backward as one change (#514)", () => {
  const sections = bar(offer([line("c1"), line("c2", { flow: "forward" })]));
  const flow = control(sections, CONNECTOR_SECTION_IDS.style, "flow");
  assertEquals(flow.state, "mixed");
  const rows = "items" in flow.does ? flow.does.items : [];
  assertEquals(rows.map((row) => row.id), ["none", "forward", "backward"]);
  assertEquals(rows.map((row) => row.label), ["Still", "Flow forward", "Flow backward"]);
  assertEquals(rows.find((row) => row.id === "backward")?.does, {
    command: "board.connector.style",
    each: [{ ids: ["c1", "c2"], patch: { flow: "backward" } }],
  });
  // One flow shared reads as that flow; no line selected disables it with a reason.
  const same = control(bar(offer([line("c1", { flow: "forward" })])), "lineStyle", "flow");
  assertEquals(same.state, "forward");
  const none = control(bar(offer([])), "lineStyle", "flow");
  assertEquals(none.enabled, { reason: "Nothing selected" });
});

Deno.test("connector toolbar: More holds a Line jumps toggle, dimmed on curved lines (#165)", () => {
  const row = (connectors: Parameters<typeof lineRows>[0]["connectors"]) =>
    lineRows({ blocks: [], connectors }).find((each) => each.id === "line.jumps");
  const off = row([line("c1")]);
  assertEquals(off?.label, "Line jumps");
  assertEquals(off?.checked, undefined);
  assertEquals(off?.does, {
    command: "board.connector.style",
    input: { ids: ["c1"], patch: { jumps: "on" } },
  });
  const on = row([line("c1", { jumps: "on" }), line("c2", { jumps: "on" })]);
  assertEquals(on?.checked, true);
  assertEquals(on?.does, {
    command: "board.connector.style",
    input: { ids: ["c1", "c2"], patch: { jumps: "off" } },
  });
  // Mixed settings turn all on; the toggle never reads a half state.
  assertEquals(row([line("c1", { jumps: "on" }), line("c2")])?.checked, undefined);
  assertEquals(row([line("c1", { shape: "curved" })])?.disabled, "Curved lines have no jumps");
  assertEquals(row([line("c1", { shape: "curved" }), line("c2")])?.disabled, undefined);
  assertEquals(row([]), undefined);
});

Deno.test("text direction: the orientation the labels share, Mixed, or none without labels", () => {
  // Lines with labels level (the default), turned, both, and an old label string.
  const level = { ...line("c1"), labels: [{ id: "l1", text: "yes", position: 0.5 }] };
  const turned = {
    ...line("c2"),
    labels: [{ id: "l1", text: "no", position: 0.3, orientation: "aligned" as const }],
  };
  const old = { ...line("c3"), label: "from before" };
  assertEquals(labelOrientation([level]), "horizontal");
  assertEquals(labelOrientation([turned]), "aligned");
  assertEquals(labelOrientation([level, turned]), "mixed");
  assertEquals(labelOrientation([old]), "horizontal", "the old string reads level");
  assertEquals(labelOrientation([line("c4")]), undefined, "a line with no label");
  assertEquals(labelOrientation([]), undefined);
  // The popover's rows follow: Text direction dimmed with its reason on a line with no label,
  // and the choice the labels share checked (#1901).
  const rows = (one: SceneConnector) => lineTextRows({ blocks: [], connectors: [one] });
  const direction = (one: SceneConnector) => rows(one).find((row) => row.id === "text.direction");
  assertEquals(direction(line("c4"))?.disabled, "Add text to the line first");
  const turnedRows = direction(turned)?.does;
  const choices = turnedRows !== undefined && "items" in turnedRows ? turnedRows.items : [];
  assertEquals(choices.filter((row) => row.checked === true).map((row) => row.id), [
    "text.direction.aligned",
  ]);
});

Deno.test("text direction: one label edit for each label not already so, as one run", () => {
  const level = {
    ...line("c1"),
    labels: [
      { id: "l1", text: "yes", position: 0.25 },
      { id: "l2", text: "then", position: 0.75, orientation: "aligned" as const },
    ],
  };
  const old = { ...line("c2"), label: "from before" };
  const selection = { blocks: [], connectors: [level, old, line("c3")] };
  assertEquals(orientationInputs(selection, "aligned"), [
    { id: "c1", label: "l1", orientation: "aligned" },
    { id: "c2", label: "label", orientation: "aligned" },
  ]);
  assertEquals(orientationInputs(selection, "horizontal"), [
    { id: "c1", label: "l2", orientation: "horizontal" },
  ]);
  assertEquals(orientationInputs({ blocks: [], connectors: [] }, "aligned"), []);
  // Hostile: a label named like a prototype is an id like any other, sent as it is.
  for (const word of PROTOTYPE_WORDS) {
    const named = { ...line("c9"), labels: [{ id: word, text: "x", position: 0.5 }] };
    assertEquals(orientationInputs({ blocks: [], connectors: [named] }, "aligned"), [
      { id: "c9", label: word, orientation: "aligned" },
    ]);
  }
});

Deno.test("text size and color: the value the labels share, Mixed, and one edit per label to change", () => {
  // Two lines: one label at 24 in red and one at the caption size; an old label string.
  const sized = {
    ...line("c1"),
    labels: [
      { id: "l1", text: "yes", position: 0.25, size: 24, color: "red" },
      { id: "l2", text: "then", position: 0.75 },
    ],
  };
  const old = { ...line("c2"), label: "from before" };
  assertEquals(labelLook([sized], "size"), "mixed");
  assertEquals(labelLook([old], "size"), "13", "the old string reads at the caption size");
  assertEquals(labelLook([old], "color"), "auto");
  assertEquals(labelLook([line("c3")], "color"), undefined, "a line with no label");
  const selection = { blocks: [], connectors: [sized, old] };
  assertEquals(labelLookInputs(selection, { size: 24 }), [
    { id: "c1", label: "l2", size: 24 },
    { id: "c2", label: "label", size: 24 },
  ]);
  assertEquals(labelLookInputs(selection, { color: "auto" }), [
    { id: "c1", label: "l1", color: "auto" },
  ]);
  // The popover's submenus: sizes offered in order, colors as swatches with the theme's first,
  // dimmed without labels (#1901).
  const submenu = (one: SceneConnector, id: string) => {
    const row = lineTextRows({ blocks: [], connectors: [one] }).find((each) => each.id === id);
    return { row, items: row !== undefined && "items" in row.does ? row.does.items : [] };
  };
  const sizes = submenu(sized, "text.size").items;
  assertEquals(sizes.map((row) => row.id), LABEL_SIZE_PRESETS.map((size) => `text.size.${size}`));
  assertEquals(sizes.filter((row) => row.checked === true), [], "the labels differ");
  const swatches = submenu(sized, "text.color").items;
  assertEquals(swatches[0]?.swatch, "auto");
  assert(
    swatches.every((row) => row.swatch === row.id.slice("text.color.".length)),
    "each drawn as its color",
  );
  assertEquals(submenu(line("c3"), "text.size").row?.disabled, "Add text to the line first");
});

Deno.test("connector toolbar: More holds a Go around blocks toggle, dimmed with no elbowed line (#522)", () => {
  const row = (connectors: Parameters<typeof lineRows>[0]["connectors"]) =>
    lineRows({ blocks: [], connectors }).find((each) => each.id === "line.avoid");
  const off = row([line("c1", { shape: "elbowed" })]);
  assertEquals(off?.label, "Go around blocks");
  assertEquals(off?.checked, undefined);
  assertEquals(off?.disabled, undefined);
  assertEquals(off?.does, {
    command: "board.connector.style",
    input: { ids: ["c1"], patch: { avoid: "on" } },
  });
  const on = row([
    line("c1", { shape: "elbowed", avoid: "on" }),
    line("c2", { shape: "elbowed", avoid: "on" }),
  ]);
  assertEquals(on?.checked, true);
  assertEquals(on?.does, {
    command: "board.connector.style",
    input: { ids: ["c1", "c2"], patch: { avoid: "off" } },
  });
  // Mixed settings turn all on; the toggle never reads a half state.
  assertEquals(
    row([line("c1", { shape: "elbowed", avoid: "on" }), line("c2")])?.checked,
    undefined,
  );
  assertEquals(
    row([line("c1", { shape: "curved" })])?.disabled,
    "Only elbowed lines go around blocks",
  );
  assertEquals(row([line("c1")])?.disabled, "Only elbowed lines go around blocks");
  assertEquals(
    row([line("c1", { shape: "curved" }), line("c2", { shape: "elbowed" })])?.disabled,
    undefined,
  );
  assertEquals(row([]), undefined);
});
