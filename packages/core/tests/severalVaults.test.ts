/**
 * @module
 * The core holds several vaults at once (#256, core step 4): an agent keeps working in a vault
 * after the person opens another, its listings and connections stay inside the vault it was let
 * into, the same vault reached through two paths is held once while a copy of it is refused,
 * a vault moved while an agent works in it loses nothing, and closing the app saves every vault
 * it holds.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  eventually,
  EVENTUALLY_LIMIT_MS,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  removeWithRetry,
  renameWithRetry,
} from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import type { McpEndpoint } from "@notorious/mcp-gateway";
import { boardFolder, MemoryAppState, newId, TEMPORARY_SUFFIX } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { READ_ONLY_MESSAGES } from "../src/boardReadOnly.ts";
import { startAgentEndpoint } from "../src/agents.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { cursorNow, follow } from "../testing.ts";

/**
 * Two vaults made in a temporary folder, each with one board, and the core holding them. The
 * second is on screen when `run` starts.
 */
interface TwoVaults {
  readonly core: AppCore;
  readonly root: string;
  readonly appState: MemoryAppState;
  readonly first: { readonly id: string; readonly path: string; readonly board: string };
  readonly second: { readonly id: string; readonly path: string; readonly board: string };
}

/**
 * The text field `key` of an answer, failing the test when it has none.
 */
function textOf(value: unknown, ...path: string[]): string {
  let at = value;
  for (const key of path) at = typeof at === "object" && at !== null ? Reflect.get(at, key) : null;
  if (typeof at !== "string") throw new Error(`no ${path.join(".")} in ${JSON.stringify(value)}`);
  return at;
}

/**
 * Makes a vault called `name` with one board, shown in the window.
 */
async function makeVault(core: AppCore, root: string, name: string) {
  const made = await core.runCommand("app.vault.create", { name, location: root });
  const board = textOf(await runBoardCommand(core, { name: "Plan" }), "board");
  return { id: textOf(made, "vault", "id"), path: textOf(made, "vault", "path"), board };
}

async function withTwoVaults(run: (vaults: TwoVaults) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-vaults-" }));
  const appState = new MemoryAppState();
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    const first = await makeVault(core, root, "Research");
    const second = await makeVault(core, root, "Personal");
    await run({ core, root, appState, first, second });
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * A note with id `id`.
 */
function note(id: string, text = "1 + 1") {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text } },
  };
}

/**
 * An agent connected to `board` in `vault`, as the MCP endpoint connects one.
 */
async function agentOn(core: AppCore, board: string, vault: string): Promise<CollaborationClient> {
  const agent = new CollaborationClient(await core.connectAgent(board, vault));
  await agent.hello({ kind: "agent", name: "Research agent" });
  await agent.subscribe(board);
  return agent;
}

/**
 * The block ids on `board` of the vault in `path`, read by a fresh core from disk.
 */
async function savedBlocks(root: string, path: string, board: string): Promise<string[]> {
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Reader", defaultLocation: root },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.open", { path });
    return (await core.openBoard(board)).blocks.map((block) => block.id).sort();
  } finally {
    await core.close();
  }
}

/**
 * Waits until `ready` holds, however long a busy machine takes (#1223).
 */
async function until(ready: () => boolean): Promise<void> {
  await eventually(ready, "the core's state", EVENTUALLY_LIMIT_MS, 25);
}

/**
 * How many chunks this vault's worker has written of `board` in the vault at `path`; a chunk
 * still being written is not counted.
 */
async function chunksOf(path: string, board: string): Promise<number> {
  let count = 0;
  const changes = join(path, boardFolder(board), "changes");
  for await (const writer of Deno.readDir(changes)) {
    for await (const chunk of Deno.readDir(join(changes, writer.name))) {
      if (!chunk.name.endsWith(TEMPORARY_SUFFIX)) count++;
    }
  }
  return count;
}

Deno.test("vaults: an agent keeps editing in one vault while the person opens another", async () => {
  await withTwoVaults(async ({ core, root, first, second }) => {
    // The second vault was shown last, so the first was let go: nothing held it.
    assertEquals(core.attachedVaults, [second.id]);
    await core.runCommand("app.vault.open", { path: first.path });
    const agent = await agentOn(core, first.board, first.id);
    assertEquals((await agent.run(first.board, [note("a1")])).type, "done");
    // The person opens the other vault; the agent's vault stays open behind it.
    await core.runCommand("app.vault.open", { path: second.path });
    assertEquals(core.openVaultId, second.id);
    assertEquals(core.attachedVaults.sort(), [first.id, second.id].sort());
    assertEquals((await agent.run(first.board, [note("a2")])).type, "done");
    assertEquals(core.boards().map((board) => board.id), [second.board]);
    // Once the agent leaves, the first vault is let go, and everything it wrote is saved.
    agent.close();
    await until(() => core.attachedVaults.length === 1);
    assertEquals(core.attachedVaults, [second.id]);
    // The vault leaves the list as it starts to close; its save is waited for before reading.
    await core.vaultsLetGo();
    assertEquals(await savedBlocks(root, first.path, first.board), ["a1", "a2"]);
  });
});

Deno.test("vaults: a vault opened again while it is let go waits for its save (#386)", async () => {
  await withTwoVaults(async ({ core, root, first }) => {
    const agent = await agentOn(core, first.board, first.id);
    for (let index = 0; index < 20; index++) {
      assertEquals((await agent.run(first.board, [note(`a${index}`)])).type, "done");
    }
    // The person opens the vault the moment the agent leaves, while it is being let go.
    agent.close();
    await eventually(
      () => !core.attachedVaults.includes(first.id),
      "the vault let go",
      EVENTUALLY_LIMIT_MS,
      1,
    );
    await core.runCommand("app.vault.open", { path: first.path });
    const shown = (await core.openBoard(first.board)).blocks.map((block) => block.id);
    assertEquals(shown.length, 20);
    // The second worker carried on from the first one's last chunk: an edit after it saves too.
    const again = await agentOn(core, first.board, first.id);
    assertEquals((await again.run(first.board, [note("b")])).type, "done");
    again.close();
    await core.runCommand("app.vault.open", { path: join(root, "Personal") });
    await core.vaultsLetGo();
    assertEquals((await savedBlocks(root, first.path, first.board)).length, 21);
  });
});

Deno.test("vaults: waiting for vaults to be let go with none closing answers at once", async () => {
  await withTwoVaults(async ({ core }) => {
    await core.vaultsLetGo();
    await Promise.all([core.vaultsLetGo(), core.vaultsLetGo()]);
  });
});

Deno.test("vaults: an agent lists and reaches only the vault it was let into", async () => {
  await withTwoVaults(async ({ core, first, second }) => {
    // The first vault is not attached; listing it for its agent attaches it again.
    assertEquals(await core.agentBoards(first.id), [{ id: first.board, name: "Plan" }]);
    assertEquals(core.attachedVaults.sort(), [first.id, second.id].sort());
    assertEquals(await core.agentBoards(second.id), [{ id: second.board, name: "Plan" }]);
    assertEquals(await core.agentBoards(null), [{ id: second.board, name: "Plan" }]);
    // A board of the other vault is refused by name, whichever way it is named.
    await assertRejects(() => core.connectAgent(second.board, first.id), Error, "no board");
    await assertRejects(() => core.connectAgent(first.board, second.id), Error, "no board");
    await assertRejects(() => core.connectAgent(first.board, null), Error, "no board");
    // A vault command runs in the agent's vault, and the vault on screen is untouched.
    const project = textOf(
      await core.runAgentCommand("vault.project.create", { name: "Notes project" }, first.id),
      "created",
    );
    const made = await core.runAgentCommand(
      "vault.board.create",
      { name: "Notes", parent: project },
      first.id,
    );
    assert(textOf(made, "board") !== "");
    assertEquals((await core.agentBoards(first.id)).length, 2);
    // The agent is told of the project it made, with its id and the board in it (#3970), and of
    // none of the other vault's.
    const projects = await core.agentProjects(first.id);
    assertEquals(
      projects.filter((listed) => listed.id === project).map((listed) => listed.boards),
      [[textOf(made, "board")]],
    );
    assertEquals(
      (await core.agentProjects(second.id)).some((listed) => listed.id === project),
      false,
    );
    assertEquals(core.boards().length, 1);
    await assertRejects(
      () => core.runAgentCommand("app.vault.forget", { vault: second.id }, first.id),
      Error,
      "not a vault command",
    );
  });
});

Deno.test("vaults: hostile vault ids are refused by name, and reach nothing", async () => {
  await withTwoVaults(async ({ core, second }) => {
    await expectPrototypeUntouched(async () => {
      for (const vault of [...PROTOTYPE_WORDS, "", "01JB8Q0000000000000000000X", "../x"]) {
        await assertRejects(() => core.agentBoards(vault), Error, "not known", vault);
        await assertRejects(() => core.connectAgent(second.board, vault), Error, "not known");
        await assertRejects(
          () => core.runAgentCommand("vault.board.create", { name: "x", parent: "1@1" }, vault),
          Error,
          "not known",
        );
      }
    });
    assertEquals(core.attachedVaults, [second.id]);
  });
});

/**
 * Copies folder `from` and everything in it to `to`, file by file, on every system: no `cp`,
 * which Windows has only beside Git Bash.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) await copyFolder(source, target);
    else if (entry.isFile) await Deno.copyFile(source, target);
  }
}

Deno.test("vaults: one vault reached through a link is held once, and a copy is refused", async () => {
  await withTwoVaults(async ({ core, root, first, second }) => {
    const link = join(root, "Link to Research");
    await Deno.symlink(first.path, link);
    await core.runCommand("app.vault.open", { path: first.path });
    const agent = await agentOn(core, first.board, first.id);
    await core.runCommand("app.vault.open", { path: second.path });
    // Through the link, the attached vault is shown as it is, with no second worker.
    await core.runCommand("app.vault.open", { path: link });
    assertEquals(core.openVaultId, first.id);
    // The second vault, left with nothing holding it, is let go.
    assertEquals(core.attachedVaults, [first.id]);
    // A copy carries the same identity in another folder: refused while the first is open.
    const copy = join(root, "Research copy");
    await copyFolder(first.path, copy);
    await assertRejects(
      () => core.runCommand("app.vault.open", { path: copy }),
      Error,
      "already open",
    );
    assertEquals(core.openVaultId, first.id);
    agent.close();
  });
});

Deno.test("vaults: a vault moved while an agent works in it refuses its edits by name and loses nothing", async () => {
  await withTwoVaults(async ({ core, root, first, second }) => {
    await core.runCommand("app.vault.open", { path: first.path });
    const agent = await agentOn(core, first.board, first.id);
    const before = await chunksOf(first.path, first.board).catch(() => 0);
    assertEquals((await agent.run(first.board, [note("kept")])).type, "done");
    // Windows refuses to move a folder while a file in it is open, as a save holds its chunk
    // open, so the person moves it once the note is on disk, as Explorer would let them (#1223).
    await eventually(
      async () => (await chunksOf(first.path, first.board).catch(() => 0)) > before,
      "the agent's note saved",
    );
    await core.runCommand("app.vault.open", { path: second.path });
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    const moved = join(root, "Moved research");
    await renameWithRetry(first.path, moved);
    // The health report names the moved vault, not the one on screen.
    await until(() =>
      events.some((event) =>
        event.type === "vault.health" && event.vault === first.id && event.health.reach !== "ok"
      )
    );
    stop();
    assertEquals((await core.snapshot()).health.reach, "ok", "the vault on screen is fine");
    // The board is read-only while its vault can't be reached (ADR-0109): the agent's edit is
    // refused by name, and the edit it made before is kept and saved once the person locates
    // the vault.
    const refused = await agent.run(first.board, [note("refused")]);
    assert(refused.type === "refused" && refused.code === "not_allowed", JSON.stringify(refused));
    assertEquals(refused.message, READ_ONLY_MESSAGES.vault_moved);
    agent.close();
    await until(() => core.attachedVaults.length === 1);
    await core.runCommand("app.vault.open", { path: moved, expect: first.id });
    assertEquals((await core.openBoard(first.board)).blocks.map((block) => block.id), ["kept"]);
  });
});

Deno.test("vaults: closing the app with three vaults attached saves all three", async () => {
  await withTwoVaults(async ({ core, root, first, second }) => {
    const third = await makeVault(core, root, "Work");
    const agents = [
      await agentOn(core, first.board, first.id),
      await agentOn(core, second.board, second.id),
    ];
    assertEquals(core.attachedVaults.length, 3);
    for (const [index, agent] of agents.entries()) {
      const board = index === 0 ? first.board : second.board;
      assertEquals((await agent.run(board, [note(`agent${index}`)])).type, "done");
    }
    assertEquals((await core.run(third.board, [note("person")], null)).ok, true);
    await core.close();
    assertEquals(await savedBlocks(root, first.path, first.board), ["agent0"]);
    assertEquals(await savedBlocks(root, second.path, second.board), ["agent1"]);
    assertEquals(await savedBlocks(root, third.path, third.board), ["person"]);
  });
});

Deno.test("vaults: the page hears only the vault it shows", async () => {
  await withTwoVaults(async ({ core, first, second }) => {
    const bridge = new PageBridge(core);
    try {
      await follow(bridge, `vault/${second.id}`);
      const cursor = await cursorNow(bridge);
      // An agent makes a board in the vault behind the window: the page is told nothing.
      const hidden = await core.runAgentCommand("vault.project.create", { name: "Hid" }, first.id);
      await core.runAgentCommand(
        "vault.board.create",
        { name: "Hidden", parent: textOf(hidden, "created") },
        first.id,
      );
      await runBoardCommand(core, { name: "Shown" });
      const { events } = await bridge.next(cursor);
      const trees = events.filter((event) => event.name === "vault.tree");
      assert(trees.length > 0);
      assert(trees.every((event) => event.topic === `vault/${second.id}`));
      const names = textOf(JSON.stringify(trees.at(-1)?.data));
      assert(names.includes("Shown") && !names.includes("Hidden"));
    } finally {
      bridge.close();
    }
  });
});

/**
 * Calls one MCP tool as an agent would, over HTTP, in a fresh session.
 */
async function callTool(endpoint: McpEndpoint, name: string, args: unknown): Promise<unknown> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const post = (body: unknown) =>
    fetch(endpoint.url, { method: "POST", headers, body: JSON.stringify(body) });
  // Start a session and keep its id for every later request.
  const started = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Planner" } },
  });
  headers["mcp-session-id"] = started.headers.get("mcp-session-id") ?? "";
  await started.body?.cancel();
  await (await post({ jsonrpc: "2.0", method: "notifications/initialized" })).body?.cancel();
  // Call the tool, then end the session so the agent's connection closes.
  const reply = await post({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const body: unknown = await reply.json();
  await (await fetch(endpoint.url, { method: "DELETE", headers })).body?.cancel();
  return typeof body === "object" && body !== null && "result" in body ? body.result : body;
}

Deno.test("vaults: through the MCP endpoint an agent's tools stay in its own vault", async () => {
  await withTwoVaults(async ({ core, first, second }) => {
    const endpoint = startAgentEndpoint({
      connect: (board, vault) => core.connectAgent(board, vault),
      boards: { list: (vault) => core.agentBoards(vault) },
      vault: (command, input, vault) => core.runAgentCommand(command, input, vault),
      // The person let this agent into the first vault, though the second is on screen.
      access: () => ({ scope: { readOnly: false, boards: "all", vault: first.id } }),
      port: 0,
    });
    try {
      const listed = JSON.stringify(await callTool(endpoint, "board_list", {}));
      assert(listed.includes(first.board) && !listed.includes(second.board), listed);
      const added = await callTool(endpoint, "board_block_add", {
        board: first.board,
        block: note("mcp").input.block,
      });
      assertEquals(Reflect.get(Object(added), "isError"), undefined, JSON.stringify(added));
      const outside = await callTool(endpoint, "board_block_add", {
        board: second.board,
        block: note("nope").input.block,
      });
      assertEquals(Reflect.get(Object(outside), "isError"), true, JSON.stringify(outside));
      assertEquals((await core.openBoard(second.board)).blocks, []);
    } finally {
      await endpoint.close();
    }
  });
});
