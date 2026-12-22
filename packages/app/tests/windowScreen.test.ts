/**
 * @module
 * Which screen the window shows and the port a window layer reaches the core through (agent chat
 * step 7): a board, Settings, Home with the project its sidebar selects or none, a project removed
 * while it is selected, a port taken back when the page loses its core, and a listener that stops.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { useHomeProject } from "../src/homeProject.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import {
  setWindowCommands,
  subscribeWindowScreen,
  windowCommands,
  windowPortOf,
  windowScreen,
} from "../src/windowScreen.ts";

/**
 * An entry of the tree.
 */
function entry(id: string, kind: "project" | "board", name: string, parent: string | null = null) {
  const made: TreeEntry = {
    id,
    kind,
    name,
    parent,
    index: 0,
    documentId: kind === "board" ? `doc-${id}` : null,
  };
  return made;
}

/**
 * Shows an app with `entries` in a vault, no board and no Settings.
 */
function show(entries: readonly TreeEntry[], board: TreeEntry | null = null, settings = false) {
  const app: AppSnapshot = {
    vault: { id: "V1", name: "Trip", path: "C:/Vaults/Trip", recentBoards: [] },
    entries,
    recent: [],
    defaultLocation: "C:/Vaults",
    person: "Sam",
    preferences: { launch: "last", theme: "system", language: "auto" },
    agentEndpoint: null,
    version: "0.3.0",
  };
  useAppStore.setState({ app, board, settings: settings ? "agents" : null });
}

Deno.test("windowScreen: Settings first, then a board, else Home with its project", () => {
  const project = entry("1@1", "project", "Trips");
  const board = entry("2@1", "board", "Plan", "1@1");
  useHomeProject.setState({ vault: "V1", chosen: "1@1" });
  show([project, board]);
  assertEquals(windowScreen(), { kind: "home", project: { id: "1@1", name: "Trips" } });
  show([project, board], board);
  assertEquals(windowScreen(), { kind: "board" });
  // Settings opens over the board the store still holds: it is Settings, with no project asked about.
  show([project, board], board, true);
  assertEquals(windowScreen(), { kind: "settings" });
});

Deno.test("windowScreen: the vault's own home has no project, and a project removed while selected falls back", () => {
  const project = entry("1@1", "project", "Trips");
  const other = entry("3@1", "project", "Work");
  useHomeProject.setState({ vault: "V1", chosen: null });
  show([project]);
  assertEquals(windowScreen(), { kind: "home", project: null });
  useHomeProject.setState({ vault: "V1", chosen: "3@1" });
  show([project, other]);
  assertEquals(windowScreen(), { kind: "home", project: { id: "3@1", name: "Work" } });
  // The selected project is removed while its chat is open: Home selects what is left, or none.
  show([project]);
  assertEquals(windowScreen(), { kind: "home", project: { id: "1@1", name: "Trips" } });
  show([]);
  assertEquals(windowScreen(), { kind: "home", project: null });
});

Deno.test("windowScreen: a pick made in another vault is not this vault's, and hostile names are plain data", () => {
  useHomeProject.setState({ vault: "OTHER", chosen: "1@1" });
  const evil = entry("1@1", "project", PROTOTYPE_WORDS[0] ?? "constructor");
  show([evil]);
  const screen = windowScreen();
  assertEquals(screen.kind, "home");
  assertEquals(Object.getPrototypeOf(screen), Object.prototype);
  useAppStore.setState({ app: null, board: null, settings: null });
  assertEquals(windowScreen(), { kind: "home", project: null });
});

Deno.test("subscribeWindowScreen: the listener hears Settings, the board, the tree and the Home pick, and stops when told", () => {
  const project = entry("1@1", "project", "Trips");
  useHomeProject.setState({ vault: "V1", chosen: null });
  show([project]);
  let heard = 0;
  const stop = subscribeWindowScreen(() => heard += 1);
  useAppStore.setState({ settings: "agents" });
  useAppStore.setState({ settings: null });
  useHomeProject.getState().choose("V1", "1@1");
  assert(heard >= 3, `heard ${heard}`);
  const before = heard;
  stop();
  useAppStore.setState({ settings: "agents" });
  assertEquals(heard, before);
  useAppStore.setState({ settings: null });
});

Deno.test("the window's command port is held while the page is connected and taken back with null", async () => {
  assertEquals(windowCommands(), null);
  const port = { run: () => Promise.resolve(), ask: () => new Promise<never>(() => {}) };
  setWindowCommands(port);
  assert(windowCommands() === port);
  setWindowCommands(null);
  assertEquals(windowCommands(), null);
  await Promise.resolve();
});

Deno.test("the window's port follows a topic through the bridge, so a chat outside a board streams (ADR-0540)", async () => {
  const followed: string[] = [];
  let stopped = 0;
  const port = windowPortOf({
    command: () => Promise.reject(new Error("unused")),
    subscribe: (topic) => {
      followed.push(topic);
      return Promise.resolve(() => void (stopped += 1));
    },
  });
  const stop = await port.follow?.("run/abcdefgh", () => {});
  assertEquals(followed, ["run/abcdefgh"]);
  stop?.();
  assertEquals(stopped, 1);
});

Deno.test("the window's port reports a topic the core refuses, and never swallows it", async () => {
  const port = windowPortOf({
    command: () => Promise.reject(new Error("unused")),
    subscribe: () => Promise.reject(new TypeError("refused")),
  });
  let caught: unknown = null;
  try {
    await port.follow?.("run/abcdefgh", () => {});
  } catch (error) {
    caught = error;
  }
  assert(caught instanceof TypeError);
});
