/**
 * @module
 * What the built-in agent sends to the model it is set to (#4108), through a real core with a
 * scripted model. The website's privacy pages, the FAQ and the agent's page say it in plain words,
 * and `tools/tests/securityPages.test.ts` holds the words: what the agent reads to answer goes to the
 * provider, the names of the people who worked on a board among it, and a read is never asked about.
 * A question that names a board reaches that board and no other, and one that names none reaches every
 * board of the vault. The chat names none on Home, and also with a board on screen once the person has
 * taken it off the question (`packages/plugin-ai-agent/tests/chatSend.test.ts`), which #4276 is to
 * change. An agent the person connected with the whole vault can read what they asked the built-in one
 * too, where that agent changed a board, which #4292 is to decide. A change to any of them fails here
 * first, so the pages are changed with it.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { eventually, present, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { ask, askBoard, command, treeChangeOf } from "../testing.ts";
import { agentRunners, startAgentEndpoint } from "../src/agents.ts";
import { CALL_TOOL } from "../src/agentToolCalls.ts";
import { AppCore } from "../src/appCore.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import type { ModelCall } from "../src/modelProvider.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";
import { withTurns } from "./turnsFromComplete.ts";

const RUN = "run-agentreads-0123456789";

/**
 * The words on the board on show, and on another board of the same vault.
 */
const SHOWN = "Anna earns 4711";
const OTHER = "Anna moves to Lisbon";

/**
 * The name the computer gives the person, which the app writes on what they make.
 */
const PERSON = "Samira Holt";

/**
 * One tool the scripted model calls, with its arguments.
 */
type Wanted = readonly [name: string, args: unknown];

/**
 * A model that calls each of `wanted` in turn for a question and then answers, keeping every request
 * it was sent.
 */
function calling(wanted: () => readonly Wanted[]) {
  const seen: ModelCall[] = [];
  const models: ModelSource = withTurns({
    available: true,
    complete: (call) => {
      // The question's calls answered so far say which one comes next.
      const question = call.messages.findLastIndex((message) => message.role === "user");
      const answered = call.messages.slice(question).filter((message) => message.role === "tool");
      const next = wanted()[answered.length];
      seen.push(call);
      if (next === undefined) return Promise.resolve({ ok: true, text: "Hello." });
      const [name, args] = next;
      return Promise.resolve({
        ok: true,
        text: "",
        calls: [{
          id: `call-${seen.length}`,
          name: CALL_TOOL,
          arguments: JSON.stringify({ name, arguments: args }),
        }],
      });
    },
  });
  return { seen, models };
}

/**
 * The two boards of the vault each test is asked in: the one on show, and another.
 */
interface Boards {
  readonly shown: string;
  readonly other: string;
}

/**
 * A core with a model, and a vault of two boards with one sticky each, closed after `run`.
 */
async function withTwoBoards(
  models: ModelSource,
  run: (core: AppCore, boards: Boards, model: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-reads-" }));
  const core = await AppCore.start({
    ...STICKY_CORE,
    appState: new MemoryAppState(),
    person: PERSON,
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    models,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    const model = await setUpModel(core, {
      provider: "hosted",
      model: "gpt-5",
      endpoint: "https://m.example.com/v1",
      key: "sk-SECRETKEY-0123456789",
    });
    await ask(bridge, command("app.vault.create", { name: "Work", location: join(root, "Work") }));
    const made: string[] = [];
    for (const [name, text] of [["Pay", SHOWN], ["Moves", OTHER]] as const) {
      const board = present(treeChangeOf(await askBoard(bridge, { name })).board, name);
      const block = { id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text };
      const added = await core.run(board, [{ command: "board.block.add", input: { block } }], null);
      assert(added.ok, name);
      made.push(board);
    }
    // The search index has read both boards before the agent asks it.
    await core.searchIdle();
    const [shown, other] = made;
    await run(core, { shown: present(shown, "Pay"), other: present(other, "Moves") }, model);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * What an agent the person connected gets for each of `calls`, one after the other, with a key for
 * `boards` that only reads: each answer whole, as the text that went over the network.
 */
async function connectedAgent(
  core: AppCore,
  boards: "all" | readonly string[],
  calls: readonly Wanted[],
): Promise<string[]> {
  const endpoint = startAgentEndpoint({
    ...agentRunners(core),
    access: () => ({ scope: { readOnly: true, boards } }),
    port: 0,
  });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  let id = 1;
  const post = async (method: string, params: unknown): Promise<string> => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: id++, method, params });
    const signal = AbortSignal.timeout(30_000);
    const reply = await fetch(endpoint.url, { method: "POST", headers, body, signal });
    // The session's id comes with the first answer and rides on every request after it.
    headers["mcp-session-id"] ??= reply.headers.get("mcp-session-id") ?? "";
    return await reply.text();
  };
  try {
    await post("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "Research", version: "1.0.0" },
    });
    const answers: string[] = [];
    for (const [name, args] of calls) {
      answers.push(await post("tools/call", { name, arguments: args }));
    }
    return answers;
  } finally {
    await endpoint.close();
  }
}

/**
 * Everything a model was sent, as one text.
 */
function sent(seen: readonly ModelCall[]): string {
  return seen.flatMap((call) => call.messages.map((message) => message.content)).join("\n");
}

/**
 * The names of what the page is told of the run while `run` runs, `run.approval` for a card that
 * asks the person among them.
 */
async function toldDuring(core: AppCore, run: () => Promise<unknown>): Promise<Set<string>> {
  const told = new Set<string>();
  const stop = core.listen((event) => {
    if (event.type !== "run.event") return;
    told.add(event.event.name);
    // Nobody answers a card here, so a run that asks for one is stopped rather than waited on.
    if (event.event.name === "run.approval") core.stopAgents();
  });
  try {
    await run();
  } finally {
    stop();
  }
  return told;
}

Deno.test("agent reads: a question that names a board sends its words to the model without a question to the person, and no other board's", async () => {
  let wanted: readonly Wanted[] = [];
  const { seen, models } = calling(() => wanted);
  await withTwoBoards(models, async (core, boards, model) => {
    wanted = [
      ["board_list", {}],
      ["vault_search", { query: "Anna" }],
      ["board_find", { board: boards.shown, query: "Anna" }],
      ["board_find", { board: boards.other, query: "Anna" }],
      ["vault_search", { query: "Lisbon", boards: [boards.other] }],
    ];
    // The person only says hello, with the chat on Ask before edits.
    const question = { model, question: "Hello again", board: boards.shown, ids: [] };
    const told = await toldDuring(
      core,
      () => core.askAgent({ ...question, run: RUN, chat: "chat-reads-0123456789", ask: true }),
    );
    assert(told.has("run.end"), "the page follows the run");
    assertFalse(told.has("run.approval"), "a read is not asked about");
    assertEquals(seen.length, wanted.length + 1, "every call was answered");
    const text = sent(seen);
    assert(text.includes("Pay"), "the board's name goes to the model");
    assert(text.includes(SHOWN), "the board's words go to the model");
    assertFalse(text.includes(OTHER), "no other board's words go");
    assertFalse(text.includes("Moves"), "nor its name");
    assertFalse(text.includes("SECRETKEY"), "and never the key");
  });
});

Deno.test("agent reads: a question that names no board can send any board of the vault, still without a question", async () => {
  let wanted: readonly Wanted[] = [];
  const { seen, models } = calling(() => wanted);
  await withTwoBoards(models, async (core, _boards, model) => {
    // Home asks this way, and so does a chat beside a board whose name was taken off it (#4276).
    wanted = [["board_list", {}], ["vault_search", { query: "Anna" }]];
    const question = { model, question: "Hello again", board: null, ids: [] };
    const told = await toldDuring(core, () => core.askAgent({ ...question, run: RUN }));
    assert(told.has("run.end"));
    assertFalse(told.has("run.approval"));
    const text = sent(seen);
    for (const word of ["Pay", "Moves", SHOWN, OTHER]) assert(text.includes(word), word);
  });
});

Deno.test("agent reads: a block goes with the name of the person who made it, as the computer knows them", async () => {
  let wanted: readonly Wanted[] = [];
  const { seen, models } = calling(() => wanted);
  await withTwoBoards(models, async (core, boards, model) => {
    wanted = [["board_block_read", { board: boards.shown }]];
    await core.askAgent({ model, question: "Hello again", board: boards.shown, ids: [], run: RUN });
    assertEquals(seen.length, 2);
    // Nothing is sent of who asks until a board is read.
    assertFalse(sent(seen.slice(0, 1)).includes(PERSON));
    assert(sent(seen).includes(`"name":"${PERSON}"`), "the person's name goes with their block");
  });
});

Deno.test("agent reads: it reaches another board only after the person allows it, and not when they refuse", async () => {
  // With Edit automatically on (`ask` false) it still has to ask before it reaches further.
  for (const [allow, automatic] of [[false, false], [true, false], [false, true]] as const) {
    let wanted: readonly Wanted[] = [];
    const { seen, models } = calling(() => wanted);
    await withTwoBoards(models, async (core, boards, model) => {
      wanted = [["access_request", { reason: "To look" }], ["vault_search", { query: "Lisbon" }]];
      const question = { model, question: "Hello again", board: boards.shown, ids: [] };
      const turn = core.askAgent({ ...question, run: RUN, ask: !automatic });
      // The request waits for the person, and nothing of the other board has gone anywhere.
      const request = await eventually(
        async () => (await core.snapshot()).approvals[0] ?? null,
        "the agent's request shows",
      );
      assertEquals(seen.length, 1);
      const answer = { reach: "vault", board: null, project: null, remember: false } as const;
      await core.answerApproval(request.id, { ...answer, allow });
      await turn;
      assertEquals(sent(seen).includes(OTHER), allow, `allowed: ${allow}`);
      if (!allow) return;

      // What was allowed ends with that answer: the next question reaches the one board again.
      const before = seen.length;
      wanted = [["vault_search", { query: "Lisbon" }]];
      await core.askAgent({ ...question, run: `${RUN}b`, ask: true });
      const next = seen.slice(before).map((call) => call.messages.at(-1)?.content ?? "").join("\n");
      assertEquals([seen.length, next.includes(OTHER)], [before + 2, false]);
    });
  }
});

Deno.test("agent reads: a connected agent with the whole vault reads what the person asked the built-in one, and one held to a board does not", async () => {
  let wanted: readonly Wanted[] = [];
  const { models } = calling(() => wanted);
  await withTwoBoards(models, async (core, boards, model) => {
    const asked = "Is 4711 too much for Anna";
    const block = { id: "s2", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Ask Sam" };
    wanted = [["board_block_add", { board: boards.shown, block }]];
    const question = { model, question: asked, board: boards.shown, ids: [], run: RUN };
    const changed = await core.askAgent({ ...question, ask: false });
    const thread = present(changed.thread, "the chat's thread");
    await eventually(
      async () => (await core.openBoard(boards.shown)).blocks.length === 2 ? true : null,
      "the agent's change",
    );
    // And a question that changed nothing, which leaves nothing in the list of changes.
    wanted = [];
    const only = await core.askAgent({ ...question, question: "Is Anna leaving", run: `${RUN}b` });
    const unlisted = present(only.thread, "the second question's thread");

    const calls: readonly Wanted[] = [["activity_read", {}], ["thread_read", { thread }]];
    for (const reach of ["all", [boards.shown]] as const) {
      const [list = "", said = ""] = await connectedAgent(core, reach, calls);
      assert(list.includes("gpt-5 (built-in agent)"), "the built-in agent's change is listed");
      assertFalse(list.includes(asked), "and not what it was asked");
      assert(list.includes(thread), "with the thread it was made in");
      assertFalse(list.includes(unlisted), "a question that changed nothing is not listed");
      // Only a key for the whole vault opens that thread, and it holds the question and the answer.
      assertEquals([said.includes(asked), said.includes("Hello.")], [
        reach === "all",
        reach === "all",
      ]);
    }
  });
});
