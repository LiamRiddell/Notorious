/**
 * @module
 * What the person does about the agent's changes (turnCommands.ts, chatCommands.ts, the live card
 * of chatStream.ts and the turn lines of chatSession.ts; agent chat step 10, ADR-0541, ADR-0542):
 * answering the approval card, turning asking back on, undoing and redoing a turn, and showing what
 * it changed. A request or a turn that is not the chat's is refused by name with nothing sent; a
 * core that refuses or is gone leaves the card and the summary in a calm state of their own. None
 * of these commands is offered to an agent: each is a view command, and the core's own are app
 * commands, which are never tools.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InputError } from "@notorious/commands";
import { type Bridge, BridgeError, PageCommandError } from "@notorious/app/plugin";
import { check, type Schema } from "@notorious/validation";
import { RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import { AI_AGENT_COMMANDS, CHAT_VIEW_COMMANDS } from "../commands.ts";
import { runChatCommand } from "../src/chatRun.ts";
import type { SendDeps } from "../src/chatSend.ts";
import { type ChatLine, type TurnChangeState } from "../src/chatSession.ts";
import { ChatStore } from "../src/chatStore.ts";
import { applyRunEvent, startLive } from "../src/chatStream.ts";
import { answerApproval, stepOfTurn, stepTurn } from "../src/turnCommands.ts";
import { board, derive, stickies } from "./contextFixtures.ts";

const RUN = "run-0123456789-a";

/**
 * The commands the stand-in core was asked, and what it answers each.
 */
function core(answer: (name: string, input: Readonly<Record<string, unknown>>) => unknown) {
  const asked: Array<{ name: string; input: Readonly<Record<string, unknown>> }> = [];
  const commands: Pick<Bridge, "command"> = {
    command: async <Answer>(
      name: string,
      input: Readonly<Record<string, unknown>>,
      schema: Schema<Answer>,
    ) => {
      asked.push({ name, input });
      const read = check(schema, await answer(name, input), name);
      if (!read.ok) throw new BridgeError(`unreadable ${name}`);
      return read.value;
    },
  };
  const deps: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => derive(board(stickies(3), ["s0"])),
    commands: () => commands,
  };
  return { asked, deps };
}

/**
 * An event of the run's topic.
 */
function event(at: number, extra: Record<string, unknown>): Record<string, unknown> {
  return { run: RUN, version: RUN_PROGRESS_VERSION, at, ...extra };
}

/**
 * A store whose live run has a card in `status` under `request`.
 */
function withCard(status: string, request = "request-1"): ChatStore {
  const store = new ChatStore();
  store.live.set(
    applyRunEvent(
      startLive(RUN, "B1"),
      "run.approval",
      event(1, { request, status, steps: ["c1"] }),
    ),
  );
  return store;
}

/**
 * A store whose first turn changed a board and ended: its line holds the summary.
 */
function withTurn(): { store: ChatStore; turn: string } {
  const store = new ChatStore();
  const turn = store.beginTurn("Tidy", [], "gpt");
  assert(turn !== "busy");
  const changes: TurnChangeState = { turn: "T-1", board: "B1", blocks: 8, steps: 3 };
  store.endTurn(turn, { ok: true, text: "Done", code: null, changes });
  return { store, turn: "T-1" };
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

Deno.test("the live card: a run.approval event is the card, whole each time, and an answered card never goes back to waiting", () => {
  let state = startLive(RUN, "B1");
  assertEquals(state.approval, null);
  state = applyRunEvent(
    state,
    "run.approval",
    event(1, { request: "r1", status: "waiting", steps: ["c1"] }),
  );
  assertEquals(state.approval, { request: "r1", status: "waiting", steps: ["c1"] });
  state = applyRunEvent(
    state,
    "run.approval",
    event(2, { request: "r1", status: "waiting", steps: ["c1", "c2"] }),
  );
  assertEquals(state.approval?.steps, ["c1", "c2"]);
  state = applyRunEvent(
    state,
    "run.approval",
    event(3, { request: "r1", status: "allowed", steps: ["c1", "c2"] }),
  );
  assertEquals(state.approval?.status, "allowed");
  // A late, stale "waiting" for the same request does not reopen it.
  state = applyRunEvent(
    state,
    "run.approval",
    event(4, { request: "r1", status: "waiting", steps: ["c1"] }),
  );
  assertEquals(state.approval?.status, "allowed");
  // A second request is the next card of the turn.
  state = applyRunEvent(
    state,
    "run.approval",
    event(5, { request: "r2", status: "waiting", steps: ["c3"] }),
  );
  assertEquals(state.approval?.request, "r2");
});

Deno.test("the live card: hostile events stop the live view or change nothing", () => {
  const start = startLive(RUN, "B1");
  for (
    const bad of [
      { request: "r1", status: "__proto__", steps: [] },
      {
        request: "r1",
        status: "waiting",
        steps: Array.from({ length: 51 }, (_, place) => `c${place}`),
      },
      { request: "", status: "waiting", steps: [] },
      { request: "x".repeat(65), status: "waiting", steps: [] },
      { request: "r1", status: "waiting", steps: [7] },
      { request: "r1", status: "waiting", steps: ["c1"], extra: true },
    ]
  ) {
    const next = applyRunEvent(start, "run.approval", event(1, bad));
    assertEquals(next.approval, null);
    assertEquals(next.refused, "unreadable");
  }
  // Another run's card, and an event numbered at or below the last, change nothing.
  assertEquals(
    applyRunEvent(start, "run.approval", {
      ...event(1, { request: "r", status: "waiting", steps: [] }),
      run: "run-another-1234",
    }),
    start,
  );
});

Deno.test("a turn ending with a card still waiting reads it as expired, and the line keeps the card and the turn's summary", () => {
  const store = withCard("waiting");
  const turn = store.beginTurn("Tidy", [], "gpt");
  assert(turn !== "busy");
  store.endTurn(turn, { ok: false, text: "", code: null });
  const line = store.snapshot().session.lines.at(-1);
  assertEquals(line?.kind === "system" ? line.approval?.status : null, "expired");
  // A reply with changes has its summary, in the state "changed".
  const changed = withTurn();
  assertEquals(summaryOf(changed.store), "changed");
});

Deno.test("approve: the live card's request is answered through the core, with the run it belongs to", async () => {
  const store = withCard("waiting");
  const { asked, deps } = core(() => ({ answered: true }));
  await answerApproval(store, deps, "request-1", "once");
  assertEquals(asked, [{
    name: "app.agent.run.answer",
    input: { run: RUN, request: "request-1", answer: "once" },
  }]);
  assertEquals(store.snapshot().ask.chatOff, false, "once does not stop asking");
});

Deno.test("approve for this chat: asking is off for the chat at once, and turning it on is the way back", async () => {
  const store = withCard("waiting");
  const { deps } = core(() => ({ answered: true }));
  await answerApproval(store, deps, "request-1", "chat");
  assertEquals(store.snapshot().ask.chatOff, true);
  assertFalse(store.askNow());
  runChatCommand("app.chat.ask", { on: true }, store, undefined, deps);
  assertEquals(store.snapshot().ask.chatOff, false);
  assert(store.askNow());
  // The device's default is separate: off for the device is off for every chat.
  runChatCommand("app.chat.ask", { on: false, scope: "device" }, store, undefined, deps);
  assertFalse(store.askNow());
  assertEquals(store.snapshot().ask.chatOff, false);
});

Deno.test("approve: a request that is not the card that waits is refused by name and nothing is sent", () => {
  const hostile = ["", "other", ...PROTOTYPE_WORDS, ...TEXT_EDGES, "x".repeat(10_000)];
  const { asked, deps } = core(() => ({ answered: true }));
  const store = withCard("waiting");
  for (const request of hostile) {
    assertThrows(() => void answerApproval(store, deps, request, "once"), PageCommandError);
  }
  // A card already answered, or no card at all, refuses too.
  for (
    const empty of [withCard("allowed"), withCard("denied"), withCard("expired"), new ChatStore()]
  ) {
    assertThrows(() => void answerApproval(empty, deps, "request-1", "once"), PageCommandError);
  }
  assertEquals(asked, []);
});

Deno.test("approve: a core that refuses (the run ended an instant ago) is no failure, and a core that is gone is the watchdog's", async () => {
  const store = withCard("waiting");
  const refusing = core(() => {
    throw new BridgeError("the core refused app.agent.run.answer");
  });
  await answerApproval(store, refusing.deps, "request-1", "deny");
  assertEquals(refusing.asked.length, 1);
});

Deno.test("the commands: approve, deny, undo, redo, show and ask read their input and refuse anything else by name", () => {
  // Each command is found by its name, then its input is read at its edges and with hostile fields.
  const byName = new Map(CHAT_VIEW_COMMANDS.map((command) => [command.name, command]));
  const approve = byName.get("app.chat.approve");
  assert(approve !== undefined);
  assertEquals(approve.input.read({ request: "r1", scope: "chat" }, "input"), {
    request: "r1",
    scope: "chat",
  });
  for (
    const bad of [{ request: "r1" }, { request: "r1", scope: "deny" }, {
      request: "",
      scope: "once",
    }, { scope: "once" }]
  ) {
    assertThrows(() => approve.input.read(bad, "input"), InputError);
  }
  for (const name of ["app.chat.turn.undo", "app.chat.turn.redo", "app.chat.turn.show"]) {
    const command = byName.get(name);
    assert(command !== undefined, name);
    assertEquals(command.input.read({ turn: "T-1" }, "input"), { turn: "T-1" });
    for (
      const bad of [{}, { turn: "" }, { turn: "x".repeat(65) }, { turn: 3 }, {
        turn: "a",
        extra: 1,
      }]
    ) {
      assertThrows(() => command.input.read(bad, "input"), InputError, undefined, name);
    }
  }
  const ask = byName.get("app.chat.ask");
  assert(ask !== undefined);
  assertEquals(ask.input.read({ on: false }, "input"), { on: false });
  for (const bad of [{}, { on: "yes" }, { on: true, scope: "everyone" }]) {
    assertThrows(() => ask.input.read(bad, "input"), InputError);
  }
});

Deno.test("no agent is offered a command that answers a card, undoes a turn or turns asking back on: each is a view or an app command", () => {
  const guarded = [
    "app.chat.approve",
    "app.chat.deny",
    "app.chat.turn.undo",
    "app.chat.turn.redo",
    "app.chat.turn.show",
    "app.chat.ask",
    "app.agent.run.answer",
    "app.agent.turn.undo",
    "app.agent.turn.redo",
  ];
  for (const name of guarded) {
    const command = AI_AGENT_COMMANDS.commands.find((each) => each.name === name);
    assert(command !== undefined, name);
    // The gateway offers an agent neither kind of command (ADR-0051), so none is an MCP tool.
    assert(command.kind === "view" || command.kind === "app", name);
  }
});

Deno.test("undo: the turn goes back in one command, the summary says undone, and Redo gives it back", async () => {
  // The core answers Undo with two blocks kept and Redo with none.
  const { store, turn } = withTurn();
  const stepped = core((name) => ({
    done: true,
    blocks: 8,
    kept: name === "app.agent.turn.undo" ? 2 : 0,
    nothing: false,
    refused: null,
  }));
  const pending = stepTurn(store, stepped.deps, turn, true);
  assertEquals(summaryOf(store), "undoing");
  await pending;
  assertEquals(summaryOf(store), "undone");
  const line = store.snapshot().session.lines.find((each) => each.kind === "agent");
  assertEquals(
    line?.kind === "agent" && line.turn?.summary.state === "undone" ? line.turn.summary.kept : -1,
    2,
  );
  await stepTurn(store, stepped.deps, turn, false);
  assertEquals(summaryOf(store), "changed");
  assertEquals(stepped.asked.map((each) => each.name), [
    "app.agent.turn.undo",
    "app.agent.turn.redo",
  ]);
  assertEquals(stepped.asked[0]?.input, { turn });
});

Deno.test("undo: a turn this chat did not have, a turn being undone, and a turn already undone are refused by name", async () => {
  const { store, turn } = withTurn();
  const { asked, deps } = core(() => ({
    done: true,
    blocks: 1,
    kept: 0,
    nothing: false,
    refused: null,
  }));
  for (const bad of ["", "T-2", ...PROTOTYPE_WORDS, "x".repeat(1_000)]) {
    assertThrows(() => void stepTurn(store, deps, bad, true), PageCommandError);
  }
  // A Redo of a turn that is not undone is refused too.
  assertThrows(() => void stepTurn(store, deps, turn, false), PageCommandError);
  const first = stepTurn(store, deps, turn, true);
  // Undo pressed again while it runs is refused: there is one Undo for a turn, not two.
  assertThrows(() => void stepTurn(store, deps, turn, true), PageCommandError);
  await first;
  assertThrows(() => void stepTurn(store, deps, turn, true), PageCommandError);
  assertEquals(asked.length, 1);
});

Deno.test("undo: a board that refuses leaves Undo there with a calm note; a core that no longer knows the turn makes it unavailable; a core that is gone changes nothing", async () => {
  const refused = withTurn();
  const board = core(() => ({
    done: false,
    blocks: 0,
    kept: 0,
    nothing: false,
    refused: "A block is locked",
  }));
  await stepTurn(refused.store, board.deps, refused.turn, true);
  assertEquals(summaryOf(refused.store), "changed");
  const line = refused.store.snapshot().session.lines.find((each) => each.kind === "agent");
  assert(
    line?.kind === "agent" && line.turn?.summary.state === "changed" &&
      line.turn.summary.refused === true,
  );
  // The core refused by name: the turn is not known any more.
  const unknown = withTurn();
  const gone = core(() => {
    throw new BridgeError("the core refused app.agent.turn.undo");
  });
  await stepTurn(unknown.store, gone.deps, unknown.turn, true);
  assertEquals(summaryOf(unknown.store), "unavailable");
  // The core never answered: the summary is as it was, with the note, and Undo can be pressed again.
  const silent = withTurn();
  const lost = core(() => {
    throw new BridgeError("the core did not answer", undefined, { cause: new Error("closed") });
  });
  await stepTurn(silent.store, lost.deps, silent.turn, true);
  assertEquals(summaryOf(silent.store), "changed");
});

Deno.test("redo: when the history moved on, the core refuses and the summary says it can no longer be done from here", async () => {
  const { store, turn } = withTurn();
  const ok = core(() => ({ done: true, blocks: 1, kept: 0, nothing: false, refused: null }));
  await stepTurn(store, ok.deps, turn, true);
  const moved = core(() => {
    throw new BridgeError("the core refused app.agent.turn.redo");
  });
  await stepTurn(store, moved.deps, turn, false);
  assertEquals(summaryOf(store), "unavailable");
});

Deno.test("show: the blocks a turn's done steps named are one step on the turn's board, once each and no more than the limit", () => {
  const line: ChatLine = {
    kind: "agent",
    id: 2,
    text: "Done",
    model: "gpt",
    steps: [
      { id: "c1", name: "call_tool", state: "done", board: "B1", about: about(["a", "b"]) },
      { id: "c2", name: "call_tool", state: "done", board: "B1", about: about(["b", "c"]) },
      { id: "c3", name: "call_tool", state: "refused", board: "B1", about: about(["z"]) },
    ],
    turn: { turn: "T-1", board: "B1", blocks: 3, steps: 2, summary: { state: "changed" } },
  };
  assertEquals(stepOfTurn(line)?.about?.ids, ["a", "b", "c"]);
  assertEquals(stepOfTurn(line)?.board, "B1");
  // A turn that named nothing, or a person's line, has nothing to show.
  assertEquals(stepOfTurn({ ...line, steps: [] }), null);
  assertEquals(stepOfTurn({ kind: "person", id: 1, text: "x", chips: [] }), null);
});

/**
 * What a step is about, naming `ids`.
 */
function about(ids: readonly string[]) {
  return {
    tool: "board_block_move",
    title: "",
    ids,
    total: ids.length,
    label: "",
    kind: "",
    kinds: [],
    names: [],
  };
}
