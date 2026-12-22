/**
 * The history plugin's page parts (ADR-0378): its commands, the handlers of its three view
 * commands run through a `PluginPort` (History opens, switches and closes the one side panel, a past
 * moment is viewed and left), its History view in the side panel, and a hostile input refused by
 * name without touching Object.prototype.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { InputError } from "@notorious/commands";
import type { PluginPort } from "@notorious/app/plugin";
import { HISTORY_HANDLERS, HISTORY_PAGE } from "../src/historyPage.ts";
import { HISTORY_COMMANDS } from "../src/historyCommands.ts";
import { HistoryView } from "../src/historyPanel.tsx";
import { emptyHistory, viewingWords } from "../src/historyView.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

/**
 * A port that records what each handler asked of the board, starting with `sidePanel` and
 * `pastIndex`.
 */
function recordingPort(
  start: { sidePanel?: PluginPort["sidePanel"]; pastIndex?: number | null } = {},
): { readonly port: PluginPort; readonly log: string[] } {
  const log: string[] = [];
  const port: PluginPort = pluginPortStandIn({
    copyImage: () => void log.push("copy"),
    sidePanel: start.sidePanel ?? null,
    setSidePanel: (view) => void log.push(`panel ${view ?? "closed"}`),
    pastIndex: start.pastIndex ?? null,
    viewPast: (index) => void log.push(`past ${index ?? "now"}`),
    selectionEdits: NO_SELECTION_EDITS,
  });
  return { port, log };
}

/**
 * Runs the plugin's handler for `name`, failing when it has none.
 */
function run(name: string, input: unknown, port: PluginPort): void {
  const handler = HISTORY_HANDLERS[name];
  assert(handler !== undefined, name);
  handler.run(input, port);
}

Deno.test("history page: the plugin hands the page its commands, its handlers and History", () => {
  assertEquals(HISTORY_PAGE.plugin, "history");
  assert(HISTORY_PAGE.commands === HISTORY_COMMANDS);
  assertEquals(Object.keys(HISTORY_PAGE.handlers ?? {}).sort(), [
    "app.history.back",
    "app.history.toggle",
    "app.history.view",
  ]);
  assert(HISTORY_PAGE.sidePanelViews?.history === HistoryView);
});

Deno.test("history page: History opens and closes the one side panel", () => {
  const closed = recordingPort();
  run("app.history.toggle", {}, closed.port);
  run("app.history.toggle", { visible: true }, closed.port);
  run("app.history.toggle", { visible: false }, closed.port);
  assertEquals(closed.log, ["panel history", "panel history", "panel closed"]);
  const open = recordingPort({ sidePanel: "history" });
  run("app.history.toggle", {}, open.port);
  assertEquals(open.log, ["panel closed"]);
});

Deno.test("history page: closing History while Activity shows leaves the panel alone", () => {
  const { port, log } = recordingPort({ sidePanel: "activity" });
  run("app.history.toggle", { visible: false }, port);
  assertEquals(log, ["panel activity"]);
  run("app.history.toggle", {}, port);
  assertEquals(log, ["panel activity", "panel history"]);
});

Deno.test("history page: viewing a point and going back to now", () => {
  const now = recordingPort({ pastIndex: null });
  assertEquals(
    HISTORY_HANDLERS["app.history.back"]?.available?.({}, now.port),
    false,
    "nothing to leave at first",
  );
  run("app.history.view", { index: 4 }, now.port);
  run("app.history.view", { index: -1 }, now.port);
  const past = recordingPort({ pastIndex: -1 });
  assertEquals(HISTORY_HANDLERS["app.history.back"]?.available?.({}, past.port), true);
  run("app.history.back", {}, past.port);
  assertEquals([...now.log, ...past.log], ["past 4", "past -1", "past now"]);
});

Deno.test("history page: a point that is not a whole number from -1 up is refused by name", () => {
  // Every input that is not a whole number from -1 up must be refused before it reaches the port.
  const { port, log } = recordingPort();
  const bad: unknown[] = [
    -2,
    1.5,
    Number.NaN,
    Infinity,
    -Infinity,
    "3",
    null,
    undefined,
    {},
    [],
    2 ** 53,
  ];
  for (const index of [...bad, ...VALUE_EDGES]) {
    if (typeof index === "number" && Number.isSafeInteger(index) && index >= -1) continue;
    assertThrows(() => run("app.history.view", { index }, port), InputError);
  }
  assertThrows(() => run("app.history.view", {}, port), InputError);
  assertEquals(log, []);
  // Every numeric edge that is a whole number from -1 up is a point the port is asked to show.
  for (const edge of NUMERIC_EDGES) {
    if (Number.isSafeInteger(edge) && edge >= -1) run("app.history.view", { index: edge }, port);
  }
  assert(log.every((line) => line.startsWith("past ")));
});

Deno.test("history page: a visible flag that is not true or false is refused", () => {
  const { port, log } = recordingPort();
  for (const visible of ["yes", 1, null, [], {}]) {
    assertThrows(() => run("app.history.toggle", { visible }, port), InputError);
  }
  assertEquals(log, []);
});

Deno.test("history page: prototype words as input change nothing", async () => {
  await expectPrototypeUntouched(() => {
    const { port } = recordingPort();
    for (const word of PROTOTYPE_WORDS) {
      for (const name of ["app.history.toggle", "app.history.view"]) {
        try {
          run(name, { [word]: true, index: word, visible: word }, port);
        } catch (error) {
          assertEquals(error instanceof InputError, true);
        }
      }
    }
  });
});

Deno.test("history page: the panel's words read from the catalog in English", () => {
  assertEquals(emptyHistory(), "This board has no changes yet.");
  assertEquals(viewingWords(null), "Viewing an earlier version · read only");
});
