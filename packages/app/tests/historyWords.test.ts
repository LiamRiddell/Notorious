/**
 * @module
 * What the board menu's History row does and what the app says about History (#3999). The row opens
 * the History panel through `app.history.toggle`, run here by the history plugin's own handler; with
 * History off it is dimmed, names the switch that turns it on by that switch's own title, and runs
 * nothing. The line under that switch in Settings, Labs and the note over an earlier version are what
 * someone who lost work reads, so they are held to what the board lets them do: copy blocks out of an
 * earlier version, and not restore the whole of one. The note itself is held to its dimmed button by
 * the plugin's `historyPanel.test.tsx`, and what they may say of an agent by `historyAgentWords.test.ts`
 * in `tools/tests`. The scenarios of `e2e/scenarios/board/deletedBlocksComeBackFromHistory.feature` go
 * the whole way on the real page.
 */
import "#every-plugin-page";
import { PLUGIN_ENGLISH } from "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PLUGIN_IDS } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { READ_ONLY_ROWS, readOnlyReason } from "../src/boardAccess.ts";
import { LABS_PLUGINS } from "../src/labsPlugins.ts";
import { translate } from "../src/language.ts";
import { LABS_MESSAGES } from "../src/messages/lazy/labs.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { boardMenuAction, boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { recordingPort } from "./recordingPort.ts";

const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: true,
  canRedo: false,
  selected: 0,
  theme: "system",
};

/**
 * Runs `body` with History on or off and every other plugin on, putting every plugin back on after.
 */
function withHistory(on: boolean, body: () => void): void {
  const enabled = PLUGIN_IDS.map((id) => [id, id === "history" ? on : true]);
  const view: PluginsView = { enabled: Object.fromEntries(enabled), pinned: [] };
  applyPagePlugins(view);
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * The History row under Board, which is drawn whether History is on or off.
 */
function historyRow(): Exclude<NuiMenuItem, string> {
  const board = boardMenuItems(VIEW).find((item) =>
    typeof item !== "string" && item.value === "board"
  );
  const rows = typeof board === "object" && Array.isArray(board.items) ? board.items : [];
  const row = rows.find((item): item is Exclude<NuiMenuItem, string> =>
    typeof item !== "string" && item.value === "board.history"
  );
  assert(row !== undefined, "Board has a History row");
  return row;
}

/**
 * Chooses the History row on a board whose side panel shows `sidePanel`, and answers what the
 * board was asked to do.
 */
function choose(sidePanel: "activity" | "history" | null): readonly string[] {
  const { port, log } = recordingPort({ sidePanel });
  const action = boardMenuAction({ value: "board.history" }, VIEW);
  assert(action !== null && action.kind === "page", "the History row runs a page command");
  new PageCommands(port).run(action.call.command, action.call.input);
  return log;
}

Deno.test("history row: it opens the History panel, from any panel, and needs no words", () => {
  withHistory(true, () => {
    const row = historyRow();
    assertEquals(row.label, "History");
    assertEquals(row.disabled, undefined, "the keyboard reaches it");
    assertEquals(row.description, undefined, "nothing to explain");
    assertEquals(choose(null), ["panel history"]);
    assertEquals(choose("activity"), ["panel history"]);
    assertEquals(choose("history"), ["panel history"], "an open History stays open");
  });
});

Deno.test("history row: with History off it names the switch that turns it on, and runs nothing", () => {
  withHistory(false, () => {
    const row = historyRow();
    assertEquals(row.disabled, true);
    const title = LABS_MESSAGES["settings.labs.history.title"];
    assertEquals(row.description, `Turn on ${title} in Settings, Labs`);
    assertEquals(boardMenuAction({ value: "board.history" }, VIEW), null);
  });
  // Turned on again, the same row opens the panel with no reload.
  withHistory(true, () => assertEquals(choose(null), ["panel history"]));
});

Deno.test("history words: the switch, the row and the panel are called History", () => {
  assertEquals(LABS_PLUGINS.history.title, "settings.labs.history.title");
  assertEquals(LABS_MESSAGES["settings.labs.history.title"], "History");
  assertEquals(translate("boardMenu.board.history"), "History");
  assertEquals(translate("rec.history"), "History");
});

/**
 * What History's switch says in Settings, Labs, and what the banner over an earlier version says.
 */
const LABS_WORDS = LABS_MESSAGES["settings.labs.history.description"];
const NOTE = PLUGIN_ENGLISH["rec.lookNote"] ?? "";

Deno.test("history words: they send people to copy and paste exactly while an earlier version allows it", () => {
  const past = readOnlyReason({
    health: undefined,
    coreConnected: true,
    newerFormat: false,
    viewingPast: true,
  });
  assertEquals(past, "viewing_past", "an earlier version is a board that can only be read");
  const copies = READ_ONLY_ROWS.has("copy");
  assertEquals(LABS_WORDS.includes("copy blocks from it"), copies, LABS_WORDS);
  assertEquals(NOTE.includes("To get blocks back, copy them"), copies, NOTE);
  // A paste is refused until the board is back to now, so the note has to name that step.
  assertEquals(NOTE.includes("go back to now and paste"), !READ_ONLY_ROWS.has("paste"), NOTE);
});

Deno.test("history words: Labs says a whole version can't be restored exactly while the banner does", () => {
  const waits = NOTE.includes("Restore isn't available yet");
  assertEquals(LABS_WORDS.includes("You can't restore a whole version yet"), waits, LABS_WORDS);
});
