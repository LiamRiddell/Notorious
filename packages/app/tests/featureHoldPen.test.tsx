/**
 * @module
 * The pen and image rows the MVP holds back (ADR-0421, docs/mvp.md section 8, #1787), on the page:
 * with the core's snapshot holding them, the pen editor's Pressure row, image Match size and the
 * Align menu's Match size are absent from the registry, the palette, the keys, the shortcuts sheet,
 * the Align menu and the pen's editor, while the rows beside them stay. A snapshot that holds
 * nothing (the developer switch) brings each back. Hostile names hold and open nothing.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { featureOf, featureOfCommand, FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { commandIsShown } from "../src/blocks/pluginRows.ts";
import { KindInstances } from "../src/blocks/kindInstances.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { DEFAULT_PEN_PRESETS, type PenPresets } from "@notorious/protocol";
import { DONE_ROW, editorSections, PRESSURE_ROW } from "../src/blocks/shared/penPresets.ts";
import { paletteRows } from "../src/commandPalette.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";

/**
 * The held rows and the commands each owns.
 */
const ROWS: Readonly<Record<string, readonly string[]>> = {
  "drawings.penPressure": ["app.pen.pressure.set"],
  "images.matchSize": ["board.image.match_size"],
  "arranging.matchSize": ["board.block.match_size"],
};

/**
 * Runs `body` with every plugin on and every feature held back (`held`), or none, as the shipped
 * core says and as a development run does.
 */
function withFeatures(held: boolean, body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: held ? FEATURES.map((feature) => feature.id) : [] },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * A shape, unlocked, at the origin.
 */
function shape(id: string): SceneBlock {
  return {
    id,
    kind: "shape",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * Every string a value holds under an `id`, `value` or `command` key, at any depth.
 */
function names(value: unknown, seen = new Set<object>()): string[] {
  if (typeof value !== "object" || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([key, field]) =>
    (key === "id" || key === "value" || key === "command") && typeof field === "string"
      ? [field]
      : names(field, seen)
  );
}

/**
 * What two selected shapes' toolbar offers now: every id and command it holds, the Align menu's choices too.
 */
function toolbar(): string[] {
  const blocks = [shape("a"), shape("b")];
  const frames: (() => void)[] = [];
  const instances = new KindInstances({
    selection: () => blocks.map((one) => one.id),
    block: (id) => blocks.find((one) => one.id === id),
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
    later: (callback) => {
      frames.push(callback);
      return () => {};
    },
  });
  instances.selectionChanged();
  for (const callback of frames.splice(0)) callback();
  const composed = composeToolbar(instances.toolbarOffers(), {
    editing: false,
    covers: instances.covers(),
    lockedBy: () => undefined,
  });
  instances.close();
  return names(composed);
}

Deno.test("the table holds each row as its own entry, every one a one line revert", () => {
  for (const [id, commands] of Object.entries(ROWS)) {
    const row = featureOf(id);
    assertEquals(row?.commands, commands, id);
    assertEquals(row?.release, "unreleased", id);
    for (const name of commands) assertEquals(featureOfCommand(name)?.id, id, name);
  }
});

/**
 * The default presets with the pressure switch on, as a device that has it on holds them.
 */
const DEFAULT_PEN_PRESETS_WITH_PRESSURE: PenPresets = { ...DEFAULT_PEN_PRESETS, pressure: true };

/**
 * The pen editor's rows (ids) for the pen's first preset, as the flyout draws them now.
 */
function editorRows(): string[] {
  const view = {
    presets: DEFAULT_PEN_PRESETS_WITH_PRESSURE,
    tool: "pen" as const,
    theme: "light" as const,
  };
  return names(editorSections(view, 0));
}

Deno.test("open, the commands are shown, the Align menu has Match size and the pen editor has Pressure", () => {
  withFeatures(false, () => {
    for (const commands of Object.values(ROWS)) {
      for (const name of commands) assert(commandIsShown(name), `${name} shown`);
    }
    const open = toolbar();
    for (const id of ["match.width", "match.height", "match.both", "board.block.match_size"]) {
      assert(open.includes(id), `${id} is in the Align menu while open`);
    }
    assert(editorRows().includes(PRESSURE_ROW), "the pen editor has Pressure while open");
  });
});

Deno.test("held, no command is shown, in the palette, bound or on the sheet, and the rest stays", () => {
  withFeatures(true, () => {
    const palette = paletteRows(PAGE_REGISTRY, () => true, "windows").map((row) => row.name);
    const bound = PAGE_REGISTRY.bindings().map((one) => one.command);
    const sheet = sheetRows().map((row) => row.id.split(":")[0]);
    const held = toolbar();
    for (const [id, commands] of Object.entries(ROWS)) {
      for (const name of commands) {
        assertEquals(PAGE_REGISTRY.get(name), undefined, `${id}: ${name} registered`);
        assertFalse(commandIsShown(name), `${id}: ${name} shown`);
        assertFalse(palette.includes(name), `${id}: ${name} in the palette`);
        assertFalse(bound.includes(name), `${id}: ${name} bound`);
        assertFalse(sheet.includes(name), `${id}: ${name} on the sheet`);
        assertFalse(held.includes(name), `${id}: ${name} in the Align menu`);
      }
    }
    for (const id of ["match.width", "match.height", "match.both"]) {
      assertFalse(held.includes(id), `${id} is not in the Align menu`);
    }
    // Positive controls: the Align menu still has its other choices, the pen editor still has
    // Done, and the keys are not empty, so the checks above could have failed.
    assert(held.includes("align"), "the Align control stays");
    assert(held.includes("tidy"), "Tidy up stays beside Match size");
    const rows = editorRows();
    assertFalse(rows.includes(PRESSURE_ROW), "the pen editor has no Pressure row");
    assert(rows.includes(DONE_ROW), "Done stays in the pen editor");
    assert(bound.length > 0, "the keys are not empty");
  });
});

Deno.test("hostile names hold nothing and open nothing while the rows are held", () => {
  withFeatures(true, () => {
    for (
      const name of [
        "__proto__",
        "constructor",
        "toString",
        "app.pen.pressure.set ",
        "App.Pen.Pressure.Set",
      ]
    ) {
      assertEquals(featureOfCommand(name), undefined, name);
      assert(commandIsShown(name), name);
    }
    // The tool's own spelling finds the row, so an agent's call by it is held as well.
    assertEquals(featureOfCommand("app_pen_pressure_set")?.id, "drawings.penPressure");
    assertEquals(featureOfCommand("board_image_match_size")?.id, "images.matchSize");
    assertEquals(featureOfCommand("board_block_match_size")?.id, "arranging.matchSize");
  });
});
