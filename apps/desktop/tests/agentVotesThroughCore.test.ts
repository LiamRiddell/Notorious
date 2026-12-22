/**
 * @module
 * An agent's dot vote and reactions end to end through a core composed as the app composes it
 * (#1605, ADR-0364): the plugin packages' commands in the core's registry, the app's board worker
 * planning them, and the agent gateway built over the core as the agent endpoint builds it. An
 * agent starts a vote, places a dot and ends it, and reacts to a sticky and takes the reaction
 * back, each landing on the board; with the voting plugin off, then the presence plugin off, the
 * same calls are refused by name and change nothing. Hostile: a dot on a block that is not there,
 * and a reaction that is not one emoji.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually, present } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, createAgentGateway } from "@notorious/core";
import { AgentSession, type McpGateway } from "@notorious/mcp-gateway";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

// The board-reading workers start from the app's entries, which join every plugin's model part (a
// sticky's among them, ADR-0384), as the app's core starts them.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The thumbs up emoji, the reaction the agent sends.
 */
const THUMBS_UP = "\u{1F44D}";

/**
 * Each call's request id, used once in a session.
 */
let nextId = 10;

/**
 * Calls a tool as the agent: whether it was refused, and its text when it was.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly refused: boolean; readonly text: string }> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const error = response !== null && "error" in response ? response.error : undefined;
  return {
    refused: error !== undefined || (isRecord(result) && result["isError"] === true),
    text: JSON.stringify(result ?? error ?? null),
  };
}

/**
 * A core composed as the app composes it, with a vault holding one board with sticky `s`, and an
 * agent session on the gateway the agent endpoint would serve; closed after `run`.
 */
async function withAgent(
  run: (core: AppCore, gateway: McpGateway, session: AgentSession, board: string) => Promise<void>,
): Promise<void> {
  // The core as the app composes it: the plugin packages' commands and the app's board worker.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-agent-votes-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      // The developer switch: this plugin is held back from the public alpha (ADR-0403).
      unreleasedPlugins: true,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    await core.createVault("Votes", join(root, "Documents"));
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    const board = present((await core.createBoard("Plan", project, null)).board, "the board");
    const sticky = { id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Ship" };
    assert(
      (await core.run(board, [{ command: "board.block.add", input: { block: sticky } }], null)).ok,
    );
    // The gateway the agent endpoint serves, over the core's registry and its board actors.
    const gateway = createAgentGateway({
      registry: core.commands,
      connect: (target, vault) => core.connectAgent(target, vault),
      boards: {
        list: (vault) => core.agentBoards(vault),
        vaultBoards: (vault) => core.agentVaultBoards(vault),
      },
    });
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
    const session =
      gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start).session;
    assert(session instanceof AgentSession);
    gateway.attach(session, () => {});
    await run(core, gateway, session, board);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Sticky `s` as the core holds it now.
 */
async function stickyOf(core: AppCore, board: string) {
  const snapshot = await core.openBoard(board);
  return present(snapshot.blocks.find((block) => block.id === "s"), "s");
}

Deno.test("agent votes: an agent's dot vote and reactions plan in the app's board worker and land", async () => {
  await withAgent(async (core, gateway, session, board) => {
    const started = await call(gateway, session, "board_vote_start", { board, dots: 2 });
    assertEquals(started.refused, false, started.text);
    const placed = await call(gateway, session, "board_vote_place", { board, id: "s" });
    assertEquals(placed.refused, false, placed.text);
    const stray = await call(gateway, session, "board_vote_place", { board, id: "gone" });
    assertEquals(stray.refused, true, "a block that is not on the board takes no dot");
    const ended = await call(gateway, session, "board_vote_end", { board });
    assertEquals(ended.refused, false, ended.text);
    // The board worker's change reaches the core's copy of the board a moment later.
    await eventually(
      async () => (await stickyOf(core, board)).votes === 1,
      "the dot on the sticky",
    );
    const react = { board, id: "s", emoji: THUMBS_UP, on: true };
    const reacted = await call(gateway, session, "board_block_react", react);
    assertEquals(reacted.refused, false, reacted.text);
    await eventually(
      async () =>
        (await stickyOf(core, board)).reactions?.map((one) => one.emoji).join() === THUMBS_UP,
      "the reaction on the sticky",
    );
    const by = (await stickyOf(core, board)).reactions?.[0]?.by;
    assertEquals(by, [{ kind: "agent", name: "Planner" }], "under the agent's own name");
    const twoEmoji = await call(gateway, session, "board_block_react", {
      ...react,
      emoji: THUMBS_UP + THUMBS_UP,
    });
    assertEquals(twoEmoji.refused, true, "two emoji are not one reaction");
    const back = await call(gateway, session, "board_block_react", { ...react, on: false });
    assertEquals(back.refused, false, back.text);
    await eventually(
      async () => (await stickyOf(core, board)).reactions === undefined,
      "the reaction taken back",
    );
  });
});

Deno.test("agent votes: with the voting plugin off, then presence off, the same calls are refused by name", async () => {
  await withAgent(async (core, gateway, session, board) => {
    await core.runCommand("app.plugin.set", { name: "voting", value: "off" });
    const vote = await call(gateway, session, "board_vote_start", { board, dots: 2 });
    assertEquals(vote.refused, true, "a vote is no tool while voting is off");
    assert(
      vote.text.includes("board_vote_start") || vote.text.includes("board.vote.start"),
      vote.text,
    );
    await core.runCommand("app.plugin.set", { name: "presence", value: "off" });
    const react = await call(gateway, session, "board_block_react", {
      board,
      id: "s",
      emoji: THUMBS_UP,
      on: true,
    });
    assertEquals(react.refused, true, "a reaction is no tool while presence is off");
    assert(
      react.text.includes("board_block_react") || react.text.includes("board.block.react"),
      react.text,
    );
    // Switching a plugin reopens the boards, so the core's copy answers a moment later: read it
    // when the sticky is there, never at once (a read too early finds an empty board).
    await eventually(
      async () => (await core.openBoard(board)).blocks.some((block) => block.id === "s"),
      "the sticky on the board again",
    );
    const sticky = await stickyOf(core, board);
    assertEquals([sticky.votes, sticky.reactions], [undefined, undefined], "nothing changed");
    // Turned on again, the agent votes as before.
    await core.runCommand("app.plugin.set", { name: "voting", value: "on" });
    const again = await call(gateway, session, "board_vote_start", { board, dots: 1 });
    assertEquals(again.refused, false, again.text);
  });
});
