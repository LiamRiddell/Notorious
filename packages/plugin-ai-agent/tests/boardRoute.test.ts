/**
 * @module
 * The chat's commands on the route a board gives it (#3846, #3845): with the chat open on a board the
 * page sends each command through the board's part host, `BoardPartHost.call("command.run")`, and the
 * page reads the reply against the Core API's `COMMAND_ANSWER`, the union of every answer a command
 * can give. A command whose answer is missing from that union is refused as unreadable on a board,
 * though the core did its work and Home, which reads the reply against the schema the caller names,
 * is fine. These tests send the chat's commands down that route with the core's real answers, so a
 * missing member shows as the person saw it: Undo said "can no longer be undone" and no Redo came.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { BridgeError } from "@notorious/app/plugin";
import {
  AGENT_APPROVAL_ANSWERED,
  AGENT_TURN_STEPPED,
  type AgentTurnStepped,
} from "@notorious/protocol/agentTurn";
import { PROVIDER_MODELS } from "@notorious/protocol/providers";
import { CORE_METHOD_TABLE, type CoreMethodName, type CoreMethodReply } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { type ChatBoard } from "../src/chatBoards.ts";
import { routeCommands, type SendDeps } from "../src/chatSend.ts";
import { type ChatLine, type TurnChangeState } from "../src/chatSession.ts";
import { ChatStore } from "../src/chatStore.ts";
import { stepTurn } from "../src/turnCommands.ts";
import { board, derive, stickies } from "./contextFixtures.ts";

/**
 * A board's part host as the page makes it: `call` reads the core's reply against the method's
 * schema, as `Bridge.call` does, and refuses what does not read with a `BridgeError`.
 */
function boardHost(answer: (name: string, input: Readonly<Record<string, unknown>>) => unknown) {
  const asked: Array<{ name: string; input: Readonly<Record<string, unknown>> }> = [];
  const host: Pick<ChatBoard, "call" | "follow"> = {
    call: async <Name extends CoreMethodName>(
      method: Name,
      params: Record<string, unknown>,
    ): Promise<CoreMethodReply<Name>> => {
      // `command.run` carries the command and its input, as the page sends them to the core.
      const name = String(params["command"]);
      const sent: unknown = params["input"];
      const input: Readonly<Record<string, unknown>> = typeof sent === "object" && sent !== null
        ? Object.fromEntries(Object.entries(sent))
        : {};
      asked.push({ name, input });
      // The reply is read against the method's schema; for `command.run` that is COMMAND_ANSWER.
      const schema: Schema<CoreMethodReply<Name>> = CORE_METHOD_TABLE[method].reply;
      const read = check(schema, await answer(name, input), method);
      if (!read.ok) {
        const { path, message } = read.problem;
        throw new BridgeError(
          `the core answered ${method} with something unreadable: ${path} ${message}`,
        );
      }
      return read.value;
    },
  };
  const deps: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => derive(board(stickies(3), ["s0"])),
    commands: () => routeCommands(host, null),
  };
  return { asked, deps };
}

/**
 * A store whose first turn changed a board and ended.
 */
function withTurn(): ChatStore {
  const store = new ChatStore();
  const turn = store.beginTurn("Tidy", [], "gpt");
  assert(turn !== "busy");
  const changes: TurnChangeState = { turn: "T-1", board: "B1", blocks: 8, steps: 3 };
  store.endTurn(turn, { ok: true, text: "Done", code: null, changes });
  return store;
}

/**
 * The summary state of the only turn of `store`.
 */
function summaryOf(store: ChatStore): string | undefined {
  const line = store.snapshot().session.lines.find((each: ChatLine) =>
    each.kind === "agent" && each.turn !== undefined
  );
  return line?.kind === "agent" ? line.turn?.summary.state : undefined;
}

/**
 * What the core answers a turn's Undo that took 8 blocks back, and the Redo that gave them back.
 */
const UNDONE: AgentTurnStepped = { done: true, blocks: 8, kept: 0, nothing: false, refused: null };
const REDONE: AgentTurnStepped = { done: true, blocks: 0, kept: 0, nothing: false, refused: null };

Deno.test("on a board: Undo of a turn reads the core's answer, the row says undone and Redo gives it back", async () => {
  const store = withTurn();
  const { asked, deps } = boardHost((name) => name === "app.agent.turn.undo" ? UNDONE : REDONE);
  await stepTurn(store, deps, "T-1", true);
  assertEquals(summaryOf(store), "undone", "the board reverted, so the row says it was undone");
  await stepTurn(store, deps, "T-1", false);
  assertEquals(summaryOf(store), "changed", "Redo gave the turn back");
  assertEquals(asked.map((each) => each.name), ["app.agent.turn.undo", "app.agent.turn.redo"]);
});

Deno.test("on a board: an Undo that kept blocks another writer changed reads its count, and Redo is offered", async () => {
  const store = withTurn();
  const { deps } = boardHost(() => ({ ...UNDONE, blocks: 5, kept: 3 }));
  await stepTurn(store, deps, "T-1", true);
  const line = store.snapshot().session.lines.find((each) => each.kind === "agent");
  const summary = line?.kind === "agent" ? line.turn?.summary : undefined;
  assertEquals(summary, { state: "undone", kept: 3 });
});

Deno.test("on a board: the core's own refusal of a step still reads as unavailable", async () => {
  const store = withTurn();
  const { deps } = boardHost(() => {
    throw new BridgeError("the history moved on", "agent.turn-moved");
  });
  await stepTurn(store, deps, "T-1", true);
  assertEquals(summaryOf(store), "unavailable");
});

Deno.test("on a board: the board's refusal inside the answer leaves Undo offered with a note", async () => {
  const store = withTurn();
  const { deps } = boardHost(() => ({
    done: false,
    blocks: 0,
    kept: 0,
    nothing: false,
    refused: "another writer holds a lock",
  }));
  await stepTurn(store, deps, "T-1", true);
  assertEquals(summaryOf(store), "changed");
});

Deno.test("on a board: the approval card's answer is read, not refused as unreadable", async () => {
  const { deps } = boardHost(() => ({ answered: true }));
  const route = deps.commands();
  assert(route !== null);
  const answered = await route.command(
    "app.agent.run.answer",
    { run: "run-1", request: "request-1", answer: "once" },
    AGENT_APPROVAL_ANSWERED,
  );
  assertEquals(answered, { answered: true });
});

Deno.test("on a board: hostile answers are refused, never taken for a turn's answer", async () => {
  const hostile: unknown[] = [
    { ...UNDONE, kept: "3" },
    { ...UNDONE, blocks: -1 },
    { ...UNDONE, extra: true },
    { done: true },
    { answered: "yes" },
    JSON.parse(
      '{"done": true, "blocks": 1, "kept": 0, "nothing": false, "refused": null, "__proto__": {}}',
    ),
    null,
    [],
  ];
  for (const answer of hostile) {
    const store = withTurn();
    const { deps } = boardHost(() => answer);
    await stepTurn(store, deps, "T-1", true);
    // The answer is refused whole, so the summary does not claim the turn was undone.
    assert(summaryOf(store) !== "undone", JSON.stringify(answer));
  }
  // The schemas the page names are the same ones the union holds, so a value one accepts the other does.
  assertEquals(check(AGENT_TURN_STEPPED, UNDONE).ok, true);
});

/**
 * What the core answers `app.provider.models` for a provider that lists two models.
 */
const LISTS = {
  lists: [{
    provider: "01JB8Q00000000000000000PR1",
    read: 1_766_000_000_000,
    cut: false,
    models: ["scripted-demo", "scripted-demo-fast"],
  }],
};

Deno.test("on a board: the model menu's lists are read, so it lists the models it has (#3845)", async () => {
  const { asked, deps } = boardHost(() => LISTS);
  const route = deps.commands();
  assert(route !== null);
  const answer = await route.command("app.provider.models", { refresh: true }, PROVIDER_MODELS);
  assertEquals(answer.lists[0]?.models, ["scripted-demo", "scripted-demo-fast"]);
  assertEquals(asked.map((each) => each.name), ["app.provider.models"]);
  // A provider that lists none is an answer too, and so is no list at all.
  const none = boardHost(() => ({ lists: [{ ...LISTS.lists[0], models: [] }] }));
  const empty = await none.deps.commands()?.command("app.provider.models", {}, PROVIDER_MODELS);
  assertEquals(empty?.lists[0]?.models, []);
  const nothing = boardHost(() => ({ lists: [] }));
  assertEquals(
    (await nothing.deps.commands()?.command("app.provider.models", {}, PROVIDER_MODELS))?.lists,
    [],
  );
});

Deno.test("on a board: hostile model lists are refused whole", async () => {
  const good = LISTS.lists[0];
  const hostile: unknown[] = [
    { lists: [{ ...good, provider: "not-an-id" }] },
    { lists: [{ ...good, models: [" padded "] }] },
    { lists: [{ ...good, models: ["x".repeat(1_000)] }] },
    { lists: [{ ...good, models: Array.from({ length: 501 }, (_, index) => `m${index}`) }] },
    { lists: [{ ...good, read: -1 }] },
    { lists: [{ ...good, extra: true }] },
    { lists: "none" },
    { lists: [], extra: 1 },
    JSON.parse('{"lists": [], "__proto__": {}}'),
  ];
  for (const answer of hostile) {
    const { deps } = boardHost(() => answer);
    let refused: unknown = null;
    await deps.commands()?.command("app.provider.models", {}, PROVIDER_MODELS).catch((
      error: unknown,
    ) => refused = error);
    assert(refused instanceof BridgeError, JSON.stringify(answer)?.slice(0, 80));
  }
});
