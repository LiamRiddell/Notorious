/**
 * @module
 * The rows a person sees follow the plugins (#1560, ADR-0357): with every optional plugin off, no
 * right-click row, toolbar control, add prompt entry, insert list row, rail flyout choice or title
 * bar row names a hidden kind or runs a hidden plugin's command; turning a plugin on brings its rows
 * back at once and turning it off takes them away, with no reload; the answers are kept per plugin
 * version, so a list asked for again is the same array; and hostile rows are judged, never run.
 */
import "#every-plugin-model";
import "#sticky-page";
import "./frameStandIns.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { PLUGIN_IDS, pluginOfCommand, pluginOfKind } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { applyPagePlugins, PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { boardMenu } from "../src/blocks/boardMenu.ts";
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import type { ActionTarget, MenuRow } from "../src/blocks/shared/contract.ts";
import { SWITCH_TYPE_SECTION } from "../src/blocks/shared/switchType.ts";
import {
  commandIsShown,
  composedControlIsShown,
  controlIsShown,
  kindIsShown,
  shownMenuSections,
  shownRows,
  shownSections,
  shownSlots,
} from "../src/blocks/pluginRows.ts";
import { moreEntries, quickAdds } from "../src/boardPrompt.tsx";
import { dropKinds } from "#connectors-page";
import { RAIL_SLOTS } from "../src/toolSlots.ts";
import { boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { KindInstances } from "../src/blocks/kindInstances.ts";
import { reactionSection } from "../src/blocks/reactionSection.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { BLOCK_VIEWS } from "../src/blocks/registry.ts";
import type { BlockKindView } from "../src/blocks/shared/contract.ts";

const CORE = ["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"];

/**
 * A view with the plugins in `on` on, besides the core, and every other plugin off.
 */
function view(on: readonly string[] = []): PluginsView {
  const enabled = PLUGIN_IDS.map((id) => [id, CORE.includes(id) || on.includes(id)]);
  return { enabled: Object.fromEntries(enabled), pinned: [] };
}

/**
 * Runs `body` with only the core plugins on and `on`, putting every plugin back on after.
 */
function withPlugins(on: readonly string[], body: () => void): void {
  applyPagePlugins(view(on));
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * A block of `kind`, unlocked, at the origin.
 */
function block(id: string, kind: string): SceneBlock {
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
 * Why a row is hidden: the plugin that is off it needs, or null when it needs none.
 */
function hiddenNeed(does: ActionTarget): string | null {
  if ("view" in does) {
    const owner = pluginOfKind(does.kind);
    return owner !== undefined && !PAGE_PLUGINS.isEnabled(owner) ? owner : null;
  }
  if (!("command" in does)) return null;
  const owner = pluginOfCommand(does.command);
  return owner !== undefined && !PAGE_PLUGINS.isEnabled(owner) ? owner : null;
}

/**
 * Every row of `sections`, submenus included.
 */
function everyRow(sections: readonly (readonly MenuRow[])[]): MenuRow[] {
  const rows: MenuRow[] = [];
  const walk = (list: readonly MenuRow[]) => {
    for (const row of list) {
      rows.push(row);
      if ("items" in row.does) walk(row.does.items);
    }
  };
  sections.forEach(walk);
  return rows;
}

/**
 * Asserts no row of `sections` needs a plugin that is off, naming the row.
 */
function assertNoHiddenRow(sections: readonly (readonly MenuRow[])[]): void {
  for (const row of everyRow(sections)) assertEquals(hiddenNeed(row.does), null, row.id);
}

const AT = { x: 10, y: 20 };
const BOARD = { at: AT, blocks: 3, locked: 1, view: { x: 0, y: 0, w: 800, h: 600 } };
const MENU = { lockedBy: () => undefined, covers: true, connectors: 0 };

Deno.test("the board's right-click menu offers no hidden kind or command in a default build", () => {
  withPlugins([], () => {
    const sections = boardMenu(viewsInOrder(), BOARD);
    assertNoHiddenRow(sections);
    const ids = everyRow(sections).map((row) => row.id);
    assert(ids.includes("add.note"), "a note is a core kind");
    for (const hidden of ["add.sticky", "add.table", "add.frame", "comment", "templates"]) {
      assertFalse(ids.includes(hidden), hidden);
    }
    assert(ids.includes("select-all") && ids.includes("export"), "the core rows stay");
  });
});

Deno.test("a block's right-click menu offers no hidden plugin's rows in a default build", () => {
  withPlugins([], () => {
    for (const kind of ["note", "textBlock", "linkCard"]) {
      const menu = selectionMenu([], [block("a", kind), block("b", kind)], MENU);
      assertNoHiddenRow(menu.sections);
      assertFalse(menu.sections.some((rows) => rows.length === 0), "no empty group is left");
    }
  });
});

Deno.test("turning a plugin on adds its rows at once, and off takes them away, with no reload", () => {
  withPlugins([], () => {
    const ids = () => everyRow(boardMenu(viewsInOrder(), BOARD)).map((row) => row.id);
    assertFalse(ids().includes("add.frame"));
    applyPagePlugins(view(["frames", "comments"]));
    assert(ids().includes("add.frame") && ids().includes("comment"), "frames and comments on");
    applyPagePlugins(view([]));
    assertFalse(ids().includes("add.frame") || ids().includes("comment"), "and off again");
  });
});

Deno.test("Switch type offers no sticky while stickies are off, and offers it once they are on", () => {
  withPlugins([], () => {
    const choices = () => {
      const [section] = shownSections([SWITCH_TYPE_SECTION]);
      const action = section?.controls[0]?.action;
      return action !== undefined && "choices" in action
        ? action.choices.map((choice) => choice.id)
        : [];
    };
    assertEquals(choices(), ["textBlock", "note"]);
    applyPagePlugins(view(["stickies"]));
    assertEquals(choices(), ["sticky", "textBlock", "note"]);
  });
});

Deno.test("the add prompt's quick adds, More and the line's picker name only kinds that are on", () => {
  withPlugins([], () => {
    const quick = quickAdds(true).map((entry) => typeof entry === "string" ? entry : entry.value);
    assertEquals(quick, ["note"]);
    const more = moreEntries(() => {}).map((entry) => entry.label);
    assertFalse(more.some((label) => /sub board|template|brainstorm/i.test(label)), more.join());
    for (const kind of dropKinds("sticky")) assert(kindIsShown(kind), kind);
    assertFalse(dropKinds(undefined).includes("sticky"));
  });
  // With every plugin on, the box offers what it always did.
  assert(quickAdds(true).length === 3);
});

Deno.test("the rail and its flyouts offer no hidden tool or command, and the title bar menu no hidden row", () => {
  withPlugins([], () => {
    for (const slot of shownSlots(RAIL_SLOTS)) {
      for (const variant of slot.variants) {
        const call = slot.pick?.(variant.id) ?? null;
        assert(call === null || commandIsShown(call.command, call.input), variant.id);
      }
    }
    const menuView: BoardMenuView = {
      grid: "dots",
      snap: false,
      minimap: true,
      canUndo: true,
      canRedo: false,
      selected: 2,
      theme: "system",
    };
    const text = JSON.stringify(boardMenuItems(menuView));
    for (const value of ["view.present", "view.comments", "view.layers", "view.frames"]) {
      assertFalse(text.includes(`"${value}`), value);
    }
    assert(text.includes('"view.zoom.fit"'), "the canvas basics stay");
  });
});

Deno.test("an answer is kept until a plugin changes: the same array, not built per frame", () => {
  const rows = boardMenu(viewsInOrder(), BOARD)[0] ?? [];
  assert(shownRows(rows) === rows, "with every plugin on, nothing is hidden");
  withPlugins([], () => {
    const first = shownRows(rows);
    for (let frame = 0; frame < 10_000; frame++) assert(shownRows(rows) === first);
    const sections = [SWITCH_TYPE_SECTION];
    assert(shownSections(sections) === shownSections(sections));
    applyPagePlugins(view(["stickies"]));
    assert(shownSections(sections) === sections, "nothing hidden gives the same array back");
  });
});

Deno.test("a menu built before a plugin is turned off keeps its rows, and its hidden row reads hidden", () => {
  applyPagePlugins(undefined);
  const open = boardMenu(viewsInOrder(), BOARD);
  const before = JSON.stringify(open);
  withPlugins([], () => {
    // The menu open on screen is not changed under the pointer; a press on a row whose plugin
    // went off is refused by the core, and the next menu has no such row.
    assertEquals(JSON.stringify(open), before);
    const frame = everyRow(open).find((row) => row.id === "add.frame");
    assert(frame !== undefined && hiddenNeed(frame.does) === "frames");
    assertFalse(
      everyRow(boardMenu(viewsInOrder(), BOARD)).some((row) => row.id === "add.frame"),
    );
  });
});

Deno.test("toggling a plugin mid-drag, many times over, leaves every list consistent", () => {
  withPlugins([], () => {
    for (let step = 0; step < 200; step++) {
      applyPagePlugins(view(step % 2 === 0 ? ["stickies", "frames"] : []));
      const ids = everyRow(boardMenu(viewsInOrder(), BOARD)).map((row) => row.id);
      assertEquals(ids.includes("add.sticky"), step % 2 === 0, `step ${step}`);
      assertEquals(quickAdds(true).length, step % 2 === 0 ? 3 : 1, `step ${step}`);
    }
  });
});

Deno.test("hostile rows are judged as data: prototype names, getters and script-shaped kinds", () => {
  withPlugins([], () => {
    // A getter for `kind` is not an own value: it is never run, and the input names no kind.
    let read = 0;
    const input = Object.defineProperty({}, "kind", {
      enumerable: true,
      get: () => {
        read++;
        return "table";
      },
    });
    assert(commandIsShown("board.block.add", input), "a getter is not an own value");
    assertEquals(read, 0, "the getter never ran");
    for (const word of PROTOTYPE_WORDS) {
      assert(kindIsShown(word), "a name no plugin owns is a basic");
      assertFalse(commandIsShown("board.block.add", { block: { kind: "table" } }));
      assert(commandIsShown(word, { kind: word }));
    }
    // A name that is not a string is no command; script-shaped text is a name like any other.
    assertFalse(commandIsShown(42));
    assert(kindIsShown("<script>alert(1)</script>"));
    const rows: MenuRow[] = [{
      id: "nested",
      label: "<img onerror=alert(1)>",
      does: { items: [{ id: "x", label: "x", does: { view: "add", kind: "table", at: AT } }] },
    }];
    assertEquals(shownMenuSections([rows]), [], "a submenu left with no row is dropped");
  });
});

/**
 * A row that adds a block of `kind` once for each of `count` inputs.
 */
function addEachRow(kind: string, count: number): MenuRow {
  const each = Array.from({ length: count }, (_, at) => ({ block: { id: `b${at}`, kind } }));
  return { id: `add-each-${kind}`, label: "Add", does: { command: "board.block.add", each } };
}

Deno.test("a row run once per input is hidden when an input names a hidden kind (#1635)", () => {
  withPlugins([], () => {
    assertEquals(shownRows([addEachRow("table", 3)]), [], "a table while tables are off");
    const note = [addEachRow("note", 3)];
    assert(shownRows(note) === note, "a note is a core kind");
    // A hidden kind named by the last input of many, or as a convert's own kind, still hides.
    const mixed = addEachRow("note", 10_000);
    const each = [...("each" in mixed.does ? mixed.does.each : []), { id: "x", kind: "sticky" }];
    const late: MenuRow = { ...mixed, does: { command: "board.block.add", each } };
    assertEquals(shownRows([late]), []);
    applyPagePlugins(view(["tables", "stickies"]));
    assertEquals(shownRows([late]).length, 1, "turning the plugins on brings the row back");
  });
});

Deno.test("inputs made when first read are never built to judge a row (#1635)", () => {
  withPlugins([], () => {
    let built = 0;
    const lazy: MenuRow = {
      id: "react-lazy",
      label: "React",
      does: {
        command: "board.block.react",
        get each() {
          built++;
          return [{ id: "a", emoji: "x", on: true }];
        },
      },
    };
    applyPagePlugins(view(["presence"]));
    assertEquals(shownRows([lazy]).length, 1);
    applyPagePlugins(undefined);
    assertEquals(shownRows([lazy]).length, 1, "with every plugin on, nothing is read either");
    assertEquals(built, 0, "the inputs were never made");
  });
});

Deno.test("hostile inputs of a row run once per input are read as data, never run (#1635)", () => {
  withPlugins([], () => {
    let read = 0;
    const getter = Object.defineProperty({}, "kind", {
      enumerable: true,
      get: () => {
        read++;
        return "table";
      },
    });
    const each = [
      getter,
      null,
      7,
      "table",
      { kind: 42 },
      ...PROTOTYPE_WORDS.map((kind) => ({ kind })),
    ];
    const row: MenuRow = { id: "hostile", label: "x", does: { command: "board.block.add", each } };
    assertEquals(shownRows([row]).length, 1, "no own string names a hidden kind");
    assertEquals(read, 0, "the getter never ran");
  });
});

Deno.test("a 10,000 block selection's menu with kinds hidden offers no hidden row (#1635)", () => {
  withPlugins(["presence", "arranging"], () => {
    const blocks = Array.from({ length: 10_000 }, (_, at) => block(`n${at}`, "note"));
    const menu = selectionMenu([], blocks, MENU);
    assertNoHiddenRow(menu.sections);
    // Reactions are the toolbar's, not the menu's (ADR-0417 N1).
    assert(everyRow(menu.sections).some((row) => row.id === "arrange"), "arranging is on");
  });
});

Deno.test("a control the bar adds itself follows its plugin, kept per control", () => {
  withPlugins([], () => {
    const [section] = shownSections([SWITCH_TYPE_SECTION]);
    const control = section?.controls[0];
    assert(control !== undefined && controlIsShown(control));
    assert(controlIsShown(control), "asked twice, answered from what was kept");
  });
});

/**
 * A note's view whose instance offers `rows`, the same array every time.
 */
function noteWithRows(rows: readonly MenuRow[]): BlockKindView {
  return {
    ...BLOCK_VIEWS.note,
    mount: () => ({
      changed: () => {},
      toolbarSections: () => [SWITCH_TYPE_SECTION],
      menuRows: () => rows,
      editStart: () => {},
      editEnd: () => {},
      unmount: () => {},
    }),
  };
}

Deno.test("a mounted kind's rows and bar follow a plugin turned on or off, and a closed board stops listening", () => {
  withPlugins([], () => {
    // A note selected on a board whose frames run by hand, its kind offering a note and a table.
    const frames: (() => void)[] = [];
    const note = block("n1", "note");
    const tableRow: MenuRow = {
      id: "t",
      label: "Table",
      does: { view: "add", kind: "table", at: AT },
    };
    const noteRow: MenuRow = {
      id: "n",
      label: "Note",
      does: { view: "add", kind: "note", at: AT },
    };
    const noteView = noteWithRows([noteRow, tableRow]);
    const instances = new KindInstances({
      selection: () => ["n1"],
      block: (id) => id === "n1" ? note : undefined,
      run: () => Promise.resolve(true),
      edit: () => {},
      lockedBy: () => undefined,
      say: () => {},
      later: (callback) => {
        frames.push(callback);
        return () => {};
      },
    }, (kind) => kind === "note" ? noteView : undefined);
    // Mounted with every optional plugin off: no table row, and Switch type without a sticky.
    instances.selectionChanged();
    for (const callback of frames.splice(0)) callback();
    assertEquals(instances.menuRows().map((row) => row.id), ["n"]);
    const switchChoices = () => {
      const action = instances.toolbarOffers()[0]?.sections[0]?.controls[0]?.action;
      return action !== undefined && "choices" in action ? action.choices.length : 0;
    };
    assertEquals(switchChoices(), 2);
    // Turning tables and stickies on reads the rows again at once, with no new selection.
    const version = instances.version;
    applyPagePlugins(view(["tables", "stickies"]));
    assert(instances.version > version, "the bar and the menu are told at once");
    assertEquals(instances.menuRows().map((row) => row.id), ["n", "t"]);
    assertEquals(switchChoices(), 3);
    // A closed board stops listening to the host.
    instances.close();
    const closed = instances.version;
    applyPagePlugins(view([]));
    assertEquals(instances.version, closed, "a closed board hears nothing more");
  });
});

Deno.test("a picture or a PDF export is offered only with the export extras plugin on", () => {
  withPlugins([], () => {
    assertFalse(commandIsShown("app.export.open", { format: "png" }));
    assertFalse(commandIsShown("app.export.open", { format: "pdf" }));
    assert(commandIsShown("app.export.open", { format: "canvas" }), "board exports are core");
    assert(commandIsShown("app.export.open", {}));
    applyPagePlugins(view(["exportExtras"]));
    assert(commandIsShown("app.export.open", { format: "png" }));
  });
});

Deno.test("the bar's own reaction picker follows the presence plugin, judged by its rows (#1546)", () => {
  const blocks = [block("a", "note"), block("b", "note")];
  const picker = () => reactionSection(blocks, null)?.controls[0];
  const offered = () =>
    composeToolbar([{ kind: "note", sections: [], blocks }], {
      editing: false,
      covers: true,
      lockedBy: () => undefined,
    }).some((section) => section.id === "react");
  withPlugins([], () => {
    const control = picker();
    assert(control !== undefined);
    // Its control names no choices, so the control alone would read as shown.
    assert(controlIsShown(control.control));
    assertFalse(composedControlIsShown(control.control, control.does));
    assertFalse(offered(), "no picker on the bar while presence is off");
    applyPagePlugins(view(["presence"]));
    assert(composedControlIsShown(control.control, control.does));
    assert(offered(), "the picker is back once presence is on");
  });
  // A command row is judged by its command, an edit always shows, a hostile submenu is dropped.
  withPlugins([], () => {
    const [section] = shownSections([SWITCH_TYPE_SECTION]);
    const control = section?.controls[0];
    assert(control !== undefined);
    assert(composedControlIsShown(control, { edit: { entry: "end" } }));
    assertFalse(composedControlIsShown(control, { command: "app.comment.add", input: {} }));
    const hidden: MenuRow = { id: "t", label: "<b>", does: { view: "add", kind: "table", at: AT } };
    assertFalse(composedControlIsShown(control, { items: [hidden] }));
    assert(composedControlIsShown(control, { items: [] }), "a submenu filled on opening stays");
  });
});
