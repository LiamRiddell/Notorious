/**
 * @module
 * The chat's last conversation back after a reload (chatRestore.ts, ADR-0670, issue #3928). A
 * stand-in core does what the real core does for the chat (keeps each turn in a vault thread as it
 * runs and remembers the board's last conversation in the device state), a first window talks to it,
 * and a second window (a new store, as a reload makes) reads the conversation back. Covered: the
 * round trip with the same chat id, a reload in the middle of a reply, text that names blocks that
 * are gone, a damaged thread, a vault that is locked and then opens, two boards with their own
 * conversations, a chat that is not empty, and that the restore only reads and no key is ever
 * near it.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertRejects, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BridgeError, PageCommandError } from "@notorious/app/plugin";
import {
  CHAT_TURNS,
  type ChatTurnsOfBoard,
  MAX_CHAT_TURNS,
  THREAD_PAGE,
  type ThreadMessageView,
} from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import {
  INTERRUPTED_CODE,
  linesOfTurn,
  restoreChat,
  type RestoreSource,
  sessionOfTurns,
  turnsOfBoard,
} from "../src/chatRestore.ts";
import { beginRestore, hostRestoreSource } from "../src/chatRestoreHook.ts";
import { type SendDeps, startSend } from "../src/chatSend.ts";
import { runChatCommand } from "../src/chatRun.ts";
import { historyOf } from "../src/chatSession.ts";
import { ChatStore } from "../src/chatStore.ts";
import type { CoreRoute } from "../src/chatLive.ts";
import { board, BOARD_ID, derive, OTHER_BOARD_ID, stickies } from "./contextFixtures.ts";

const KEY = "sk-SECRETKEY-0123456789";
const AGENT = "gpt-5 (built-in agent)";

/**
 * A 26 character id made from a number.
 */
function idOf(index: number): string {
  return `01JB8Q${index.toString().padStart(20, "0")}`;
}

/**
 * A stand-in core that keeps turns as the real one does: each question runs as a turn with a thread
 * of its own holding the question and the end, and the device state names the board's last
 * conversation. `locked` makes every thread read refuse, as a locked vault does; a thread in
 * `damaged` refuses alone.
 */
class StandInCore {
  readonly threads = new Map<string, ThreadMessageView[]>();
  readonly written = new Map<string, string>();
  readonly seen: string[] = [];
  locked = false;
  readonly damaged = new Set<string>();
  #next = 1;
  /**
   * Settles the reply of the next turn: while it is set the turn is mid-reply.
   */
  gate: Promise<void> | null = null;
  reply = (question: string) => `Answer to ${question}`;

  /**
   * Runs `app.agent.run` the way the core does: keep the question, link the turn, wait, keep the end.
   */
  async run(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    const thread = idOf(this.#next++);
    const question = String(input["question"]);
    const board = typeof input["board"] === "string" ? input["board"] : null;
    const chat = String(input["chat"]);
    this.threads.set(thread, [this.#message("request", "Sam", "person", question)]);
    if (board !== null) this.#link(board, chat, thread, thread);
    await this.gate;
    const text = this.reply(question);
    this.threads.get(thread)?.push(this.#message("message", AGENT, "agent", text));
    if (board !== null) this.#end(board, chat, thread);
    return { answer: { ok: true, text, thread, code: null } };
  }

  #message(
    kind: "request" | "message",
    name: string,
    who: "person" | "agent",
    text: string,
  ): ThreadMessageView {
    return {
      id: idOf(900 + this.#next + (this.threads.size * 7)),
      author: { kind: who, name },
      at: this.#next,
      kind,
      text,
    };
  }

  #link(board: string, chat: string, thread: string, open: string | null): void {
    const all = this.#turns();
    const kept = all[board];
    const threads = kept?.chat === chat
      ? [...kept.threads.filter((one) => one !== thread), thread]
      : [thread];
    all[board] = { chat, threads: threads.slice(-MAX_CHAT_TURNS), open };
    this.written.set("chat.turns", JSON.stringify(all));
  }

  /**
   * The core's end of a turn: it changes the entry only while it is still this chat's and this turn is
   * the open one, so a chat left behind in the meantime stays forgotten.
   */
  #end(board: string, chat: string, thread: string): void {
    const kept = this.#turns()[board];
    if (kept?.chat === chat && kept.open === thread) this.#link(board, chat, thread, null);
  }

  /**
   * The core's word on a chat left behind: every board's memory of it goes.
   */
  #forget(value: unknown): void {
    const left = Object.entries(this.#turns()).filter(([, each]) =>
      !(typeof value === "string" && value.includes(`"${each.chat}"`))
    );
    this.written.set("chat.turns", JSON.stringify(Object.fromEntries(left)));
  }

  #turns(): Record<string, ChatTurnsOfBoard> {
    const text = this.written.get("chat.turns");
    const read = text === undefined ? null : check(CHAT_TURNS, JSON.parse(text));
    return read?.ok === true ? { ...read.value } : {};
  }

  /**
   * The route the page's registered commands take: the run, and the device state's read.
   */
  readonly route: CoreRoute = {
    command: async <Answer>(
      name: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ): Promise<Answer> => {
      this.seen.push(name);
      const value = name === "app.agent.run"
        ? await this.run(input)
        : name === "app.device.read"
        ? { values: Object.fromEntries(this.written) }
        : name === "app.device.keep"
        ? (this.#forget(input["value"]), { kept: true })
        : null;
      const read = check(answer, value, name);
      if (!read.ok) throw new BridgeError(`the core answered ${name} with something unreadable`);
      return read.value;
    },
  };

  /**
   * What a reloaded page reads: the core's device state and the vault's threads.
   */
  readonly source: RestoreSource = {
    commands: () => this.route,
    thread: (thread) => {
      this.seen.push("thread.read");
      if (this.locked || this.damaged.has(thread)) {
        return Promise.reject(new BridgeError("that thread cannot be read now"));
      }
      const page = { messages: this.threads.get(thread) ?? [], more: false };
      const read = check(THREAD_PAGE, page);
      if (!read.ok) return Promise.reject(new BridgeError("the thread did not read"));
      return Promise.resolve(read.value);
    },
  };
}

/**
 * Deps for a window that asks `core`, on board `open`.
 */
function depsFor(core: StandInCore, open = board(stickies(2))): SendDeps {
  return {
    model: () => ({ name: "gpt-5" }),
    context: () => derive(open),
    commands: () => core.route,
  };
}

/**
 * Asks `questions` in order from `store` and waits for each end.
 */
async function talk(store: ChatStore, core: StandInCore, ...questions: string[]): Promise<void> {
  for (const question of questions) {
    const started = startSend(store, depsFor(core), question);
    assert(started.ok);
    await started.done;
  }
}

/**
 * The lines of a store as kind and text.
 */
function said(store: ChatStore): Array<[string, string]> {
  return store.snapshot().session.lines.map((line) => [line.kind, line.text]);
}

Deno.test("a reload brings the last conversation back from the vault, under the same chat, and the next turn joins it", async () => {
  const core = new StandInCore();
  const before = new ChatStore();
  await talk(before, core, "What is here?", "Tidy it");
  // The reload: a new window with an empty chat and nothing but the core and the vault.
  const after = new ChatStore();
  assertEquals(after.snapshot().session.lines.length, 0);
  assertEquals(await restoreChat(after, BOARD_ID, core.source), "restored");
  assertEquals(said(after), [
    ["person", "What is here?"],
    ["agent", "Answer to What is here?"],
    ["person", "Tidy it"],
    ["agent", "Answer to Tidy it"],
  ]);
  assertEquals(after.chat, before.chat);
  const agent = after.snapshot().session.lines[1];
  assert(agent?.kind === "agent");
  assertEquals([agent.model, agent.steps], ["gpt-5", []]);
  // The model is given the restored conversation as its history, and the next turn is the same chat.
  assertEquals(historyOf(after.snapshot().session).map((each) => each.text).slice(0, 2), [
    "What is here?",
    "Answer to What is here?",
  ]);
  await talk(after, core, "And now?");
  const third = after.snapshot().session.lines.length;
  assertEquals(third, 6);
  const again = new ChatStore();
  assertEquals(await restoreChat(again, BOARD_ID, core.source), "restored");
  assertEquals(again.snapshot().session.lines.length, 6);
});

Deno.test("a reload in the middle of a reply reads the question and one line saying the reply did not finish", async () => {
  const core = new StandInCore();
  let release: () => void = () => {};
  core.gate = new Promise<void>((resolve) => release = resolve);
  const before = new ChatStore();
  const started = startSend(before, depsFor(core), "Plan the trip");
  assert(started.ok);
  const after = new ChatStore();
  assertEquals(await restoreChat(after, BOARD_ID, core.source), "restored");
  const lines = after.snapshot().session.lines;
  assertEquals(lines.map((line) => line.kind), ["person", "system"]);
  const notice = lines[1];
  assert(notice?.kind === "system");
  assertEquals([notice.tone, notice.code, notice.steps], ["error", INTERRUPTED_CODE, []]);
  // The old window's run ends later; a reload after that finds the whole turn.
  release();
  await started.done;
  const later = new ChatStore();
  assertEquals(await restoreChat(later, BOARD_ID, core.source), "restored");
  assertEquals(said(later).map(([kind]) => kind), ["person", "agent"]);
});

Deno.test("text that names blocks that are gone comes back as plain text with nothing to open, undo or show", async () => {
  const core = new StandInCore();
  core.reply = () => "Moved s7 and the sticky named Budget [s9](block:s9) to the left.";
  await talk(new ChatStore(), core, "Move s7");
  // The blocks are gone from the board now; the conversation still reads.
  const after = new ChatStore();
  await restoreChat(after, BOARD_ID, core.source);
  const reply = after.snapshot().session.lines[1];
  assert(reply?.kind === "agent");
  assertEquals(reply.text, "Moved s7 and the sticky named Budget [s9](block:s9) to the left.");
  assertEquals([reply.steps, reply.turn, reply.approval], [[], undefined, undefined]);
  const person = after.snapshot().session.lines[0];
  assert(person?.kind === "person");
  assertEquals(person.chips, []);
});

Deno.test("a damaged thread leaves its turn out and the others return; one that holds no question is left out too", async () => {
  const core = new StandInCore();
  await talk(new ChatStore(), core, "One", "Two", "Three");
  core.damaged.add(idOf(2));
  const after = new ChatStore();
  assertEquals(await restoreChat(after, BOARD_ID, core.source), "restored");
  assertEquals(said(after).filter(([kind]) => kind === "person").map(([, text]) => text), [
    "One",
    "Three",
  ]);
  // A thread with an answer and no question (a file cut short) is no turn.
  core.damaged.clear();
  core.threads.set(
    idOf(2),
    (core.threads.get(idOf(2)) ?? []).filter((message) => message.kind !== "request"),
  );
  const next = new ChatStore();
  await restoreChat(next, BOARD_ID, core.source);
  assertEquals(said(next).filter(([kind]) => kind === "person").length, 2);
  // Every thread damaged is no conversation, and the chat stays empty and usable.
  for (const thread of core.threads.keys()) core.damaged.add(thread);
  const none = new ChatStore();
  assertEquals(await restoreChat(none, BOARD_ID, core.source), "nothing");
  assertEquals(none.snapshot().session.lines.length, 0);
});

Deno.test("a locked vault brings nothing back and changes nothing, and the conversation returns once it opens", async () => {
  const core = new StandInCore();
  await talk(new ChatStore(), core, "Before the lock");
  const kept = core.written.get("chat.turns");
  core.locked = true;
  const locked = new ChatStore();
  const chatBefore = locked.chat;
  assertEquals(await restoreChat(locked, BOARD_ID, core.source), "nothing");
  assertEquals(locked.snapshot().session.lines.length, 0);
  assertEquals(locked.chat, chatBefore);
  // Nothing was written by asking, so the memory of the conversation is as it was.
  assertEquals(core.written.get("chat.turns"), kept);
  core.locked = false;
  assertEquals(await restoreChat(locked, BOARD_ID, core.source), "restored");
  assertEquals(said(locked)[0], ["person", "Before the lock"]);
});

Deno.test("a failure that is not the core's refusal is thrown, never swallowed", async () => {
  const core = new StandInCore();
  await talk(new ChatStore(), core, "One");
  const broken: RestoreSource = {
    commands: () => core.route,
    thread: () => Promise.reject(new TypeError("a bug")),
  };
  await assertRejects(() => restoreChat(new ChatStore(), BOARD_ID, broken), TypeError);
});

Deno.test("two boards keep their own conversations, and a board with none brings back nothing", async () => {
  const core = new StandInCore();
  const plan = new ChatStore();
  const trip = new ChatStore();
  await talk(plan, core, "Plan question");
  const tripBoard = { ...board(stickies(1)), id: OTHER_BOARD_ID };
  const started = startSend(trip, depsFor(core, tripBoard), "Trip question");
  assert(started.ok);
  await started.done;
  const first = new ChatStore();
  const second = new ChatStore();
  await restoreChat(first, BOARD_ID, core.source);
  await restoreChat(second, OTHER_BOARD_ID, core.source);
  assertEquals(said(first)[0], ["person", "Plan question"]);
  assertEquals(said(second)[0], ["person", "Trip question"]);
  assertEquals(said(first).length, 2);
  assertEquals(first.chat, plan.chat);
  assertEquals(second.chat, trip.chat);
  const third = new ChatStore();
  assertEquals(await restoreChat(third, idOf(77), core.source), "nothing");
});

Deno.test("a chat that has begun is never overwritten, a chat forgotten or a board left meanwhile is not filled, and a restore reads only", async () => {
  const core = new StandInCore();
  await talk(new ChatStore(), core, "Old");
  core.seen.length = 0;
  const begun = new ChatStore();
  begun.beginTurn("Typing now", [], "gpt-5");
  assertEquals(await restoreChat(begun, BOARD_ID, core.source), "skipped");
  assertEquals(begun.snapshot().session.lines.length, 1);
  assertEquals(core.seen, []);
  const left = new ChatStore();
  assertEquals(await restoreChat(left, BOARD_ID, core.source, () => false), "skipped");
  assertEquals(left.snapshot().session.lines.length, 0);
  const forgotten = new ChatStore();
  const slow: RestoreSource = {
    ...core.source,
    thread: (thread) => {
      forgotten.reset();
      return core.source.thread(thread);
    },
  };
  assertEquals(await restoreChat(forgotten, BOARD_ID, slow), "skipped");
  assertEquals(forgotten.snapshot().session.lines.length, 0);
  // A restore asks the device state and reads threads, and nothing else.
  core.seen.length = 0;
  await restoreChat(new ChatStore(), BOARD_ID, core.source);
  assertEquals([...new Set(core.seen)].sort(), ["app.device.read", "thread.read"]);
});

Deno.test("no key is in what a restore reads or draws", async () => {
  const core = new StandInCore();
  const first = new ChatStore();
  await talk(first, core, "Hello");
  const after = new ChatStore();
  await restoreChat(after, BOARD_ID, core.source);
  const everything = JSON.stringify([
    after.snapshot(),
    [...core.written],
    [...core.threads],
    core.seen,
  ]);
  assertFalse(everything.includes(KEY));
  assertFalse(everything.includes("example.com"));
});

Deno.test("the turns of a board are read from the device text through the schema, and hostile text reads as none", async () => {
  await expectPrototypeUntouched(() => {
    const good = JSON.stringify({
      [BOARD_ID]: { chat: "chat-aaaa-1111", threads: [idOf(1)], open: null },
    });
    assertEquals(turnsOfBoard(good, BOARD_ID)?.threads, [idOf(1)]);
    assertEquals(turnsOfBoard(good, OTHER_BOARD_ID), null);
    assertEquals(turnsOfBoard(undefined, BOARD_ID), null);
    for (const text of ["", "{", "[]", "null", '{"__proto__":{"x":1}}', "x".repeat(70_000)]) {
      assertEquals(turnsOfBoard(text, BOARD_ID), null, text.slice(0, 20));
    }
    for (const word of PROTOTYPE_WORDS) assertEquals(turnsOfBoard(good, word), null, word);
    // Thread ids that could climb out of a folder, or a key in the entry, are not read.
    const climbing = JSON.stringify({
      [BOARD_ID]: { chat: "chat-aaaa-1111", threads: ["../x"], open: null },
    });
    assertEquals(turnsOfBoard(climbing, BOARD_ID), null);
    const keyed = JSON.stringify({
      [BOARD_ID]: { chat: "chat-aaaa-1111", threads: [], open: null, key: KEY },
    });
    assertEquals(turnsOfBoard(keyed, BOARD_ID), null);
    return Promise.resolve();
  });
});

Deno.test("a turn's lines: the end is the agent's last message, a person's or a request from an agent is no part of it", () => {
  const message = (
    id: number,
    kind: "request" | "message",
    who: "person" | "agent",
    text: string,
  ): ThreadMessageView => ({
    id: idOf(id),
    author: { kind: who, name: who === "agent" ? AGENT : "Sam" },
    at: id,
    kind,
    text,
  });
  const thread = [
    message(1, "request", "person", "Do it"),
    message(2, "message", "agent", "The agent was refused board_block_add: no."),
    message(3, "message", "person", "A person's later note"),
    message(4, "request", "agent", "An agent claims to ask"),
    message(5, "message", "agent", "Done after a refusal."),
  ];
  const lines = linesOfTurn(thread, false, 10);
  assertEquals(lines.map((line) => [line.kind, line.id, line.text]), [
    ["person", 10, "Do it"],
    ["agent", 11, "Done after a refusal."],
  ]);
  // Open, or with no end, it is the interrupted line, never a refusal read as the reply.
  assertEquals(linesOfTurn(thread, true, 1).map((line) => line.kind), ["person", "system"]);
  assertEquals(linesOfTurn(thread.slice(0, 1), false, 1).map((line) => line.kind), [
    "person",
    "system",
  ]);
  // No question from the person, no turn.
  assertEquals(linesOfTurn(thread.slice(1), false, 1), []);
  assertEquals(linesOfTurn([], false, 1), []);
  const session = sessionOfTurns(["a", "b"], [thread, null], null);
  assertEquals(session.lines.map((line) => line.id), [1, 2]);
  assertEquals(session.next, 3);
  assertEquals(session.turn, null);
});

Deno.test("hostRestoreSource asks the board's host for a thread's latest messages, and is none for a host with no way to call", async () => {
  assertEquals(hostRestoreSource({ call: undefined }), null);
  const asked: Array<[string, unknown]> = [];
  const source = hostRestoreSource({
    call: (method, params) => {
      asked.push([method, params]);
      return Promise.resolve({ messages: [], more: false });
    },
  });
  assert(source !== null);
  assertEquals((await source.thread(idOf(1))).messages, []);
  assertEquals(asked[0], ["thread.read", { thread: idOf(1), before: null, limit: 200 }]);
  assert(source.commands() !== null);
});

Deno.test("the window begins a restore for the board on screen when its host can call, and takes it away when the board goes", async () => {
  const core = new StandInCore();
  await talk(new ChatStore(), core, "Before");
  const host = {
    call: (method: string, params: Record<string, unknown>) =>
      method === "thread.read"
        ? core.source.thread(String(params["thread"]))
        : Promise.resolve({ values: Object.fromEntries(core.written) }),
  };
  // A board whose host is not there yet, or cannot call, begins nothing.
  assertEquals(beginRestore(new ChatStore(), BOARD_ID, () => null), null);
  assertEquals(beginRestore(new ChatStore(), BOARD_ID, () => ({ call: undefined })), null);
  // A stand-in core (a story) is never asked.
  const standIn = new ChatStore();
  standIn.useCore(() => core.route);
  assertEquals(beginRestore(standIn, BOARD_ID, () => host), null);
  assertEquals(core.seen.filter((name) => name === "thread.read").length, 0);
  // A board whose host can call is restored; taken away at once, the late answer fills nothing.
  const here = new ChatStore();
  const keep = beginRestore(here, BOARD_ID, () => host);
  assert(keep !== null);
  for (let tries = 0; tries < 50 && here.snapshot().session.lines.length === 0; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assertEquals(said(here)[0], ["person", "Before"]);
  const left = new ChatStore();
  const stop = beginRestore(left, BOARD_ID, () => host);
  assert(stop !== null);
  stop();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(left.snapshot().session.lines.length, 0);
});

/**
 * Deps for the New chat command that reach `core`.
 */
function newChatDeps(core: StandInCore, open = board(stickies(2))): SendDeps {
  return depsFor(core, open);
}

Deno.test("New chat: after it a reload, a restart or a switch of board and back shows an empty chat, though nothing was said in the new one", async () => {
  const core = new StandInCore();
  const chat = new ChatStore();
  await talk(chat, core, "On the plan");
  // The same chat goes on to a second board, as the window's one chat does.
  const tripBoard = { ...board(stickies(1)), id: OTHER_BOARD_ID };
  const started = startSend(chat, depsFor(core, tripBoard), "On the trip");
  assert(started.ok);
  await started.done;
  assertEquals(core.threads.size, 2);
  runChatCommand("app.chat.new", {}, chat, undefined, newChatDeps(core));
  assertEquals(chat.snapshot().session.lines.length, 0);
  // Let the core's word land (it is not awaited by the person).
  await Promise.resolve();
  assertEquals(core.seen.includes("app.device.keep"), true);
  for (const id of [BOARD_ID, OTHER_BOARD_ID]) {
    const reloaded = new ChatStore();
    assertEquals(await restoreChat(reloaded, id, core.source), "nothing", id);
    assertEquals(reloaded.snapshot().session.lines.length, 0);
  }
  // The threads in the vault stay as they are.
  assertEquals(core.threads.size, 2);
});

Deno.test("New chat: a turn that ends just after it was pressed in another window brings the old conversation back to nobody", async () => {
  const core = new StandInCore();
  let release: () => void = () => {};
  core.gate = new Promise<void>((resolve) => release = resolve);
  const first = new ChatStore();
  const running = startSend(first, depsFor(core), "Slow question");
  assert(running.ok);
  // Another window opens the board mid reply, sees the question and starts the chat again.
  const second = new ChatStore();
  assertEquals(await restoreChat(second, BOARD_ID, core.source), "restored");
  runChatCommand("app.chat.new", {}, second, undefined, newChatDeps(core));
  await Promise.resolve();
  release();
  await running.done;
  // The first window's turn ended after the forgetting: the memory stays empty.
  assertEquals(await restoreChat(new ChatStore(), BOARD_ID, core.source), "nothing");
  // The new chat's own first question is remembered under its new id.
  await talk(second, core, "Fresh start");
  const again = new ChatStore();
  assertEquals(await restoreChat(again, BOARD_ID, core.source), "restored");
  assertEquals(said(again)[0], ["person", "Fresh start"]);
  assertEquals(again.chat, second.chat);
});

Deno.test("New chat: refused by name while a turn runs and while nothing is said, sending nothing and changing nothing", async () => {
  const core = new StandInCore();
  const chat = new ChatStore();
  const before = chat.snapshot();
  assertThrows(
    () => runChatCommand("app.chat.new", {}, chat, undefined, newChatDeps(core)),
    PageCommandError,
    "nothing said",
  );
  assert(chat.snapshot() === before);
  let release: () => void = () => {};
  core.gate = new Promise<void>((resolve) => release = resolve);
  const running = startSend(chat, depsFor(core), "Busy");
  assert(running.ok);
  const during = chat.snapshot();
  assertThrows(
    () => runChatCommand("app.chat.new", {}, chat, undefined, newChatDeps(core)),
    PageCommandError,
    "still answering",
  );
  assert(chat.snapshot() === during);
  assertFalse(core.seen.includes("app.device.keep"));
  release();
  await running.done;
});

Deno.test("New chat: the draft and the context stay, the chat takes a new id, Allow for this chat ends and the keyboard goes to the composer", async () => {
  const core = new StandInCore();
  const chat = new ChatStore();
  await talk(chat, core, "One");
  chat.setDraft("half a thought");
  chat.setAsk("chat", false);
  assertEquals(chat.askNow(), false);
  const old = chat.chat;
  const generation = chat.generation;
  const focus = chat.snapshot().focus?.id ?? 0;
  assertEquals(chat.startAgain(), old);
  assertEquals(chat.snapshot().draft, "half a thought");
  assertEquals(chat.askNow(), true);
  assert(chat.chat !== old);
  assertEquals(chat.generation, generation + 1);
  assertEquals(chat.snapshot().focus?.to, "composer");
  assert((chat.snapshot().focus?.id ?? 0) > focus);
  // Turn numbers start again, and the next question is a clean one: no history goes with it.
  assertEquals(historyOf(chat.snapshot().session), []);
  // Nothing said, so no second New chat.
  assertEquals(chat.startAgain(), null);
});

Deno.test("New chat: a core that cannot be reached leaves the chat emptied and the failure to the watchdog, never thrown at the person", async () => {
  const chat = new ChatStore();
  const core = new StandInCore();
  await talk(chat, core, "One");
  const gone: SendDeps = {
    ...depsFor(core),
    commands: () => ({
      command: () => Promise.reject(new BridgeError("gone", undefined, { cause: "no" })),
    }),
  };
  runChatCommand("app.chat.new", {}, chat, undefined, gone);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assertEquals(chat.snapshot().session.lines.length, 0);
});
