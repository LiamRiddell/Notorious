/**
 * @module
 * The parts of the page's composition a plugin with state of its own reads (ADR-0364), with
 * stand-in plugin packages: an event the board does not read itself reaches every part, and one
 * whose data a part cannot read asks the board to read itself again; the main menu's Edit holds the
 * rows of the plugins that are on, after a rule, and neither rule nor row while they are off.
 * Hostile: a part that throws on an event, a part with no reader, and prototype names as events.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { PluginId } from "@notorious/plugins";
import { mainMenuEntries } from "../src/mainMenu.ts";
import type { MenuEntry } from "../src/overlays.tsx";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { boardPartsEvent, composePage } from "../src/plugins/pageComposition.ts";
import type { BoardPart } from "../src/plugins/pagePlugin.ts";
import { reported } from "./reportsHeard.ts";

/**
 * A part that reads `probe.state` events, refusing one whose data is not a number.
 */
function reader(heard: unknown[]): BoardPart {
  return {
    event: (event) => {
      if (event.name !== "probe.state") return true;
      if (typeof event.data !== "number") return false;
      heard.push(event.data);
      return true;
    },
    close: () => {},
  };
}

/**
 * An event on the board's topic.
 */
function event(name: string, data: unknown) {
  return { topic: "board/B", name, data };
}

Deno.test("an event the board does not read reaches every part, and one that does not fit asks for a reload", async () => {
  const heard: unknown[] = [];
  const silent: BoardPart = { close: () => {} };
  const angry: BoardPart = {
    event: () => {
      throw new RangeError("a plugin's own fault");
    },
    close: () => {},
  };
  const parts = new Map<PluginId, BoardPart>([
    ["timers", silent],
    ["voting", reader(heard)],
    ["comments", angry],
  ]);
  const reports = await reported(() => {
    assertEquals(boardPartsEvent(parts, event("probe.state", 3)), true);
    assertEquals(boardPartsEvent(parts, event("probe.state", "three")), false);
    assertEquals(boardPartsEvent(parts, event("probe.other", "anything")), true);
  });
  assertEquals(heard, [3]);
  assertEquals(reports.length, 3, "the angry part is handed to the watchdog each time");
  assert(reports.every((error) => error instanceof RangeError));
  // Prototype names are events like any other: nothing reads them, and nothing is changed.
  for (const name of PROTOTYPE_WORDS) {
    assertEquals(boardPartsEvent(new Map([["voting", reader(heard)]]), event(name, 1)), true);
  }
  assertEquals(heard, [3]);
  assertEquals(boardPartsEvent(new Map(), event("probe.state", "three")), true, "no part, no ask");
});

/**
 * The labels of the main menu's Edit on a board.
 */
function editLabels(): string[] {
  const actions = {
    run: () => {},
    settings: () => {},
    navigate: () => {},
    manageVaults: () => {},
    preference: () => {},
    exit: () => {},
  };
  const state = { vault: true, board: true, gridVisible: true, minimapVisible: true };
  const edit = mainMenuEntries(state, actions).find((entry) => entry.label === "Edit");
  const rows: readonly MenuEntry[] = edit?.items ?? [];
  return rows.map((row) => row.separator === true ? "---" : row.label);
}

Deno.test("the main menu's Edit holds the rows of the plugins that are on, after a rule", () => {
  const before = editLabels();
  assert(before.length > 0 && before.at(-1) !== "---", "no rule without a plugin's row");
  const ran: string[] = [];
  composePage([{
    plugin: "comments",
    commands: { plugin: "comments", commands: [] },
    editMenu: [{
      entry: (run) => ({ label: "Probe", run: () => run("board.comment.add", { x: 1 }) }),
    }],
  }]);
  const after = editLabels();
  assertEquals(after, [...before, "---", "Probe"]);
  const edit = mainMenuEntries(
    { vault: true, board: true, gridVisible: true, minimapVisible: true },
    {
      run: (command, input) => void ran.push(`${command} ${JSON.stringify(input)}`),
      settings: () => {},
      navigate: () => {},
      manageVaults: () => {},
      preference: () => {},
      exit: () => {},
    },
  ).find((entry) => entry.label === "Edit");
  edit?.items?.at(-1)?.run?.();
  assertEquals(ran, ['board.comment.add {"x":1}'], "the row runs through the menu's runner");
  // Off, the row and its rule go; on, they are back.
  PAGE_PLUGINS.set("comments", false);
  assertEquals(editLabels(), before);
  PAGE_PLUGINS.set("comments", true);
  assertEquals(editLabels(), after);
});
