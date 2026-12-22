/**
 * @module
 * The frame rows the MVP holds back (ADR-0421, docs/mvp.md section 8, #1787), on the page: with the
 * core's snapshot holding them, Clip contents, Fit to contents and Select contents are absent from
 * the registry, the palette, the keys, the shortcuts sheet and a frame's toolbar, while the
 * controls beside them stay. A snapshot that holds nothing (the developer switch) brings each
 * back. Hostile names hold and open nothing.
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
import { paletteRows } from "../src/commandPalette.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";

/**
 * The held rows and the commands each owns.
 */
const ROWS: Readonly<Record<string, readonly string[]>> = {
  "frames.clipContents": ["board.frame.clip"],
  "frames.fitToContents": ["board.frame.fit"],
  "canvas.selectContents": ["app.selection.contents"],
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
 * A frame, unlocked, at the origin.
 */
function frame(id: string, kind = "frame"): SceneBlock {
  return {
    id,
    kind,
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
 * What two selected blocks of one kind offer now: every id and command on the toolbar and in the
 * menu's own rows.
 */
function offered(kind: string): { readonly bar: string[]; readonly menu: string[] } {
  const blocks = [frame("a", kind), frame("b", kind)];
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
  const menu = names(instances.menuRows());
  instances.close();
  return { bar: names(composed), menu };
}

/**
 * What a selected frame's toolbar offers now: every id and command it holds.
 */
function toolbar(): string[] {
  return offered("frame").bar;
}

Deno.test("the table holds each row as its own entry, every one a one line revert", () => {
  for (const [id, commands] of Object.entries(ROWS)) {
    const row = featureOf(id);
    assertEquals(row?.commands, commands, id);
    assertEquals(row?.release, "unreleased", id);
    for (const name of commands) assertEquals(featureOfCommand(name)?.id, id, name);
  }
});

Deno.test("open, the commands are shown and a frame's toolbar has the controls", () => {
  withFeatures(false, () => {
    for (const commands of Object.values(ROWS)) {
      for (const name of commands) assert(commandIsShown(name), `${name} shown`);
    }
    assert(
      paletteRows(PAGE_REGISTRY, () => true, "windows").some((row) =>
        row.name === "app.selection.contents"
      ),
      "Select contents is in the palette while open",
    );
    const open = toolbar();
    for (const id of ["board.frame.clip", "board.frame.fit", "app.selection.contents"]) {
      assert(open.includes(id), `${id} is on the toolbar while open`);
    }
    // The group's Select contents button and Select members row run the same command.
    const group = offered("group");
    assert(group.bar.includes("app.selection.contents"), "the group's button is there while open");
    assert(group.menu.includes("app.selection.contents"), "the group's row is there while open");
  });
});

Deno.test("held, no command is registered, shown, bound or on the bar, and the rest stays", () => {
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
        assertFalse(held.includes(name), `${id}: ${name} on the toolbar`);
      }
    }
    // Positive controls: the toolbar still has the frame's other controls, and the keys are not
    // empty, so the checks above could have failed.
    assert(held.length > 0, "the frame's toolbar is not empty");
    assert(held.includes("hide"), "Hide contents stays beside them");
    assert(bound.length > 0, "the keys are not empty");
  });
});

Deno.test("held, a group's Select contents and Select members go with the command", () => {
  withFeatures(true, () => {
    const group = offered("group");
    assertFalse(group.bar.includes("app.selection.contents"), "the group's button is held");
    assertFalse(group.menu.includes("app.selection.contents"), "the group's row is held");
    // Positive controls: Ungroup and Enter group are still offered, so the check could fail.
    assert(group.menu.includes("app.selection.ungroup"), "Ungroup stays in the menu");
    assert(group.menu.includes("app.selection.enter_group"), "Enter group stays in the menu");
    assert(group.bar.includes("app.selection.ungroup"), "Ungroup stays on the bar");
  });
});

Deno.test("hostile names hold nothing and open nothing while the rows are held", () => {
  withFeatures(true, () => {
    for (
      const name of [
        "__proto__",
        "constructor",
        "toString",
        "board.frame.clip ",
        "Board.Frame.Clip",
      ]
    ) {
      assertEquals(featureOfCommand(name), undefined, name);
      assert(commandIsShown(name), name);
    }
    // The tool's own spelling finds the row, so an agent's call by it is held as well.
    assertEquals(featureOfCommand("board_frame_fit")?.id, "frames.fitToContents");
    assertEquals(featureOfCommand("board_frame_clip")?.id, "frames.clipContents");
  });
});
