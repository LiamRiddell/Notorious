/**
 * @module
 * The rows every kind shares that the MVP holds back (ADR-0421, docs/mvp.md section 8, #1787), on
 * the page: with the core's snapshot holding them, Reset default style, Select similar, Save style
 * as preset, Style presets (Apply preset), Layout and Flip are absent from the registry, the palette,
 * the keys, the shortcuts sheet, the block menu and the toolbar, while the rows next to them stay.
 * A snapshot that holds nothing (the developer switch) brings each back. Hostile names hold and
 * open nothing.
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
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { paletteRows } from "../src/commandPalette.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";

/**
 * The held rows and the commands each owns.
 */
const ROWS: Readonly<Record<string, readonly string[]>> = {
  "canvas.resetDefaultStyle": ["app.style.reset_default"],
  "canvas.selectSimilar": ["board.selection.similar"],
  "templates.saveStylePreset": ["app.selection.save_style_preset"],
  "templates.stylePresets": ["app.selection.apply_style_preset"],
  "arranging.layout": ["board.block.layout"],
  "arranging.flip": ["app.selection.flip", "board.block.flip"],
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
 * What two selected shapes offer now: the menu's and the toolbar's ids and commands.
 */
function surfaces(): { readonly menu: string[]; readonly toolbar: string[] } {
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
  const toolbar = composeToolbar(instances.toolbarOffers(), {
    editing: false,
    covers: instances.covers(),
    lockedBy: () => undefined,
  });
  const menu = selectionMenu(instances.menuRows(), blocks, {
    lockedBy: () => undefined,
    covers: true,
    connectors: 0,
    presets: [{ id: "p1", name: "Calm" }],
  });
  instances.close();
  return { menu: names(menu), toolbar: names(toolbar) };
}

Deno.test("the table holds each row as its own entry, every one a one line revert", () => {
  for (const [id, commands] of Object.entries(ROWS)) {
    const row = featureOf(id);
    assertEquals(row?.commands, commands, id);
    assertEquals(row?.release, "unreleased", id);
    for (const name of commands) assertEquals(featureOfCommand(name)?.id, id, name);
  }
});

Deno.test("held, no row's command is registered, shown, in the palette, bound or on the sheet", () => {
  withFeatures(false, () => {
    for (const commands of Object.values(ROWS)) {
      for (const name of commands) assert(PAGE_REGISTRY.get(name) !== undefined, `${name} open`);
    }
    assert(
      paletteRows(PAGE_REGISTRY, () => true, "windows").some((row) =>
        row.name === "app.style.reset_default"
      ),
      "Reset default style is in the palette while open",
    );
    // Controls for the held checks below: open, Shift+H and Shift+V are bound and on the sheet.
    const flipKeys = PAGE_REGISTRY.bindings().filter((one) => one.command === "app.selection.flip");
    assert(flipKeys.length >= 2, "Flip has its keys while open (Shift+H, Shift+V)");
    assert(
      sheetRows().some((row) => row.id.startsWith("app.selection.flip:")),
      "Flip is on the sheet",
    );
  });
  withFeatures(true, () => {
    const palette = paletteRows(PAGE_REGISTRY, () => true, "windows").map((row) => row.name);
    const bound = PAGE_REGISTRY.bindings().map((one) => one.command);
    const sheet = sheetRows().map((row) => row.id.split(":")[0]);
    for (const [id, commands] of Object.entries(ROWS)) {
      for (const name of commands) {
        assertEquals(PAGE_REGISTRY.get(name), undefined, `${id}: ${name} registered`);
        assertFalse(commandIsShown(name), `${id}: ${name} shown`);
        assertFalse(palette.includes(name), `${id}: ${name} in the palette`);
        assertFalse(bound.includes(name), `${id}: ${name} bound`);
        assertFalse(sheet.includes(name), `${id}: ${name} on the sheet`);
      }
    }
    // The rows beside them stay.
    assert(PAGE_REGISTRY.get("app.selection.copy_style") !== undefined, "Copy style stays");
    assert(PAGE_REGISTRY.get("board.block.move") !== undefined, "Move stays registered");
    assert(palette.includes("app.selection.paste_style"), "Paste style stays");
  });
});

Deno.test("held, the block menu and the toolbar offer none of the rows and keep the ones beside them", () => {
  withFeatures(false, () => {
    const open = surfaces();
    for (const id of ["flip", "flip-horizontal", "save-style-preset", "apply-preset"]) {
      assert(open.menu.includes(id), `${id} is in the menu while open`);
    }
    assert(open.toolbar.includes("board.block.layout"), "Layout is on the toolbar while open");
    assert(open.toolbar.includes("layout"), "the Layout control is on the toolbar while open");
  });
  withFeatures(true, () => {
    const held = surfaces();
    for (
      const id of [
        "flip",
        "flip-horizontal",
        "flip-vertical",
        "save-style-preset",
        "apply-preset",
        "apply-preset-p1",
        "reset-default-style",
      ]
    ) {
      assertFalse(held.menu.includes(id), `${id} is in the menu`);
    }
    for (const name of Object.values(ROWS).flat()) {
      assertFalse(held.menu.includes(name) || held.toolbar.includes(name), `${name} offered`);
    }
    // The control itself goes too: no empty Layout button is left on the bar.
    assertFalse(held.toolbar.includes("layout"), "no Layout control is drawn");
    assert(held.toolbar.includes("align"), "Align stays beside it");
    assert(held.menu.includes("copy-style") && held.menu.includes("duplicate"), "the rest stays");
  });
});

Deno.test("hostile names hold nothing and open nothing while the rows are held", () => {
  withFeatures(true, () => {
    for (
      const name of [
        "__proto__",
        "constructor",
        "toString",
        "board.block.flip ",
        "Board.Block.Flip",
      ]
    ) {
      assertEquals(featureOfCommand(name), undefined, name);
      assert(commandIsShown(name), name);
    }
    // The tool's own spelling finds the row, so an agent's call by it is held as well.
    assertEquals(featureOfCommand("board_block_flip")?.id, "arranging.flip");
    assertEquals(featureOfCommand("board_selection_similar")?.id, "canvas.selectSimilar");
  });
});
