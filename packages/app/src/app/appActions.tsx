/**
 * @module
 *
 * What the app does for its screens: the core, the title bar's board, the menu's doers, the sample project and the crash logs.
 */
import { failure } from "../boardMessage.ts";
import { APP_SNAPSHOT, TREE_CHANGE } from "@notorious/protocol";
import { useEffect } from "react";
import { type Bridge, follow } from "../bridge.ts";
import { FormatError, InvalidOperationError } from "@notorious/validation/errors";
import { onAppEvent, onVaultEvent } from "../pageEvents.ts";
import { noticeText } from "../navigation.ts";
import { useAppStore } from "../store/appStore.ts";
import { useBoardStore } from "../store/boardStore.ts";
import { check, dictionary, unknownValue } from "@notorious/validation";
import { type BoardMenuDoers } from "../boardMenuWiring.ts";
import { type IslandBoard } from "../boardIsland.tsx";
import type { TreeChange, TreeEntry } from "../types.ts";
import { newItemId } from "../edits.ts";
import { copyCalls, copyName, inRuns } from "../duplicateBoard.ts";
import { sampleBoards, sampleCalls, sampleProjectName } from "../sampleProject.ts";
import { parentForNewBoard } from "../boardParent.ts";
import { makeProject } from "../newBoards.ts";
import type { CrashLogSource } from "../crashFacts.ts";
import { crashLogReadSchema } from "@notorious/protocol/crashLog";
import { type BuildHost, BuildWatch, documentBuild } from "../pageBuild.ts";

/**
 * The build host of the page running in this window: its own document, the reload toast and
 * `location.reload`.
 */
function windowBuildHost(announce: () => void): BuildHost {
  return {
    build: documentBuild(document),
    announce,
    reloadAfter: (milliseconds) => {
      setTimeout(() => location.reload(), milliseconds);
    },
  };
}

/**
 * Follows the core: the app's topic from the start, and the open vault's topic while a vault
 * is open, so a change from this window or from an agent reaches the screens. Boards are
 * followed by the board screen, only while one is shown. A core that serves another build of
 * the page reloads this one (ADR-0047).
 */
export function useCore(bridge: Bridge): void {
  const vault = useAppStore((state) => state.app?.vault?.id ?? null);
  useEffect(() => {
    const { fail, setReloading } = useAppStore.getState();
    const builds = new BuildWatch(windowBuildHost(() => setReloading()));
    bridge.start();
    // The app's topic refused is the one failure that takes the window (#1191): there is no
    // state to draw any screen from. Retry on the failure screen reloads the page.
    const stop = follow(
      bridge,
      "app",
      (event) => {
        if (!builds.hear(event)) onAppEvent(bridge, event);
      },
      (error) => fail(noticeText(error)),
    );
    return () => {
      stop();
      bridge.stop();
    };
  }, [bridge]);
  useEffect(() => {
    if (vault === null) return;
    // A vault closed or switched before the core answered is refused; the app's topic says
    // which vault is open next, and this follows that one.
    return follow(bridge, `vault/${vault}`, onVaultEvent, () => {});
  }, [bridge, vault]);
}

/**
 * The board the title bar names, with its project.
 */
export function titleBarBoard(
  entries: readonly TreeEntry[],
  board: TreeEntry | null,
): IslandBoard | null {
  if (board === null) return null;
  const current = entries.find((entry) => entry.id === board.id) ?? board;
  const project = entries.find((entry) => entry.id === current.parent);
  return { id: current.id, name: current.name, project: project?.name ?? null };
}

/**
 * The name of the board on screen as the vault's tree has it now: a rename (in the title bar, on
 * Home, by an agent or in another window) shows at once in the board's landmarks, as in the
 * title bar, though the board opened under its old name (#482).
 */
export function shownBoardName(entries: readonly TreeEntry[], board: TreeEntry): string {
  return titleBarBoard(entries, board)?.name ?? board.name;
}

/**
 * Copies a board beside the original as "Name (copy)": its blocks and connectors added to a new
 * board with registered commands. The copy is not opened.
 */
export async function duplicateBoard(bridge: Bridge, entry: TreeEntry): Promise<void> {
  if (entry.kind !== "board" || entry.documentId === null) return;
  const original = await bridge.call("board.open", { board: entry.documentId });
  const { app, setEntries } = useAppStore.getState();
  const parent = await parentForNewBoard(
    app?.entries ?? [],
    entry.parent,
    (projectName) => makeProject(bridge, projectName),
  );
  const taken = (useAppStore.getState().app?.entries ?? []).filter((other) =>
    other.parent === parent
  ).map((other) => other.name);
  const name = copyName(entry.name, taken);
  const change = await bridge.command("vault.board.create", { name, parent }, TREE_CHANGE);
  setEntries(change.entries);
  const copy = change.entries.find((other) => other.id === change.created)?.documentId;
  if (copy === null || copy === undefined) return;
  for (const commands of inRuns(copyCalls(original.blocks, original.connectors))) {
    await bridge.call("board.run", { board: copy, commands, note: null });
  }
}

/**
 * The input of a board menu row that runs in the core: an object of at most 16 fields.
 */
const MENU_CALL_INPUT = dictionary(unknownValue(), { max: 16 });

/**
 * The crash log through `bridge` (#1272), one per bridge so a screen reads it once, each answer
 * read through its schema.
 */
const CRASH_LOGS = new WeakMap<Bridge, CrashLogSource>();

/**
 * The crash log `bridge` reads and clears.
 */
export function crashLogOf(bridge: Bridge): CrashLogSource {
  const kept = CRASH_LOGS.get(bridge);
  if (kept !== undefined) return kept;
  const read = crashLogReadSchema();
  const log = {
    read: () => bridge.command("app.crash.read", {}, read),
    clear: () => bridge.command("app.crash.clear", {}, read),
  };
  CRASH_LOGS.set(bridge, log);
  return log;
}

/**
 * What the title bar's board menu does beyond the board's own commands, for the board shown
 * (`entry`): a page command runs through the board screen's runner, a preference through the
 * core, Duplicate copies the board beside it, and Delete moves it to Recently deleted and goes
 * Home. A failure is said on the board.
 */
export function boardMenuDoers(
  options: {
    readonly bridge: Bridge;
    readonly entry: TreeEntry | undefined;
    rename(): void;
    details(): void;
    reveal(): void;
  },
): BoardMenuDoers {
  const { bridge, entry } = options;
  const say = (error: unknown) =>
    useBoardStore.getState().say(failure(error instanceof Error ? error.message : String(error)));
  return {
    page: (call) => useBoardStore.getState().runner?.run(call),
    core: (call) => {
      // A row's input is the menu's own; it is read as an object before it reaches the core.
      const input = check(MENU_CALL_INPUT, call.input, call.command);
      if (!input.ok) {
        return say(
          new FormatError({ message: `${call.command} has an unreadable input`, part: "page" }),
        );
      }
      void bridge.command(call.command, input.value, APP_SNAPSHOT).then(
        (snapshot) => useAppStore.getState().setApp(snapshot),
        say,
      );
    },
    rename: options.rename,
    details: options.details,
    reveal: options.reveal,
    duplicate: () => {
      if (entry !== undefined) void duplicateBoard(bridge, entry).catch(say);
    },
    remove: () => {
      if (entry === undefined) return;
      void bridge.command("vault.entry.remove", { entry: entry.id }, TREE_CHANGE).then((change) => {
        useAppStore.getState().setEntries(change.entries);
        useAppStore.getState().openBoard(null);
      }, say);
    },
  };
}

/**
 * Adds the sample project: the project, each of its boards, and each board's blocks, every
 * step a registered command. Answers the project's tree id.
 */
export async function addSampleProject(
  bridge: Bridge,
  tree: (command: string, input: Record<string, unknown>) => Promise<TreeChange>,
): Promise<string | null> {
  const project = (await tree("vault.project.create", { name: sampleProjectName() })).created;
  if (project === null) return null;
  for (const board of sampleBoards()) {
    const made = await tree("vault.board.create", { name: board.name, parent: project });
    const document = made.entries.find((entry) => entry.id === made.created)?.documentId;
    if (document === null || document === undefined) continue;
    await bridge.call("board.run", {
      board: document,
      commands: sampleCalls(board, () => newItemId("b")),
      note: null,
    });
  }
  return project;
}

/**
 * Runs `app.vault.create` or `app.vault.open` for the main menu's vault dialogs (#1380) and shows
 * what the core answers. Another vault on screen starts on its Home, past onboarding and Settings;
 * a folder whose vault another window holds brings that window forward and leaves this one as it
 * was. A refusal rejects, for the dialog to show.
 */
export async function showVaultFrom(
  bridge: Bridge,
  command: "app.vault.create" | "app.vault.open",
  input: Record<string, unknown>,
): Promise<void> {
  const before = useAppStore.getState().app?.vault?.id ?? null;
  const snapshot = await bridge.command(command, input, APP_SNAPSHOT);
  const { setApp, setOnboarding, openSettings, openBoard } = useAppStore.getState();
  setApp(snapshot);
  if ((snapshot.vault?.id ?? null) === before) return;
  setOnboarding(null);
  openSettings(null);
  openBoard(null);
}

/**
 * The id of the entry a vault command made; the vault answering none is a failure to say, not an
 * entry to go on with.
 */
export function madeId(change: { readonly created: string | null }): string {
  if (change.created === null) {
    throw new InvalidOperationError({ message: "the vault answered no entry for what it made" });
  }
  return change.created;
}
