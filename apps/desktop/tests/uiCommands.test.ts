/**
 * The gate from docs/architecture/mcp.md: every action the UI dispatches is a registered
 * command, so nothing exists for people that agents cannot do by name. The UI's sources are
 * read for every place that dispatches an action (the title bar's buttons, its script, the
 * resize handles and every bound function a page calls), and each action found must map to
 * a registered command or be a listed gesture.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { createRegistry } from "@notorious/commands";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { WINDOW_ACTIONS } from "@notorious/shell";
import { TITLE_BAR_ACTIONS, TITLE_BAR_BINDING } from "@notorious/ui";
import { BRIDGE_METHODS } from "@notorious/core";
import { GESTURE, SYNC, WINDOW_ACTION_COMMANDS, windowActionFor } from "../windowCommands.ts";

const registry = createRegistry();

/**
 * The folders whose code runs in a page.
 */
const UI_FOLDERS = ["../../../packages/ui/src", "../../../packages/app", "../ui"];

/**
 * The bound functions a page may call. Each is listed with how its actions are checked.
 */
const KNOWN_BINDINGS = new Set([
  TITLE_BAR_BINDING,
  "${TITLE_BAR_BINDING}",
  // The bridge: every request it takes is checked against BRIDGE_REQUESTS below.
  "notoriousRequest",
  "notoriousEvents",
]);

/**
 * What each request the page sends through the bridge is. `board.run` carries registered
 * commands (each read against its schema by the board actor) and `board.history` runs
 * `board.history.undo` or `board.history.redo`; `command.run` runs a registered vault or app
 * command, read against its schema by the core. Reads and presence are not actions, and nor is
 * `app.folder.choose` or `app.file.save`: they show Windows' folder or save dialog to the person, which an agent cannot answer
 * (ADR-0034), and the folder it answers is then used by a command. Nor is `app.agent.answer`:
 * it is the person's consent to an agent connecting, which an agent must never give itself
 * (ADR-0026). Nor is `app.close.seen`: the window saying it has asked whether to close after
 * Windows closed one without asking (ADR-0042), which changes nothing in a vault, nor is
 * `app.window.shown`: the window saying whether it is on screen (ADR-0032). The `replay.*`
 * methods read a copy of a board's history and change nothing in a vault, so they are reads.
 * `thread.post` is the person's message to a thread, which agents post with the MCP tool
 * `thread_post` (ADR-0056), and `thread.read` reads a thread's messages. `image.store` keeps a
 * picture file in the vault by its content as the command `vault.image.store` does for agents,
 * changing no board, and `image.read` reads one back (ADR-0117). `file.store` keeps a file
 * attached to a table's row in the vault by its content as the command `vault.file.store` does
 * for agents, changing no board until `board.table.row.attach` runs (ADR-0331). `search.query` reads the search
 * index and changes nothing (ADR-0149); agents reach the same index through `vault.search` (#1482).
 * `board.sync` reads which comment messages no other device holds yet and changes nothing
 * (ADR-0229). `solve.suggest` reads the words Solve knows that start with the word being typed in a note and
 * changes nothing (ADR-0161), and `solve.tokens` reads the category Solve gives each part of the
 * lines on screen, which the note's editor colors them by, and changes nothing (ADR-0162).
 * `board.vote` runs one step of the board's dot vote as the person, the steps the commands
 * `board.vote.start`, `place`, `take`, `end` and `cancel` are (ADR-0243), so it carries commands.
 */
const BRIDGE_REQUESTS: Readonly<Record<string, string>> = {
  "board.run": "commands",
  "board.history": "commands",
  "board.edit": "commands",
  "board.break": "commands",
  "board.vote": "commands",
  "app.state": "read",
  "app.close.check": "read",
  "board.open": "read",
  "board.sync": "read",
  "activity.list": "read",
  "replay.open": "read",
  "replay.seek": "read",
  "replay.timeline": "read",
  "replay.compare": "read",
  "replay.close": "read",
  "thread.read": "read",
  "thread.post": "message",
  "board.presence": "presence",
  "command.run": "commands",
  "app.folder.choose": "dialog",
  "app.file.save": "dialog",
  "app.agent.answer": "consent",
  "app.close.seen": "window",
  "app.window.shown": "window",
  "image.store": "picture",
  "image.read": "read",
  "file.store": "file",
  "search.query": "read",
  // What a result says (its title and snippet) reads boards, and a content window reads a heavy
  // block's content a part at a time (ADR-0437, ADR-0478); closing one releases what it holds.
  "search.describe": "read",
  "content.window.open": "read",
  "content.window.close": "read",
  "solve.suggest": "read",
  "solve.tokens": "read",
  "board.image.answer": "picture",
};

/**
 * Every TypeScript file under `folder`, at any depth.
 */
async function* sourceFiles(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) yield* sourceFiles(path);
    else if (/\.tsx?$/.test(entry.name)) yield path;
  }
}

/**
 * Every place in the UI's sources that dispatches an action, as [file, action].
 */
async function dispatchedActions(): Promise<
  { actions: [string, string][]; bindings: [string, string][] }
> {
  const actions: [string, string][] = [];
  const bindings: [string, string][] = [];
  for (const folder of UI_FOLDERS) {
    const root = fromFileUrl(new URL(folder, import.meta.url));
    for await (const path of sourceFiles(root)) {
      if (path.includes(".test.") || path.includes(".stories.")) continue;
      const source = await Deno.readTextFile(path);
      const patterns = [
        /data-window-action="([^"]+)"/g,
        /\bsend\("([^"]+)"\)/g,
        /\["(resize[A-Za-z]+)", "[nsew]+"\]/g,
        /\bdispatch\("([^"]+)"/g,
      ];
      for (const pattern of patterns) {
        for (const match of source.matchAll(pattern)) actions.push([path, present(match[1])]);
      }
      // A page names its bound function directly, or through a constant in a template.
      for (const match of source.matchAll(/window\.bindings\.(\$\{\w+\}|\w+)/g)) {
        bindings.push([path, present(match[1])]);
      }
    }
  }
  return { actions, bindings };
}

/**
 * The dispatched actions that are neither a registered command nor a listed gesture.
 */
function notCommands(actions: readonly [string, string][]): string[] {
  const offenders: string[] = [];
  for (const [file, action] of actions) {
    // A command name dispatched directly must be registered; a title bar action must map to one.
    const known = WINDOW_ACTIONS.find((name) => name === action);
    const mapped = known === undefined ? action : WINDOW_ACTION_COMMANDS[known];
    if (mapped === GESTURE || mapped === SYNC) continue;
    if (registry.get(mapped) === undefined) offenders.push(`${file} dispatches ${action}`);
  }
  return offenders;
}

Deno.test("ui gate: every action the UI dispatches is a registered command or a listed gesture", async () => {
  const { actions } = await dispatchedActions();
  assert(actions.length >= 10, "the scan finds the title bar's actions");
  assertEquals(notCommands(actions), []);
});

Deno.test("ui gate: an action that is not a command fails the gate", () => {
  const actions: [string, string][] = [
    ["page.ts", "minimize"],
    ["page.ts", "startDrag"],
    ["page.ts", "board.block.move"],
    ["page.ts", "fly"],
    ["page.ts", "board.block.fly"],
    ["page.ts", "__proto__"],
  ];
  assertEquals(notCommands(actions), [
    "page.ts dispatches fly",
    "page.ts dispatches board.block.fly",
    "page.ts dispatches __proto__",
  ]);
});

Deno.test("ui gate: pages call only the bound functions the gate knows how to check", async () => {
  const { bindings } = await dispatchedActions();
  assert(bindings.length > 0, "the scan finds the title bar's bound function");
  for (const [file, name] of bindings) {
    assert(
      KNOWN_BINDINGS.has(name),
      `${file} calls window.bindings.${name}, which the gate does not check`,
    );
  }
});

Deno.test("ui gate: the title bar, the shell and the command table list the same actions", () => {
  assertEquals([...TITLE_BAR_ACTIONS].sort(), [...WINDOW_ACTIONS].sort());
  assertEquals(Object.keys(WINDOW_ACTION_COMMANDS).sort(), [...WINDOW_ACTIONS].sort());
  // Every window command is reachable from the title bar, and maps back to its action.
  for (const command of registry.list().filter((command) => command.kind === "window")) {
    const action = windowActionFor(command.name);
    assert(action !== undefined, `${command.name} has no title bar action`);
    assertEquals(WINDOW_ACTION_COMMANDS[action], command.name);
  }
  assertEquals(windowActionFor("board.block.move"), undefined);
  assertEquals(windowActionFor("__proto__"), undefined);
});

Deno.test("windowActionFor: hostile: markers, prototype names and near misses name no action", async () => {
  await expectPrototypeUntouched(() => {
    const odd = [
      GESTURE,
      SYNC,
      "",
      " app.window.close",
      "APP.WINDOW.CLOSE",
      "app.window.close\u200b",
    ];
    for (const name of [...odd, ...PROTOTYPE_WORDS, ...TEXT_EDGES, ...WINDOW_ACTIONS]) {
      assertEquals(windowActionFor(name), undefined, JSON.stringify(name).slice(0, 40));
    }
  });
});

Deno.test("ui gate: every request the page sends through the bridge is accounted for", () => {
  assertEquals([...BRIDGE_METHODS].sort(), Object.keys(BRIDGE_REQUESTS).sort());
  assert(
    registry.get("board.history.undo") !== undefined &&
      registry.get("board.history.redo") !== undefined,
  );
});
