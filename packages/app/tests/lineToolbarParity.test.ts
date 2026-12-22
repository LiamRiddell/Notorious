/**
 * @module
 * The selected line's toolbar against the reference whiteboard's connector bar (#1901, ADR-0459): a
 * parity table that walks the reference whiteboard's ten controls and finds each cell with its
 * command, one test for each cell this change adds that names the exact call it runs
 * (`apps/desktop/tests/lineToolbarUndo.test.ts` runs the same calls on a real board and takes one
 * undo step each), Copy style from a dashed red elbowed line pasted onto three lines as one call,
 * and the hostile paths a person or an agent takes: a style pasted onto the wrong kind, onto locked
 * lines, from a copy that names a prototype word, before anything is copied, and a comment pinned
 * to a line.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneConnector } from "@notorious/canvas";
import { CONNECTORS_REGISTRY } from "#connectors-registry";
import {
  CONNECTOR_SECTION_IDS,
  CONNECTOR_SECTIONS,
  LINE_STYLE_POPOVER,
  lineTextRows,
  stylePatch,
} from "#connectors-page";
import { type ComposedSection, composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { commentSection } from "../src/blocks/commentSection.ts";
import { connectorMenu } from "../src/blocks/selectionMenu.ts";
import type { ActionTarget, MenuRow } from "../src/blocks/shared/contract.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import { BoardStyles } from "../src/boardStyles.ts";
import { COPIED_LINE_FIELDS, copiedLineStyle, pastedLineStyle } from "../src/lineStyleClipboard.ts";
import {
  COPY_FIRST,
  copyStyle,
  pasteStyle,
  type StyleClipboardHost,
} from "../src/styleClipboard.ts";
import { lockedSkipped } from "../src/lockSelection.ts";
import { LINE_PRESETS } from "../src/linePresets.ts";
import { LINE_SHAPES } from "@notorious/model/blocks";
import { translate } from "../src/language.ts";
import { useBoardStore } from "../src/store/boardStore.ts";

/**
 * A line from a to b with `style`, as the board draws it.
 */
function line(id: string, style?: SceneConnector["style"], locked = false): SceneConnector {
  return {
    id,
    from: "a",
    to: "b",
    label: "",
    ...(style === undefined ? {} : { style }),
    ...(locked ? { locked: true as const } : {}),
  };
}

/**
 * c1 dashed, red, elbowed with a diamond at its start, 6 wide with jumps on, and three plain
 * ones, c2 to c4. `apps/desktop/tests/lineToolbarUndo.test.ts` runs what each cell does on these
 * same lines through a board actor and takes the undo.
 */
const C1_STYLE = {
  stroke: "dashed",
  color: "red",
  shape: "elbowed",
  width: 6,
  startCap: "filled_diamond",
  jumps: "on",
} as const;
const LINES = new Map<string, SceneConnector>([
  ["c1", line("c1", C1_STYLE)],
  ["c2", line("c2")],
  ["c3", line("c3")],
  ["c4", line("c4")],
]);

/**
 * The line `id` as the board draws it.
 */
function lineOf(id: string): SceneConnector {
  const found = LINES.get(id);
  assert(found !== undefined, id);
  return found;
}

/**
 * The bar for a selection of lines.
 */
function barOf(lines: readonly SceneConnector[]): readonly ComposedSection[] {
  const offer: ToolbarOffer = {
    kind: "connector",
    sections: CONNECTOR_SECTIONS,
    blocks: [],
    connectors: lines,
  };
  return composeToolbar([offer], { editing: false, covers: true, lockedBy: () => undefined });
}

/**
 * The composed cell `section.id`.
 */
function cell(sections: readonly ComposedSection[], path: string) {
  const [section, id] = path.split(".");
  const found = sections.find((each) => each.id === section)?.controls.find((each) =>
    each.control.id === id
  );
  assert(found !== undefined, path);
  return found;
}

/**
 * The reference whiteboard's connector bar, in its order, each control with the cell that stands
 * for it, the commands that cell runs and the way it is built (measured live).
 */
const REFERENCE_BAR = [
  {
    reference: "Start arrowhead",
    cell: "lineCaps.start",
    commands: ["board.connector.style"],
  },
  { reference: "Swap line ends", cell: "lineCaps.reverse", commands: ["board.connector.reverse"] },
  { reference: "End arrowhead", cell: "lineCaps.end", commands: ["board.connector.style"] },
  {
    reference: "Line style",
    cell: "lineStroke.line",
    commands: ["board.connector.style"],
  },
  { reference: "Color", cell: "lineColor.color", commands: ["board.connector.style"] },
  {
    reference: "Add object at the end",
    cell: "lineInsert.end",
    commands: ["board.connector.insert_block"],
  },
  {
    reference: "Text",
    cell: "lineText.text",
    commands: ["app.line.label", "board.connector.label"],
  },
  // The reference whiteboard converts a line to a shape; the cut back leaves it out (fiveStars 30,
  // cutBack.md).
  { reference: "Convert to", cell: null, commands: [] },
  { reference: "Lock", cell: "lock.lock", commands: ["board.block.lock"] },
  // More is the bar's own last cell, opening the line's right-click menu.
  { reference: "More", cell: "more", commands: ["app.selection.copy_style"] },
] as const;

/**
 * Every command a cell can run, by name: its choices', or the rows of the popover it opens.
 */
function commandsOfCell(path: string, lines: readonly SceneConnector[]): string[] {
  const entry = cell(barOf(lines), path);
  const action = entry.control.action;
  const selection = { blocks: [], connectors: lines };
  const named = (rows: readonly MenuRow[]): string[] =>
    rows.flatMap((row) =>
      "items" in row.does ? named(row.does.items) : "command" in row.does ? [row.does.command] : []
    );
  if ("choices" in action) return [...new Set(action.choices.map((choice) => choice.command))];
  if ("popover" in action) return [...new Set(named(action.popover.rows(selection)))];
  if ("style" in action) return ["board.connector.style"];
  return [...new Set(entry.does && "command" in entry.does ? [entry.does.command] : [])];
}
Deno.test("parity: the reference whiteboard's ten connector controls each have a cell, with its command, on the line's bar (#1901)", () => {
  const lines = [lineOf("c1")];
  const registry = CONNECTORS_REGISTRY;
  const sections = barOf(lines);
  const found: string[] = [];
  for (const entry of REFERENCE_BAR) {
    if (entry.cell === null) {
      // Convert to is not built; no cell stands for it.
      assertEquals(entry.commands, [], entry.reference);
      continue;
    }
    if (entry.cell === "more") {
      // More is the bar's last cell and opens the line's menu, which holds the style rows.
      const rows = connectorMenu(lines, { styleCopied: true }).sections.flat();
      for (const id of ["copy-style", "paste-style", "comment", "delete", "lock"]) {
        assert(rows.some((row) => row.id === id), `More holds ${id}`);
      }
      const copy = rows.find((row) => row.id === "copy-style");
      assert(copy !== undefined && "command" in copy.does);
      assertEquals(copy.does.command, "app.selection.copy_style");
      found.push(entry.reference);
      continue;
    }
    const commands = commandsOfCell(entry.cell, lines);
    for (const name of entry.commands) {
      assert(
        commands.includes(name),
        `${entry.reference}: ${entry.cell} runs ${name}, not ${commands}`,
      );
    }
    // Every command a cell runs is one the registry holds, so each is an MCP tool as well.
    for (const name of commands) assert(registry.get(name) !== undefined, `${name} is registered`);
    found.push(entry.reference);
  }
  assertEquals(
    found.length,
    9,
    "nine of the reference whiteboard's ten have a cell; Convert to is cut back",
  );
  // The one slot order (K2): the kind's controls, text, color and line style, Comment, Lock.
  assertEquals(sections.map((section) => section.id), [
    CONNECTOR_SECTION_IDS.caps,
    CONNECTOR_SECTION_IDS.insert,
    CONNECTOR_SECTION_IDS.style,
    CONNECTOR_SECTION_IDS.text,
    CONNECTOR_SECTION_IDS.color,
    CONNECTOR_SECTION_IDS.stroke,
    "comment",
    "lock",
  ]);
  // The cells beyond the reference whiteboard's: Line type, Insert into the line, Look, Flow and
  // Comment.
  for (const extra of ["lineCaps.shape", "lineInsert.along", "lineStyle.look", "comment.comment"]) {
    cell(sections, extra);
  }
  // The comment cell pins to the line, as the line's right-click menu does.
  assertEquals(cell(sections, "comment.comment").does, {
    command: "app.comment.add",
    input: { connector: "c1" },
  });
});

Deno.test("parity: the Line style popover reads width, type, pattern, opacity and Line jumps, each one board.connector.style", () => {
  const selection = { blocks: [], connectors: [lineOf("c1"), lineOf("c2")] };
  const view = LINE_STYLE_POPOVER.open(selection);
  assert(view !== null);
  // The lines differ in each, so the popover reads Mixed for each and shows no choice pressed.
  assertEquals(JSON.parse(view.key), {
    ids: ["c1", "c2"],
    stroke: "mixed",
    width: "mixed",
    opacity: 1,
    shape: "mixed",
    jumps: "mixed",
    curved: false,
  });
  assertEquals(LINE_STYLE_POPOVER.open({ blocks: [], connectors: [] }), null);
  // Every part maps to one field of the one command; a part it does not take maps to none.
  assertEquals(stylePatch({ part: "thickness", value: 24 }), { width: 24 });
  assertEquals(stylePatch({ part: "line", value: "dotted" }), { stroke: "dotted" });
  assertEquals(stylePatch({ part: "shape", value: "curved" }), { shape: "curved" });
  assertEquals(stylePatch({ part: "opacity", value: 0.5 }), { opacity: 0.5 });
  assertEquals(stylePatch({ part: "jumps", value: true }), { jumps: "on" });
  assertEquals(stylePatch({ part: "jumps", value: false }), { jumps: "off" });
  assertEquals(stylePatch({ part: "color", value: "red" }), null);
  assertEquals(stylePatch({ part: "corners", value: 4 }), null);
  // Curved lines have no jumps, and the popover says so.
  const curved = LINE_STYLE_POPOVER.open({
    blocks: [],
    connectors: [line("c5", { shape: "curved" })],
  });
  assertEquals(JSON.parse(curved?.key ?? "{}").curved, true);
});

Deno.test("the color dot: a filled dot whose choice is one board.connector.style (#1901)", () => {
  const dot = cell(barOf([lineOf("c1"), lineOf("c2")]), "lineColor.color");
  assertEquals(dot.panel?.item.panel, "color", "a filled dot, not a ring");
  assertEquals(dot.panel?.colors, ["red", "auto"]);
  assertEquals(dot.panel?.item.opacity, null, "the opacity is the Line style popover's");
  // The popover's ports set the color as one command for every selected line.
  const ran: ActionTarget[] = [];
  const styles = new BoardStyles({
    previewStyle: () => {},
    runAction: (target) => ran.push(target),
    previewLines: () => {},
    lineOnBoard: () => true,
  });
  styles.restyleLines(["c1", "c2"], { color: "blue" });
  assertEquals(ran, [{
    command: "board.connector.style",
    input: { ids: ["c1", "c2"], patch: { color: "blue" } },
  }]);
});

Deno.test("Add object at the end: each kind is one board.connector.insert_block with place end (#1901)", () => {
  const lines = [lineOf("c2")];
  const insert = cell(barOf(lines), "lineInsert.end");
  const action = insert.control.action;
  assert("choices" in action);
  for (const choice of action.choices) {
    assertEquals(choice.command, "board.connector.insert_block");
    assertEquals(choice.inputs({ blocks: [], connectors: lines }), [
      { id: "c2", kind: choice.id, place: "end" },
    ]);
  }
  assertEquals(action.choices.map((choice) => choice.id), ["sticky", "note", "shape", "textBlock"]);
});

Deno.test("Add text: its popover adds a label for typing, and each choice is one board.connector.label run (#1901)", () => {
  const bare = [lineOf("c2")];
  const rows = lineTextRows({ blocks: [], connectors: bare });
  assertEquals(rows.map((row) => row.id), [
    "text.add",
    "text.direction",
    "text.size",
    "text.color",
  ]);
  // Add text opens a label for typing and writes nothing, so there is no undo step to take.
  const add = rows[0];
  assert(add !== undefined && "command" in add.does);
  assertEquals(add.does, { command: "app.line.label", input: { add: true } });
  assertEquals(CONNECTORS_REGISTRY.get("app.line.label")?.kind, "view");
  // Direction, size and color wait for a label, and say so.
  for (const row of rows.slice(1)) assertEquals(row.disabled, "Add text to the line first");
  // With a label, each choice is one board.connector.label for it, run together.
  const labeled = { ...lineOf("c2"), labels: [{ id: "l1", text: "yes", position: 0.5 }] };
  const live = lineTextRows({ blocks: [], connectors: [labeled] });
  const only = (id: string, choice: string) => {
    const row = live.find((each) => each.id === id);
    const item = row !== undefined && "items" in row.does
      ? row.does.items.find((each) => each.id === choice)
      : undefined;
    assert(item !== undefined, choice);
    return item.does;
  };
  assertEquals(only("text.direction", "text.direction.aligned"), {
    command: "board.connector.label",
    each: [{ id: "c2", label: "l1", orientation: "aligned" }],
  });
  assertEquals(only("text.size", "text.size.24"), {
    command: "board.connector.label",
    each: [{ id: "c2", label: "l1", size: 24 }],
  });
  assertEquals(only("text.color", "text.color.red"), {
    command: "board.connector.label",
    each: [{ id: "c2", label: "l1", color: "red" }],
  });
  // The choice a label already holds runs nothing.
  assertEquals(only("text.size", "text.size.13"), { command: "board.connector.label", each: [] });
});

Deno.test("Comment: one line's bar offers it, pinned to the line (#1901)", () => {
  const one = commentSection([], [{ id: "c1" }]);
  assert(one !== null);
  assertEquals(one.controls[0]?.does, { command: "app.comment.add", input: { connector: "c1" } });
  // None for no line or several lines, as a comment pins to one place.
  assertEquals(commentSection([], []), null);
  assertEquals(commentSection([], [{ id: "c1" }, { id: "c2" }]), null);
  // The command takes a line and refuses a bad id by name: `packages/plugin-comments/tests/`.
});

/**
 * A style host over the lines: the lines selected now, the notices said, and how a paste is run.
 */
function lineHost(selected: string[], lines: ReadonlyMap<string, SceneConnector> = LINES) {
  const said: string[] = [];
  const notified: string[] = [];
  const pastes: { ids: readonly string[]; patch: Readonly<Record<string, unknown>> }[] = [];
  const host: StyleClipboardHost = {
    selection: [],
    connectorSelection: selected,
    connector: (id) => lines.get(id),
    block: () => undefined,
    lockedBy: () => undefined,
    paste: () => {
      throw new Error("a line style never pastes onto blocks");
    },
    pasteLines: (ids, patch) => void pastes.push({ ids: [...ids], patch }),
    say: (message) => void said.push(messageText(message)),
    notify: (message) => void notified.push(message),
  };
  return { host, said, notified, pastes };
}

Deno.test("Copy style from a dashed red elbowed line pastes onto three lines as one board.connector.style (#1901)", () => {
  useBoardStore.setState({ styleClipboard: null });
  assert(copyStyle(lineHost(["c1"]).host));
  const kept = useBoardStore.getState().styleClipboard;
  assertEquals(kept?.kind, "connector");
  assertEquals(Object.keys(kept?.style ?? {}), [...COPIED_LINE_FIELDS]);
  const onto = lineHost(["c2", "c3", "c4"]);
  assert(pasteStyle(onto.host));
  // One call for all three lines, so one command, one change and one undo step; the run on a board
  // is `apps/desktop/tests/lineToolbarUndo.test.ts`.
  assertEquals(onto.pastes, [{
    ids: ["c2", "c3", "c4"],
    patch: {
      color: "red",
      width: 6,
      stroke: "dashed",
      startCap: "filled_diamond",
      endCap: "stealth",
      shape: "elbowed",
      jumps: "on",
      opacity: 1,
    },
  }]);
  assertEquals(onto.notified, []);
  useBoardStore.setState({ styleClipboard: null });
});

Deno.test("Copy style and Paste style: the menu rows and the keys run the same two commands (#1901)", () => {
  const rows = connectorMenu([lineOf("c1")], { styleCopied: true }).sections.flat();
  const copy = rows.find((row) => row.id === "copy-style");
  const paste = rows.find((row) => row.id === "paste-style");
  assertEquals(copy?.does, { command: "app.selection.copy_style", input: {} });
  assertEquals(paste?.does, { command: "app.selection.paste_style", input: {} });
  assertEquals([copy?.kbd, paste?.kbd], ["Ctrl Alt C", "Ctrl Alt V"]);
  const keys = (name: string) =>
    CONNECTORS_REGISTRY.get(name)?.keys?.map((binding) => [binding.keys, binding.when]);
  assertEquals(keys("app.selection.copy_style"), [["Ctrl+Alt+C", "selection"]]);
  assertEquals(keys("app.selection.paste_style"), [["Ctrl+Alt+V", "selection"]]);
});

Deno.test("hostile: a line style pasted before a copy, onto blocks, from a block's copy, or onto locked lines", () => {
  useBoardStore.setState({ styleClipboard: null });
  // Before anything is copied, Paste style says so and changes nothing.
  const first = lineHost(["c2"]);
  assertFalse(pasteStyle(first.host));
  assertEquals(first.notified, [COPY_FIRST]);
  assertEquals(first.pastes, []);
  // A line style does not paste onto blocks: with only blocks selected it says so.
  assert(copyStyle(lineHost(["c1"]).host));
  const blocks = lineHost([]);
  assertFalse(pasteStyle({ ...blocks.host, selection: ["a"] }));
  assertEquals(blocks.notified, [translate("styleClipboard.notForBlocks")]);
  // A block's style does not paste onto lines.
  useBoardStore.getState().keepStyle({ kind: "sticky", style: { fill: "red" } });
  const lines = lineHost(["c2"]);
  assertFalse(pasteStyle(lines.host));
  assertEquals(lines.notified, [translate("styleClipboard.notForLines")]);
  assertEquals(lines.pastes, []);
  // Locked lines are left alone, and say so.
  useBoardStore.getState().keepStyle({ kind: "connector", style: copiedLineStyle(undefined) });
  const locks = new Map(LINES).set("c3", line("c3", undefined, true));
  const every = new Map(locks).set("c2", line("c2", undefined, true));
  const allLocked = lineHost(["c2", "c3"], every);
  assertFalse(pasteStyle(allLocked.host));
  assertEquals(allLocked.said, [lockedSkipped()]);
  assertEquals(allLocked.pastes, []);
  const someLocked = lineHost(["c2", "c3"], locks);
  assert(pasteStyle(someLocked.host));
  assertEquals(someLocked.pastes.map((paste) => paste.ids), [["c2"]]);
  assertEquals(someLocked.notified, [lockedSkipped()]);
  // Nothing is selected: nothing happens, and nothing is said.
  const none = lineHost([]);
  assertFalse(pasteStyle(none.host));
  assertFalse(copyStyle(none.host));
  assertEquals(none.notified, []);
  // A line the board no longer holds is not copied.
  assertFalse(copyStyle(lineHost(["gone"]).host));
  useBoardStore.setState({ styleClipboard: null });
});

Deno.test("hostile: a kept line style names only the fields this build pastes, as text or numbers", () => {
  const hostile = JSON.parse(
    '{"__proto__":{"width":4},"constructor":"x","width":9,"color":{"a":1},"stroke":"dashed",' +
      '"shape":null,"opacity":1e999,"flow":"forward","avoid":"on","jumps":"on"}',
  );
  assertEquals(pastedLineStyle(hostile), { width: 9, stroke: "dashed", jumps: "on" });
  assertEquals(pastedLineStyle({}), {});
  for (const word of PROTOTYPE_WORDS) assertEquals(pastedLineStyle({ [word]: "x" }), {});
  // A copy reads every field with its default where the line sets none, flow and avoid never.
  assertEquals(copiedLineStyle(undefined), {
    color: "auto",
    width: 2,
    stroke: "solid",
    startCap: "none",
    endCap: "stealth",
    shape: "straight",
    jumps: "off",
    opacity: 1,
  });
  const set = copiedLineStyle({ flow: "forward", avoid: "on" });
  assertEquals(Object.keys(set).includes("flow") || Object.keys(set).includes("avoid"), false);
});

Deno.test("line toolbar: the bar, the right-click menu and the flyout offer the same line types in the same order (#1829)", () => {
  const lines = [line("c1")];
  const control = cell(barOf(lines), `${CONNECTOR_SECTION_IDS.caps}.shape`).control;
  assert("choices" in control.action);
  const bar = control.action.choices.map((choice) => choice.id);
  const rows = connectorMenu(lines, { styleCopied: true }).sections.flat();
  const type = rows.find((row) => row.id === "line-type");
  assert(type !== undefined && "items" in type.does);
  const menu = type.does.items.map((row) => row.id.replace("shape.", ""));
  // The flyout lists presets, each with a shape: the shapes in the order they first appear.
  const flyout = [...new Set(LINE_PRESETS.map((preset) => preset.style.shape))];
  assertEquals(bar, [...LINE_SHAPES]);
  assertEquals(menu, [...LINE_SHAPES]);
  assertEquals(flyout, [...LINE_SHAPES]);
});
