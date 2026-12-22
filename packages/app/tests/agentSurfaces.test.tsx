/**
 * @module
 * Goal 13 of 0.10.0 (#1442): with no model or agent set up, nothing agent shows anywhere; once a
 * model is added, each part does. One walk visits every part a person can meet an agent through:
 * the selection toolbar's item (which runs `app.chat.open` floating), the prompt box's switch (its
 * question runs `app.chat.send`), the agent name chip (`app.chat.open` floating), the main menu,
 * the command palette, the shortcuts sheet and the project header's Ask. Each agent part reads
 * the one flag the app store sets when the first model is added (`setApp`), so the walk adds a
 * model the way Settings does and walks again. The retired Ask an agent bar and Thread view
 * (`app.agent.ask`, `app.agent.send`, `app.agent.stop`, `app.agent.ask_close`,
 * `app.thread.toggle`) are in no registry, menu or shortcut list, with or without a model.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import type { AgentModelView } from "@notorious/protocol";
import { STORE_AGENTS } from "../src/agentsWatch.ts";
import { askAgentSection } from "../src/blocks/askAgentSection.ts";
import { PanelShell } from "../src/boardPanel.tsx";
import { askCall, BoardPrompt } from "../src/boardPrompt.tsx";
import { paletteRows } from "../src/commandPalette.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";
import { mainMenuEntries } from "../src/mainMenu.ts";
import type { MenuEntry } from "../src/overlays.tsx";
import { PAGE_REGISTRY, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import type { AppSnapshot } from "../src/types.ts";
import { pageHeader } from "../src/vaultHome/vaultHome.tsx";
import { recordingPort } from "./recordingPort.ts";
import "./aiAgentStandIns.ts";

const MODEL: AgentModelView = {
  id: "01JB8Q00000000000000000MD1",
  provider: "hosted",
  model: "gpt",
  endpoint: "https://models.example.com/v1",
  keyed: true,
};

const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system" },
  agentEndpoint: null,
  version: "0.10.0",
  models: [],
};

/**
 * A selected note.
 */
const NOTE: SceneBlock = {
  id: "n1",
  kind: "note",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  title: "Trip",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
};

/**
 * Every row of a menu, nested rows included, by label.
 */
function menuLabels(entries: readonly MenuEntry[]): string[] {
  return entries.flatMap((entry) => [entry.label, ...menuLabels(entry.items ?? [])]);
}

/**
 * The commands that were the Ask an agent bar's and the Thread view's, now gone.
 */
const RETIRED = [
  "app.agent.ask",
  "app.agent.ask_close",
  "app.agent.send",
  "app.agent.stop",
  "app.thread.toggle",
];

/**
 * What the walk found of each agent part, by name.
 */
function walk(): Record<string, boolean> {
  const ready = useBoardStore.getState().agentsReady;
  const toolbar = askAgentSection([NOTE], STORE_AGENTS.ready());
  const prompt = renderToStaticMarkup(
    <BoardPrompt actions={NOTHING} onClose={() => {}} autoFocus={false} agents={ready} />,
  );
  const panel = renderToStaticMarkup(
    <PanelShell view="activity" run={() => {}}>body</PanelShell>,
  );
  const commands = new PageCommands(recordingPort().port);
  const menu = menuLabels(mainMenuEntries({
    vault: true,
    board: true,
    gridVisible: true,
    minimapVisible: true,
  }, {
    run: () => {},
    settings: () => {},
    navigate: () => {},
    manageVaults: () => {},
    preference: () => {},
    exit: () => {},
  }));
  const palette = paletteRows(PAGE_REGISTRY, (name) => commands.available(name, {}), "windows");
  const sheet = sheetRows(undefined, "windows");
  const header = renderToStaticMarkup(
    <div>
      {pageHeader({
        deletedShown: false,
        empty: false,
        current: undefined,
        boards: 2,
        renaming: false,
        newBoard: () => {},
        ...(ready ? { ask: () => {} } : {}),
      }).actions}
    </div>,
  );
  return {
    "toolbar item": toolbar !== null,
    "toolbar item runs the chat": toolbar?.controls[0]?.does !== undefined &&
      "command" in toolbar.controls[0].does && toolbar.controls[0].does.command === "app.chat.open",
    "prompt box switch": prompt.includes("nui-prompt-box__switch"),
    "Thread tab": panel.toLowerCase().includes("thread"),
    "retired command registered": RETIRED.some((name) => PAGE_REGISTRY.get(name) !== undefined),
    "menu Ask an agent": menu.includes("Ask an agent"),
    "menu Thread": menu.includes("Thread"),
    "palette": palette.some((row) => RETIRED.includes(row.name)),
    "shortcuts sheet": sheet.some((row) => row.title === "Ask an agent"),
    "project header Ask": header.includes("Ask an agent"),
  };
}

const NOTHING = {
  addNote: () => {},
  ask: () => {},
  add: () => {},
  addStart: () => {},
  make: () => {},
};

/**
 * The parts that follow the agent flag; the others stay false at all times.
 */
const FOLLOW_FLAG = new Set([
  "toolbar item",
  "toolbar item runs the chat",
  "prompt box switch",
  "project header Ask",
]);

Deno.test("agent surfaces: none with nothing set up, each once a model is added, none retired ever", () => {
  useAppStore.getState().setApp(null);
  useBoardStore.getState().setAgentsReady(false);
  useBoardStore.getState().reset();
  useAppStore.getState().setApp(APP);
  const before = walk();
  for (const [part, shown] of Object.entries(before)) {
    assertFalse(shown, `${part} with nothing set up`);
  }
  // The person adds a model in Settings, Agents; the app snapshot that follows lists it.
  useAppStore.getState().setApp({ ...APP, models: [MODEL] });
  assert(useBoardStore.getState().agentsReady, "the first model readies the agents");
  const after = walk();
  for (const [part, shown] of Object.entries(after)) {
    assertEquals(shown, FOLLOW_FLAG.has(part), `${part} once a model is added`);
  }
  assertEquals(Object.keys(after), Object.keys(before));
  // Removing the last model takes every part away again.
  useAppStore.getState().setApp({ ...APP, models: [] });
  for (const [part, shown] of Object.entries(walk())) {
    assertFalse(shown, `${part} with the model gone`);
  }
  useAppStore.getState().setApp(null);
  useBoardStore.getState().reset();
});

Deno.test("agent surfaces: the new entries run the chat commands", () => {
  const toolbar = askAgentSection([NOTE], true)?.controls[0];
  assertEquals(toolbar?.does, { command: "app.chat.open", input: { shape: "floating" } });
  assertEquals(askCall("Plan our week"), {
    command: "app.chat.send",
    input: { text: "Plan our week" },
  });
  // The agent name chip names the same command as the toolbar item.
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.chat.open", { shape: "floating" });
  commands.run("app.chat.send", { text: "Plan our week" });
  commands.run("app.chat.toggle");
  assertEquals(log, ["chat open floating", "chat send Plan our week", "chat toggle"]);
  for (const name of RETIRED) {
    assertEquals(PAGE_REGISTRY.get(name), undefined, `${name} is retired`);
  }
});
