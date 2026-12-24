/**
 * @module
 * Sending from the chat and stopping it (chatSend.ts, agent chat step 6, ADR-0536): a send is
 * refused by name before anything is shown, and otherwise asks the core with the model, the board,
 * the ids the chips send (never block text) and the conversation so far, and ends with exactly one
 * line. Hostile and real paths: no model, no board, a turn running, a message past the limit, the
 * core refusing or gone or answering something unreadable, Stop twice and Stop that fails, a late
 * answer after the window turned the plugin off, script-shaped replies, and the command a person,
 * a key or a script runs.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { type Bridge, BridgeError, PageCommandError } from "@notorious/app/plugin";
import { AGENT_RUN_INPUT } from "@notorious/commands";
import { clipped } from "../src/chatSession.ts";
import { check, type Schema } from "@notorious/validation";
import { codeOfFailure, type SendDeps, startSend, stopTurn, textRefusal } from "../src/chatSend.ts";
import { runChatCommand } from "../src/chatRun.ts";
import { removeChip } from "../src/chatContextState.ts";
import { ChatStore } from "../src/chatStore.ts";
import { board, BOARD_ID, derive, OTHER_BOARD_ID, stickies } from "./contextFixtures.ts";

/**
 * What the stand-in core was asked.
 */
interface Asked {
  readonly command: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/**
 * Stand-in deps: a model set up, a board with three stickies of which two are selected, and a core
 * that answers each `app.agent.run` as `answer` says (a promise the test settles, or a failure).
 */
function deps(
  patch: Partial<SendDeps> = {},
  answer: (asked: Asked) => Promise<unknown> = () =>
    Promise.resolve({ answer: { ok: true, text: "Done.", thread: "T1", code: null } }),
) {
  const asked: Asked[] = [];
  // The bridge reads each answer against the schema it is given, as the page's own does, and a
  // reply that does not read is a refusal with the core's name on it.
  const commands: Pick<Bridge, "command"> = {
    command: async <Answer>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      schema: Schema<Answer>,
    ) => {
      const request = { command, input };
      asked.push(request);
      const read = check(schema, await answer(request), command);
      if (!read.ok) throw new BridgeError(`the core answered ${command} with something unreadable`);
      return read.value;
    },
  };
  const made: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => derive(board(stickies(3), ["s0", "s1"])),
    commands: () => commands,
    ...patch,
  };
  return { made, asked };
}

/**
 * Errors the page reports to its watchdog while a test runs, kept and stopped from ending it.
 */
function watchdog() {
  const reported: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    reported.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listener);
  return { reported, stop: () => globalThis.removeEventListener("error", listener) };
}

Deno.test("a send asks the core with the model, the board, the chips' ids and the conversation, and ends with the reply", async () => {
  const chat = new ChatStore();
  const { made, asked } = deps();
  chat.setDraft("  What is selected?  ");
  const started = startSend(chat, made);
  assert(started.ok);
  // The person's line is there at once and the draft is gone; the turn is running.
  assertEquals(chat.snapshot().draft, "");
  assertEquals(chat.snapshot().session.lines.map((line) => line.kind), ["person"]);
  assertEquals(chat.snapshot().session.turn?.model, "Sam");
  await started.done;
  assertEquals(asked.length, 1);
  assertEquals(asked[0]?.command, "app.agent.run");
  // A send names no model: the core runs the turn on the agent's own (ADR-0547).
  assertEquals(asked[0]?.input, {
    question: "What is selected?",
    board: "01JB8Q0000000000000000BRD1",
    ids: ["s0", "s1"],
    history: [],
    // The page's own word on asking before edits, and the chat the core keeps Allow for this chat by.
    ask: true,
    chat: chat.chat,
  });
  const lines = chat.snapshot().session.lines;
  assertEquals(lines.map((line) => line.kind), ["person", "agent"]);
  assertEquals(chat.snapshot().session.turn, null);
  // The person's line names the chips it was sent with.
  const person = lines[0];
  assert(person?.kind === "person" && person.chips.length > 0);
});

Deno.test("the second question carries the first and its reply as history, and never the app's own lines", async () => {
  // Three questions: the second fails, and the third carries the first two but not the failure's line.
  const chat = new ChatStore();
  const { made, asked } = deps();
  await (() => {
    const first = startSend(chat, made, "One");
    assert(first.ok);
    return first.done;
  })();
  const second = startSend(
    chat,
    deps({}, () =>
      Promise.resolve({
        answer: { ok: false, text: "x", thread: null, code: "model.unreachable" },
      })).made,
    "Two",
  );
  assert(second.ok);
  await second.done;
  const third = startSend(chat, made, "Three");
  assert(third.ok);
  await third.done;
  assertEquals(asked.at(-1)?.input["history"], [
    { role: "user", text: "One" },
    { role: "assistant", text: "Done." },
    { role: "user", text: "Two" },
  ]);
});

Deno.test("a send is refused by name with nothing changed: empty, too long, a turn running, no model, no core", () => {
  // Each refusal in turn: the note names it, the draft stays and no line is added.
  const chat = new ChatStore();
  const { made } = deps();
  chat.setDraft("keep me");
  assertEquals(startSend(chat, made, "   "), { ok: false, why: "empty" });
  assertEquals(chat.snapshot().note, null, "an empty Enter says nothing");
  assertEquals(startSend(chat, made, "x".repeat(4_001)), { ok: false, why: "tooLong" });
  assertEquals(chat.snapshot().note, "tooLong");
  assertEquals(
    startSend(chat, deps({ model: () => undefined }).made, "Hi"),
    { ok: false, why: "noModel" },
  );
  assertEquals(chat.snapshot().note, "noModel");
  // An agent turned off is refused by name and sends nothing, never run on another model.
  assertEquals(
    startSend(chat, deps({ model: () => ({ name: "Sam", off: true }) }).made, "Hi"),
    { ok: false, why: "disabled" },
  );
  assertEquals(chat.snapshot().note, "disabled");
  assertEquals(
    startSend(chat, deps({ commands: () => null }).made, "Hi"),
    { ok: false, why: "noCore" },
  );
  assertEquals(chat.snapshot().note, "noCore");
  assertEquals(chat.snapshot().draft, "keep me", "the draft is kept by every refusal");
  assertEquals(chat.snapshot().session.lines, []);
  // A turn running refuses the next send, and the running one is not disturbed.
  const hold = deps({}, () => new Promise(() => {}));
  const running = startSend(chat, hold.made, "First");
  assert(running.ok);
  assertEquals(startSend(chat, made, "Second"), { ok: false, why: "busy" });
  assertEquals(chat.snapshot().note, "busy");
  assertEquals(chat.snapshot().session.lines.length, 1);
  assertEquals(textRefusal("a".repeat(4_000)), null);
  assertEquals(textRefusal(""), "empty");
});

Deno.test("the core refusing, gone, or answering something unreadable each ends the turn with the chat's own calm line, and only a failure nobody expected goes to the watchdog", async () => {
  const seen = watchdog();
  try {
    const cases: Array<[string, () => Promise<unknown>, string]> = [
      [
        "refused",
        () => Promise.reject(new BridgeError("That model is not added.")),
        "chat.refused",
      ],
      [
        "gone",
        () => Promise.reject(new BridgeError("the core is not answering", undefined, { cause: 1 })),
        "chat.core",
      ],
      ["not an answer", () => Promise.resolve({ answer: { ok: "yes" } }), "chat.refused"],
      ["nothing", () => Promise.resolve(null), "chat.refused"],
      ["a thrown value", () => Promise.reject(new TypeError("sk-SECRET at http://x")), "chat.core"],
    ];
    for (const [name, answer, code] of cases) {
      const chat = new ChatStore();
      const started = startSend(chat, deps({}, answer).made, "Hi");
      assert(started.ok, name);
      await started.done;
      const line = chat.snapshot().session.lines.at(-1);
      assertEquals(line?.kind === "system" ? [line.tone, line.code] : null, ["error", code], name);
      assertEquals(chat.snapshot().session.turn, null, name);
      assertFalse(JSON.stringify(chat.snapshot().session).includes("sk-SECRET"), name);
    }
    // Only the failure nobody expected goes to the watchdog; the core's own refusals do not.
    assertEquals(seen.reported.length, 1);
    assertEquals(codeOfFailure(new BridgeError("x")), "chat.refused");
    assertEquals(codeOfFailure("anything"), "chat.core");
  } finally {
    seen.stop();
  }
});

Deno.test("Stop is taken once, asks the core to stop, and the turn ends with the stopped line when the core answers", async () => {
  const chat = new ChatStore();
  let release: (value: unknown) => void = () => {};
  const { made, asked } = deps(
    {},
    (request) =>
      request.command === "app.agent.run"
        ? new Promise((resolve) => release = resolve)
        : Promise.resolve({ stopped: 1 }),
  );
  const started = startSend(chat, made, "Long job");
  assert(started.ok);
  assert(stopTurn(chat, made));
  assertEquals(stopTurn(chat, made), false, "a second press is not taken");
  assertEquals(asked.filter((each) => each.command === "app.agent.run.stop").length, 1);
  assertEquals(chat.snapshot().session.turn?.stopping, true);
  release({
    answer: {
      ok: false,
      text: "Stopped. What the agent did before is kept.",
      thread: "T",
      code: null,
    },
  });
  await started.done;
  const line = chat.snapshot().session.lines.at(-1);
  assertEquals(line?.kind === "system" ? line.tone : null, "stopped");
  assertEquals(chat.snapshot().session.lines.length, 2, "one line ends the turn");
  // With nothing running there is nothing to stop.
  assertEquals(stopTurn(chat, made), false);
});

Deno.test("a Stop the core could not take leaves the turn to end by itself, and, when nobody expected it, is the watchdog's", async () => {
  const seen = watchdog();
  try {
    const chat = new ChatStore();
    let release: (value: unknown) => void = () => {};
    const { made } = deps(
      {},
      (request) =>
        request.command === "app.agent.run"
          ? new Promise((resolve) => release = resolve)
          : Promise.reject(new TypeError("no")),
    );
    const started = startSend(chat, made, "Hi");
    assert(started.ok);
    assert(stopTurn(chat, made));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assertEquals(seen.reported.length, 1);
    assertEquals(chat.snapshot().session.turn?.stopping, true);
    release({ answer: { ok: true, text: "Done before it stopped.", thread: null, code: null } });
    await started.done;
    assertEquals(chat.snapshot().session.lines.at(-1)?.kind, "agent");
  } finally {
    seen.stop();
  }
});

Deno.test("an answer that arrives after the window forgot the chat lands nowhere", async () => {
  const chat = new ChatStore();
  let release: (value: unknown) => void = () => {};
  const { made } = deps({}, () => new Promise((resolve) => release = resolve));
  const started = startSend(chat, made, "Hi");
  assert(started.ok);
  chat.reset();
  release({ answer: { ok: true, text: "Late", thread: null, code: null } });
  await started.done;
  assertEquals(chat.snapshot().session.lines, []);
  assertEquals(chat.snapshot().session.turn, null);
});

Deno.test("hostile: a reply of script-shaped text, prototype names and a hundred thousand characters is kept as text", async () => {
  await expectPrototypeUntouched(async () => {
    const shaped = "<script>alert(1)</script> __proto__ constructor ${x} {{7*7}} ".repeat(1_600);
    for (const text of [shaped, ...PROTOTYPE_WORDS]) {
      const chat = new ChatStore();
      const { made } = deps(
        {},
        () => Promise.resolve({ answer: { ok: true, text, thread: null } }),
      );
      const started = startSend(chat, made, "Hi");
      assert(started.ok);
      await started.done;
      const reply = chat.snapshot().session.lines.at(-1);
      assertEquals(reply?.kind === "agent" ? reply.text : null, text);
    }
  });
});

Deno.test("app.chat.send: the command refuses by name, opens the chat as the panel, and sends the text it was given or the draft", async () => {
  const chat = new ChatStore();
  chat.setScreen("board");
  const { made, asked } = deps();
  // A refusal throws by name and changes nothing.
  const refused = assertThrows(
    () =>
      runChatCommand(
        "app.chat.send",
        { text: "Hi" },
        chat,
        undefined,
        deps({ model: () => undefined }).made,
      ),
    PageCommandError,
  );
  assert(refused.message.includes("no model is chosen"));
  assertEquals(chat.snapshot().shape.shape, "bar");
  // Sent from the bar, it grows into the panel so the reply is seen where it was asked.
  runChatCommand("app.chat.send", { text: "From the prompt box" }, chat, undefined, made);
  assertEquals(chat.snapshot().shape.shape, "floating");
  assertEquals(chat.snapshot().session.lines.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(asked[0]?.input["question"], "From the prompt box");
  // Without a text it sends the draft.
  chat.setDraft("The draft");
  runChatCommand("app.chat.send", {}, chat, undefined, made);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(asked[1]?.input["question"], "The draft");
  // Stop with nothing running does nothing, and does not throw.
  runChatCommand("app.chat.stop", {}, chat, undefined, made);
});

Deno.test("app.chat.send: hostile inputs are refused by the schema, by name, before anything is sent", () => {
  const chat = new ChatStore();
  chat.setScreen("board");
  const { made, asked } = deps();
  for (
    const input of [
      { text: "" },
      { text: "x".repeat(4_001) },
      { text: 7 },
      { text: "ok", extra: true },
      { text: ["a"] },
      "text",
    ]
  ) {
    assertThrows(() => runChatCommand("app.chat.send", input, chat, undefined, made), InputError);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => runChatCommand("app.chat.send", { [word]: "x" }, chat, undefined, made));
  }
  assertEquals(asked, []);
  assertEquals(chat.snapshot().session.lines, []);
});

Deno.test("a long chat and a long reply still send a history the core reads: the newest twenty, each clipped (review of #3102)", async () => {
  const chat = new ChatStore();
  const huge = "r".repeat(100_000);
  const { made, asked } = deps(
    {},
    () => Promise.resolve({ answer: { ok: true, text: huge, thread: null, code: null } }),
  );
  // Twelve exchanges make twenty-four earlier messages, and each reply is a hundred thousand characters.
  for (let index = 0; index < 13; index++) {
    const started = startSend(chat, made, `question ${index}`);
    assert(started.ok);
    await started.done;
  }
  const history = asked.at(-1)?.input["history"];
  assert(Array.isArray(history));
  assertEquals(history.length, 20);
  for (const message of history) {
    assert(typeof message.text === "string" && message.text.length <= 8_000);
  }
  // The newest are kept: the last earlier message is the twelfth reply, the first is the third question.
  assertEquals(history.at(-1)?.role, "assistant");
  assertEquals(history[0]?.text, "question 2");
  // Every one of those questions reached the core and was answered, none refused.
  assertEquals(chat.snapshot().session.lines.filter((line) => line.kind === "agent").length, 13);
  assertEquals(
    AGENT_RUN_INPUT.read({ model: "A".repeat(26), question: "x", history }, "input").history
      ?.length,
    20,
  );
});

Deno.test("clipped: a message is cut at the limit, never between the halves of a character", () => {
  assertEquals(clipped("short"), "short");
  assertEquals(clipped("a".repeat(8_000)).length, 8_000);
  assertEquals(clipped("a".repeat(8_001)).length, 8_000);
  const pair = "a".repeat(7_999) + "𝔘";
  assertEquals(clipped(pair), "a".repeat(7_999));
});

Deno.test("a core that never answers does not leave the chat busy: Stop ends the turn here after the wait, and a late answer lands nowhere (review of #3102)", async () => {
  const chat = new ChatStore();
  let release: (value: unknown) => void = () => {};
  const { made } = deps(
    {},
    (request) =>
      request.command === "app.agent.run"
        ? new Promise((resolve) => release = resolve)
        : Promise.resolve({ stopped: 1 }),
  );
  const started = startSend(chat, made, "Hang");
  assert(started.ok);
  assert(stopTurn(chat, made, 20));
  assertEquals(chat.snapshot().session.turn?.stopping, true);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assertEquals(chat.snapshot().session.turn, null);
  const line = chat.snapshot().session.lines.at(-1);
  assertEquals(line?.kind === "system" ? line.tone : null, "stopped");
  // The next question can be sent, and the old answer arriving now is not shown.
  release({ answer: { ok: true, text: "LATE", thread: null, code: null } });
  await started.done;
  assertEquals(chat.snapshot().session.lines.length, 2);
  assert(startSend(chat, made, "Again").ok);
});

Deno.test("a Stop timer left over from a chat that was forgotten never ends a turn of the new chat that has the same number", async () => {
  const chat = new ChatStore();
  const { made } = deps({}, () => new Promise(() => {}));
  const first = startSend(chat, made, "Hang");
  assert(first.ok);
  assert(stopTurn(chat, made, 40));
  // The window forgets the chat; the next question is turn 1 of a new chat, as the stopped one was.
  chat.reset();
  const second = startSend(chat, made, "Again");
  assert(second.ok);
  assertEquals(second.turn, first.turn);
  await new Promise((resolve) => setTimeout(resolve, 90));
  assertEquals(chat.snapshot().session.turn?.id, second.turn, "the new turn is still running");
  assertEquals(chat.snapshot().session.lines.map((line) => line.kind), ["person"]);
});

Deno.test("taking the board's name off a question sends it with no board, in a new chat too (#4276)", async () => {
  const chat = new ChatStore();
  const { made, asked } = deps({
    context: () => derive(board(stickies(3)), chat.snapshot().context),
  });
  const ask = async (text: string) => {
    const started = startSend(chat, made, text);
    assert(started.ok);
    await started.done;
    return asked.at(-1)?.input ?? {};
  };
  assertEquals((await ask("With the board"))["board"], BOARD_ID);

  // The core reads a question that names no board as one that may read them all
  // (packages/core/tests/agentReads.test.ts). The pages say so, and change with #4276.
  assert(chat.changeContext((state) => removeChip(state, "board")).ok);
  assertFalse("board" in await ask("Without it"));
  assert(chat.startAgain() !== null);
  assertFalse("board" in await ask("In a new chat"));

  // Started again, the chat names the board as it did.
  const again = derive(board(stickies(3)), new ChatStore().snapshot().context);
  assertEquals(again.send.board, BOARD_ID);
});

Deno.test("a chat the person allowed doesn't ask on the next board they open either, until they say so (#4293)", async () => {
  const chat = new ChatStore();
  let open = board(stickies(3));
  const { made, asked } = deps({ context: () => derive(open, chat.snapshot().context) });
  const ask = async (text: string) => {
    const started = startSend(chat, made, text);
    assert(started.ok);
    await started.done;
    const input = asked.at(-1)?.input ?? {};
    return [input["board"], input["ask"], input["chat"]];
  };
  const id = chat.chat;
  assertEquals(await ask("Tidy this"), [BOARD_ID, true, id]);

  // Allow for this chat ends here (turnCommands.test.ts). The website's page on the agent and the
  // FAQ say how far it goes, and change with #4293.
  chat.setAsk("chat", false);
  open = { ...board(stickies(1)), id: OTHER_BOARD_ID, name: "Roadmap" };
  assertEquals(await ask("Tidy this one"), [OTHER_BOARD_ID, false, id]);

  // Ask before edits takes it back, and so does a new chat.
  chat.setAsk("chat", true);
  assertEquals(await ask("And this"), [OTHER_BOARD_ID, true, id]);
  chat.setAsk("chat", false);
  assert(chat.startAgain() !== null);
  assertEquals(await ask("In a new chat"), [OTHER_BOARD_ID, true, chat.chat]);
});
