/**
 * @module
 * Approvals and per-turn undo through a real core (agent chat step 10, ADR-0541, ADR-0542): the
 * built-in agent's change waits for the person at a card, and no write of the turn reaches the board
 * before they allow it; Don't allow and Stop leave the board as it was and tell the agent by name;
 * Undo puts a whole turn back as one step except blocks another writer changed since (which stay and
 * are counted); Redo leaves the board as it was after the turn; a second Undo does nothing; and an
 * answer, an Undo or a Redo from another window, with another run's id or a hostile one is refused by
 * name and changes nothing. The model is scripted; the board, the gateway, the history and the writer
 * are the real ones.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { CALL_TOOL } from "../src/agentToolCalls.ts";
import type { ModelCall, ModelOutcome } from "../src/modelProvider.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { withTurns } from "./turnsFromComplete.ts";
import {
  ask,
  askBoard,
  command,
  cursorNow,
  follow,
  nextEvent,
  recordOf,
  send,
  treeChangeOf,
} from "../testing.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";

const KEY = "sk-SECRETKEY-0123456789";

/**
 * One step of a scripted model: what it answers to the call it is given.
 */
type Step = (call: ModelCall) => ModelOutcome | Promise<ModelOutcome>;

/**
 * A model source that answers each step in turn, the last again once they run out, and records
 * every call.
 */
function scripted(...steps: Step[]) {
  const seen: ModelCall[] = [];
  const models: ModelSource = withTurns({
    available: true,
    complete: async (call) => {
      seen.push(call);
      const step = steps[Math.min(seen.length, steps.length) - 1];
      return step === undefined ? { ok: true, text: "Done." } : await step(call);
    },
  });
  return { seen, models };
}

/**
 * The board the run works on, as the conversation names it.
 */
function boardOf(call: ModelCall): string {
  const named = /You work on board ([0-9A-Z]{26})\./.exec(call.messages[1]?.content ?? "");
  return named?.[1] ?? "";
}

/**
 * A step that asks for `name` through call_tool with the arguments `args` makes of the board.
 */
function calls(
  name: string,
  args: (board: string) => unknown,
  id = "c1",
): Step {
  return (call) => ({
    ok: true,
    text: "",
    calls: [{
      id,
      name: CALL_TOOL,
      arguments: JSON.stringify({ name, arguments: args(boardOf(call)) }),
    }],
  });
}

/**
 * A step that answers in words.
 */
function says(text: string): Step {
  return () => ({ ok: true, text });
}

/**
 * The last tool result the model was sent.
 */
function lastResult(call: ModelCall | undefined): string {
  const results = (call?.messages ?? []).filter((message) => message.role === "tool");
  return results.at(-1)?.content ?? "";
}

/**
 * A core with a model added, a vault, and a board of two stickies, closed after `run`.
 */
async function withBoard(
  models: ModelSource,
  run: (core: AppCore, bridge: PageBridge, board: string, model: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-acts-" }));
  const core = await AppCore.start({
    ...STICKY_CORE,
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    models,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    // A model, a vault and a board, followed as the page follows it.
    const add = {
      provider: "hosted",
      model: "gpt-5",
      endpoint: "https://m.example.com/v1",
      key: KEY,
    };
    const model = await setUpModel(core, add);
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const board = present(treeChangeOf(await askBoard(bridge, { name: "Plan" })).board, "board");
    await core.openBoard(board);
    await follow(bridge, `board/${board}`);
    // Two stickies the person added, waited for since the board batches its writes.
    const sticky = (id: string, text: string) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text } },
    });
    const commands = [sticky("s1", "Launch plan"), sticky("s2", "Budget is tight")];
    await ask(bridge, { type: "board.run", board, commands, note: null });
    await blocksAre(core, board, 2);
    await run(core, bridge, board, model);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Waits until the board holds `count` blocks, since the board batches its writes.
 */
async function blocksAre(core: AppCore, board: string, count: number): Promise<void> {
  for (let tries = 0; tries < 200; tries++) {
    if ((await core.openBoard(board)).blocks.length === count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assertEquals((await core.openBoard(board)).blocks.length, count);
}

/**
 * The thread's messages as kind, author and text.
 */
async function threadOf(
  core: AppCore,
  thread: string | null,
): Promise<Array<[string, string, string]>> {
  const page = await core.threadRead(present(thread, "the thread"), null, 50, null);
  return page.messages.map((message) => [message.kind, message.author.name, message.text]);
}

/**
 * A person's move of a sticky, answered as the board answers it.
 */
async function personMoves(bridge: PageBridge, board: string, id: string) {
  const commands = [{ command: "board.block.move", input: { id, x: 500, y: 500 } }];
  return await ask(bridge, { type: "board.run", board, commands, note: null });
}

/**
 * A new sticky the agent adds.
 */
const NEW_STICKY = { id: "n1", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Hi" };

const RUN = "run-step10-0123456789";
const CHAT = "chat-step10-0123456789";

/**
 * Starts a turn that asks for `board_block_add` and answers in words, with the card of its run
 * followed: answers the card's request id once the card waits.
 */
async function startTurn(
  core: AppCore,
  bridge: PageBridge,
  board: string,
  model: string,
  extra: Record<string, unknown> = {},
) {
  const cursor = await cursorNow(bridge);
  await follow(bridge, `run/${RUN}`);
  const finished = core.askAgent({
    model,
    question: "Add a sticky",
    board,
    ids: [],
    run: RUN,
    chat: CHAT,
    ...extra,
  });
  // The card is told as the call is held, whose request id is the core's own.
  const card = await nextEvent(bridge, cursor, "run.approval");
  const request = String(recordOf(card.data)["request"]);
  return { finished, request, cursor };
}

const ADD = (board: string) => ({ board, block: NEW_STICKY });

Deno.test("approvals: no write of the turn reaches the board before the person allows it, and Undo then Redo put the board back as it was", async () => {
  const { models, seen } = scripted(calls("board_block_add", ADD), says("Added a sticky."));
  await withBoard(models, async (core, bridge, board, model) => {
    const { finished, request } = await startTurn(core, bridge, board, model);
    // Held: the board still has its two blocks, and the model has not been told the call ran.
    await new Promise((resolve) => setTimeout(resolve, 200));
    assertEquals((await core.openBoard(board)).blocks.length, 2);
    assertEquals(seen.length, 1);
    await ask(bridge, command("app.agent.run.answer", { run: RUN, request, answer: "once" }));
    const answer = await finished;
    assertEquals([answer.ok, answer.text], [true, "Added a sticky."]);
    await blocksAre(core, board, 3);
    const changes = present(answer.changes, "the turn's changes");
    assertEquals([changes.board, changes.blocks, changes.steps], [board, 1, 1]);
    const after = JSON.stringify((await core.openBoard(board)).blocks);
    // Undo: the sticky the turn added goes, as one step, and the person's two stay.
    const undone = await ask(bridge, command("app.agent.turn.undo", { turn: changes.turn }));
    assertEquals([undone["done"], undone["kept"], undone["refused"]], [true, 0, null]);
    await blocksAre(core, board, 2);
    // A second Undo of the same turn finds nothing to do.
    const again = await ask(bridge, command("app.agent.turn.undo", { turn: changes.turn }));
    assertEquals([again["done"], again["nothing"]], [false, true]);
    // Redo gives the turn back: the board is as it was after the turn.
    const redone = await ask(bridge, command("app.agent.turn.redo", { turn: changes.turn }));
    assertEquals([redone["done"], redone["refused"]], [true, null]);
    await blocksAre(core, board, 3);
    // Redo puts the block back with its place and words as the turn left them; the history credits
    // a block it brings back to the person who redid it, so the board is compared without authors.
    const withoutAuthor = (json: string) => json.replace(/"author":\{[^}]*\},/g, "");
    assertEquals(
      withoutAuthor(JSON.stringify((await core.openBoard(board)).blocks)),
      withoutAuthor(after),
    );
  });
});

Deno.test("approvals: Don't allow leaves the board as it was and tells the agent by name", async () => {
  const { models, seen } = scripted(calls("board_block_add", ADD), says("I was not allowed."));
  await withBoard(models, async (core, bridge, board, model) => {
    const { finished, request } = await startTurn(core, bridge, board, model);
    await ask(bridge, command("app.agent.run.answer", { run: RUN, request, answer: "deny" }));
    const answer = await finished;
    assertEquals(answer.changes, undefined);
    assertEquals((await core.openBoard(board)).blocks.length, 2);
    assert(lastResult(seen[1]).includes("Refused"), lastResult(seen[1]));
    const said = (await threadOf(core, answer.thread)).map(([, , text]) => text);
    assert(
      said.includes(
        "The agent was refused board_block_add: the person did not allow this change.",
      ),
      said.join(" | "),
    );
    // The chat is not allowed for later turns by saying no.
    await assertRejects(() => core.runCommand("app.agent.turn.undo", { turn: "none" }));
  });
});

Deno.test("approvals: Stop while the card waits refuses the call, expires the card and leaves the board alone", async () => {
  const { models } = scripted(calls("board_block_add", ADD), says("Never said."));
  await withBoard(models, async (core, bridge, board, model) => {
    const { finished, cursor } = await startTurn(core, bridge, board, model);
    const stopped = await ask(bridge, command("app.agent.run.stop", {}));
    assertEquals(stopped["stopped"], 1);
    const answer = await finished;
    assertEquals([answer.ok, answer.changes], [false, undefined]);
    assertEquals((await core.openBoard(board)).blocks.length, 2);
    const expired = await nextEvent(bridge, cursor, "run.end");
    assertEquals(recordOf(expired.data)["outcome"], "stopped");
  });
});

Deno.test("approvals: Undo leaves a block another writer changed since, and says how many", async () => {
  const { models } = scripted(
    calls("board_block_move", (board) => ({ board, id: "s2", x: 400, y: 400 })),
    says("Moved."),
  );
  await withBoard(models, async (core, bridge, board, model) => {
    // The person finished typing in the sticky, so it is free for the agent to move.
    await ask(bridge, { type: "board.edit", board, block: "s2", phase: "end" });
    const { finished, request } = await startTurn(core, bridge, board, model);
    await ask(bridge, command("app.agent.run.answer", { run: RUN, request, answer: "once" }));
    const answer = await finished;
    const turn = present(answer.changes, "changes").turn;
    // The agent's move is in the core's copy of the board before the person's comes after it.
    for (let tries = 0; tries < 200; tries++) {
      const there = (await core.openBoard(board)).blocks.find((each) => each.id === "s2");
      if (there?.x === 400) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    // The person moves the same sticky afterwards: it is theirs now.
    const moved = await personMoves(bridge, board, "s2");
    assertEquals(moved["ok"], true, JSON.stringify(moved));
    // The board batches its writes: the person's move is in the core's copy before Undo is asked.
    for (let tries = 0; tries < 200; tries++) {
      const moved = (await core.openBoard(board)).blocks.find((each) => each.id === "s2");
      if (moved?.x === 500) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const undone = await ask(bridge, command("app.agent.turn.undo", { turn }));
    assertEquals([undone["done"], undone["kept"]], [false, 1], JSON.stringify(undone));
    const s2 = (await core.openBoard(board)).blocks.find((each) => each.id === "s2");
    assertEquals([s2?.x, s2?.y], [500, 500], "the person's move stays");
  });
});

Deno.test("approvals: an answer, an Undo or a Redo that is not the person's own run's is refused by name and changes nothing", async () => {
  const { models } = scripted(calls("board_block_add", ADD), says("Added."));
  await withBoard(models, async (core, bridge, board, model) => {
    const { finished, request } = await startTurn(core, bridge, board, model);
    const hostile: Array<[string, string]> = [
      [RUN, "request-that-never-was"],
      ["run-another-0123456789", request],
      ...PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{8,64}$/.test(word)).map((word): [
        string,
        string,
      ] => [RUN, word]),
      [RUN, "x".repeat(10_000)],
    ];
    for (const [run, id] of hostile) {
      const refused = await sendCommand(bridge, "app.agent.run.answer", {
        run,
        request: id,
        answer: "once",
      });
      assertFalse(refused, `${run} ${id.slice(0, 20)} must be refused`);
    }
    // Another window cannot answer this window's card either.
    await assertRejects(() =>
      core.runCommand(
        "app.agent.run.answer",
        { run: RUN, request, answer: "once" },
        null,
        "other-window",
      )
    );
    assertEquals((await core.openBoard(board)).blocks.length, 2, "nothing ran");
    // The card still waits; the person's answer works.
    await ask(bridge, command("app.agent.run.answer", { run: RUN, request, answer: "once" }));
    const answer = await finished;
    const turn = present(answer.changes, "changes").turn;
    // Answered twice: refused.
    assertFalse(
      await sendCommand(bridge, "app.agent.run.answer", { run: RUN, request, answer: "chat" }),
    );
    // An Undo or a Redo of a turn this core did not run, or from another window, is refused.
    for (const name of ["app.agent.turn.undo", "app.agent.turn.redo"]) {
      for (const bad of ["T-none", "", ...PROTOTYPE_WORDS]) {
        assertFalse(await sendCommand(bridge, name, { turn: bad }), `${name} ${bad}`);
      }
      await assertRejects(() => core.runCommand(name, { turn }, null, "other-window"));
    }
  });
});

Deno.test("approvals: an agent over MCP is offered none of the commands that answer a card or undo a turn", async () => {
  const { models, seen } = scripted(says("Looked."));
  await withBoard(models, async (core, _bridge, board, model) => {
    await core.askAgent({ model, question: "Hi", board, ids: [], ask: false });
    const catalog = seen[0]?.messages[0]?.content ?? "";
    assert(catalog.includes("board_block_add"), "the agent has its tools");
    for (
      const name of ["app_chat", "app_agent", "app_provider", "approve", "turn_undo", "turn_redo"]
    ) {
      assertFalse(catalog.includes(name), `${name} is no tool of the agent`);
    }
  });
});

Deno.test("approvals: Undo of one turn takes back only that turn's changes, whatever the turns after it did", async () => {
  const added = (id: string, x: number) => (board: string) => ({
    board,
    block: { ...NEW_STICKY, id, x },
  });
  // One scripted model for both turns: each turn asks for a call and then says it is done.
  const { models } = scripted(
    calls("board_block_add", added("n1", 300)),
    says("First."),
    calls("board_block_add", added("n2", 600)),
    says("Second."),
  );
  await withBoard(models, async (core, bridge, board, model) => {
    const one = await startTurn(core, bridge, board, model);
    await ask(
      bridge,
      command("app.agent.run.answer", { run: RUN, request: one.request, answer: "once" }),
    );
    const turnOne = present((await one.finished).changes, "the first turn").turn;
    await blocksAre(core, board, 3);
    // A second turn of the same agent, in its own thread, adds another block (asking off).
    const again = await core.askAgent({ model, question: "More", board, ids: [], ask: false });
    assertEquals(again.ok, true);
    const turnTwo = present(again.changes, "the second turn").turn;
    assert(turnTwo !== turnOne, "each turn is its own thread");
    await blocksAre(core, board, 4);
    // Undo the first turn only: n1 goes, n2 and the person's blocks stay.
    const undone = await ask(bridge, command("app.agent.turn.undo", { turn: turnOne }));
    assertEquals(undone["done"], true, JSON.stringify(undone));
    await blocksAre(core, board, 3);
    const ids = (await core.openBoard(board)).blocks.map((each) => each.id).sort();
    assertEquals(ids, ["n2", "s1", "s2"]);
  });
});

Deno.test("approvals: quitting while a card waits ends the run, changes nothing and leaves no call held", async () => {
  const { models } = scripted(calls("board_block_add", ADD), says("Never said."));
  await withBoard(models, async (core, bridge, board, model) => {
    const { finished } = await startTurn(core, bridge, board, model);
    // Closing the app stops every run: the held call is refused and the run ends at once.
    core.stopAgents();
    const answer = await Promise.race([
      finished,
      new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 5_000)),
    ]);
    assert(answer !== "hung", "the run ended");
    assertEquals((await core.openBoard(board)).blocks.length, 2);
  });
});

Deno.test("approvals: a call for another board is refused by the scope, so the turn counts no change on it and Undo has nothing of it", async () => {
  const elsewhere = "01JB8Q0000000000000000OTHR";
  const { models } = scripted(
    calls("board_block_add", () => ({ board: elsewhere, block: NEW_STICKY })),
    says("Tried."),
  );
  await withBoard(models, async (core, _bridge, board, model) => {
    const answer = await core.askAgent({ model, question: "Add", board, ids: [], ask: false });
    assertEquals(answer.changes, undefined, "a refused call is no change");
    assertEquals((await core.openBoard(board)).blocks.length, 2);
  });
});

/**
 * Runs a command through the bridge as the page would; true when the core took it.
 */
async function sendCommand(bridge: PageBridge, name: string, input: unknown): Promise<boolean> {
  const reply = await send(bridge, { type: "command.run", command: name, input });
  return reply.ok;
}
