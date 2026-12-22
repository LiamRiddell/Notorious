/**
 * @module
 * How the page composes a kind's menu and toggle controls (#179), shown with a frame's: a menu
 * naming the state every selected block shares, Mixed over two; a control held by someone else
 * dimmed, naming them, and acting on the rest when only some are held; a menu folding into More as
 * a submenu of its choices, its cell as wide as its longest name; and the registry's checks on
 * menu controls (no choices, a choice twice, the same section declared unlike by two kinds,
 * prototype words as choice ids). The frame's own sections are the frames plugin's
 * (`packages/plugin-frames`); the sections here are shaped like them.
 */
import { STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { BLOCK_VIEWS } from "../src/blocks/registry.ts";
import {
  choiceCellWidth,
  type ComposedSection,
  composeToolbar,
  controlWidth,
  foldedRows,
  TOOLBAR_METRICS,
} from "../src/blocks/selectionToolbar.ts";
import type {
  BlockKindView,
  ControlChoice,
  MenuRow,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
} from "../src/blocks/shared/contract.ts";
import { registerSections } from "../src/blocks/toolbarRegistry.ts";

/**
 * A block of the test kind with its defaults filled in.
 */
function block(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 720,
    h: 460,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * The format every selected block shares, or `mixed`.
 */
function formatState(selection: SelectionView): string | undefined {
  const [first, ...rest] = selection.blocks;
  if (first === undefined) return undefined;
  const format = first.preset ?? "custom";
  return rest.every((each) => (each.preset ?? "custom") === format) ? format : "mixed";
}

/**
 * Nine short choices, as a frame's presets are.
 */
const CHOICES: readonly ControlChoice[] = Object.freeze(
  ["custom", "a4", "letter", "ratio_16_9", "ratio_4_3", "ratio_1_1", "mobile", "tablet", "desktop"]
    .map((id): ControlChoice => ({
      id,
      label: id.replace("ratio_", "").replace("_", ":"),
      command: "board.frame.preset",
      inputs: (selection: SelectionView) =>
        selection.blocks.map((each) => ({ id: each.id, preset: id })),
    })),
);

/**
 * A menu naming the shared format.
 */
const FORMAT_CONTROL: ToolbarControl = Object.freeze({
  id: "format",
  kind: "menu",
  label: "Format",
  icon: "frame",
  action: Object.freeze({ choices: CHOICES }),
  state: formatState,
  enabled: () => true,
});

/**
 * A menu section, as a frame's format is.
 */
const FORMAT: ToolbarSection = Object.freeze({
  id: "test.format",
  order: 40,
  priority: 35,
  group: "shape",
  mode: "block",
  controls: Object.freeze([FORMAT_CONTROL]),
});

/**
 * The ids of every selected block, in one input.
 */
function idsInput(selection: SelectionView): readonly { readonly ids: readonly string[] }[] {
  const ids = selection.blocks.map((each) => each.id);
  return ids.length === 0 ? [] : [{ ids }];
}

/**
 * A toggle hiding what the blocks hold, or showing it once every one hides it.
 */
const HIDE_CONTROL: ToolbarControl = Object.freeze({
  id: "hide",
  kind: "toggle",
  label: "Hide contents",
  icon: "eye-off",
  action: Object.freeze({
    command: "board.frame.hide",
    inputs: idsInput,
    whenOn: Object.freeze({ command: "board.frame.show", inputs: idsInput }),
  }),
  state: (selection: SelectionView) =>
    selection.blocks.length === 0
      ? undefined
      : selection.blocks.every((each) => each.contentHidden === true),
  enabled: () => true,
});

/**
 * A toggle section, as a frame's Hide contents is.
 */
const CONTENT: ToolbarSection = Object.freeze({
  id: "test.content",
  order: 41,
  priority: 22,
  group: "contents",
  mode: "block",
  controls: Object.freeze([HIDE_CONTROL]),
});

/**
 * The test sections composed for `blocks`, `held` naming who holds each.
 */
function composed(
  blocks: readonly SceneBlock[],
  held: (id: string) => string | undefined = () => undefined,
): readonly ComposedSection[] {
  return composeToolbar([{ kind: "sticky", sections: [FORMAT, CONTENT], blocks }], {
    editing: false,
    covers: true,
    lockedBy: held,
  });
}

/**
 * The composed section of `id`.
 */
function sectionOf(sections: readonly ComposedSection[], id: string): ComposedSection {
  const found = sections.find((section) => section.id === id);
  assert(found !== undefined, `no section ${id}`);
  return found;
}

/**
 * The rows a composed menu control opens.
 */
function rowsOf(section: ComposedSection): readonly MenuRow[] {
  const does = section.controls[0]?.does;
  assert(does !== undefined && "items" in does, `${section.id} opens no rows`);
  return does.items;
}

Deno.test("menu controls: the menu names the shared state, Mixed over two, one change per choice", () => {
  const one = sectionOf(composed([block("f")]), "test.format");
  assertEquals(one.controls[0]?.state, "custom");
  assertEquals(rowsOf(one).filter((row) => row.checked === true).map((row) => row.id), ["custom"]);
  const two = sectionOf(composed([block("f", { preset: "a4" }), block("g")]), "test.format");
  assertEquals(two.controls[0]?.state, "mixed");
  const a4 = rowsOf(two).find((row) => row.id === "a4");
  assertEquals(a4?.checked, undefined, "nothing is checked over two states");
  assertEquals(a4?.does, {
    command: "board.frame.preset",
    each: [{ id: "f", preset: "a4" }, { id: "g", preset: "a4" }],
  });
});

Deno.test("menu controls: blocks someone else holds dim every control, naming them", () => {
  const sections = composed([block("f"), block("g")], () => "Ada");
  for (const id of ["test.format", "test.content"]) {
    assertEquals(sectionOf(sections, id).controls[0]?.enabled, { reason: "Held by Ada" }, id);
  }
  // One of two held: the controls act on the other (#83).
  const partly = composed([block("f"), block("g")], (id) => id === "g" ? "Ada" : undefined);
  const hide = sectionOf(partly, "test.content").controls[0];
  assertEquals(hide?.enabled, true);
  assertEquals(hide?.does, { command: "board.frame.hide", each: [{ ids: ["f"] }] });
});

Deno.test("menu controls: a menu folds into More as a submenu of its choices", () => {
  const rows = foldedRows([sectionOf(composed([block("f")]), "test.format")]);
  assertEquals(rows.map((row) => [row.id, row.label]), [["test.format.format", "Format"]]);
  const does = rows[0]?.does;
  assert(does !== undefined && "items" in does);
  assertEquals(does.items.length, 9);
  const [format] = FORMAT.controls;
  assert(format !== undefined);
  // The cell names the choice, as wide as its longest name, under the typeface cell (#1319).
  assertEquals(controlWidth(format), choiceCellWidth(format.label, CHOICES));
  assert(controlWidth(format) < TOOLBAR_METRICS.font);
});

/**
 * A view of a test kind offering `sections`.
 */
function offering(
  sections: readonly ToolbarSection[],
  kind: BlockKindView = STICKY_VIEW,
): BlockKindView {
  return { ...kind, toolbar: sections };
}

Deno.test("toolbar registry: a menu control needs choices, each id once", () => {
  const [format] = FORMAT.controls;
  assert(format !== undefined && "choices" in format.action);
  const none = { ...FORMAT, controls: [{ ...format, action: { choices: [] } }] };
  assertThrows(() => registerSections([offering([none])]), Error, "has no choices");
  const twice = {
    ...FORMAT,
    controls: [{ ...format, action: { choices: [...CHOICES, ...CHOICES] } }],
  };
  assertThrows(() => registerSections([offering([twice])]), Error, "has no choices");
  // Two kinds offering the menu with other choices declare it unlike.
  const fewer = { ...FORMAT, controls: [{ ...format, action: { choices: CHOICES.slice(1) } }] };
  assertThrows(
    () => registerSections([offering([FORMAT], BLOCK_VIEWS.note), offering([fewer])]),
    Error,
    "unlike the note",
  );
  // A toggle's command while on is part of its shape too.
  const [hide] = CONTENT.controls;
  assert(hide !== undefined && "command" in hide.action);
  const other = {
    ...CONTENT,
    controls: [{ ...hide, action: { ...hide.action, whenOn: undefined } }],
  };
  assertThrows(
    () => registerSections([offering([CONTENT], BLOCK_VIEWS.note), offering([other])]),
    Error,
    "unlike the note",
  );
});

Deno.test("toolbar registry: prototype words as choice ids stay ids", async () => {
  await expectPrototypeUntouched(() => {
    const [format] = FORMAT.controls;
    assert(format !== undefined && "choices" in format.action);
    const [first] = CHOICES;
    assert(first !== undefined);
    const choices = PROTOTYPE_WORDS.map((word) => ({ ...first, id: word, label: word }));
    const section = { ...FORMAT, controls: [{ ...format, action: { choices } }] };
    registerSections([offering([section])]);
    const [made] = composeToolbar(
      [{ kind: "sticky", sections: [section], blocks: [block("f")] }],
      { editing: false, covers: true, lockedBy: () => undefined },
    );
    assert(made !== undefined);
    assertEquals(rowsOf(made).map((row) => row.id), [...PROTOTYPE_WORDS]);
  });
});
