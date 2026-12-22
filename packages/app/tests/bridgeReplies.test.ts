/**
 * @module
 * The page's bridge reads each answer through the Core API's shared models: a method's value
 * through its reply schema (`call`), a command's answer through the part of COMMAND_ANSWER it
 * gives (`command`), and each wait for events through `PAGE_EVENTS_ANSWER`. An
 * answer that does not fit is refused by name, never handed to a screen unread.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { BOARD_REOPENED, EXPORT_RESULT, MAX_PAGE_EVENTS, TREE_CHANGE } from "@notorious/protocol";
import { BoardController } from "../src/boardController.ts";
import type { BoardChromeEvents } from "../src/boardChromeEvents.ts";
import { Bridge, BridgeError, type PageBindings } from "../src/bridge.ts";
import { PendingRequests } from "../src/pendingRequests.ts";
import type { TreeEntry } from "../src/types.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A bridge over a fake core whose every request is answered with `value`.
 */
function answering(value: unknown, pending = new PendingRequests(null)): Bridge {
  const core = fakeCore({ answer: () => Promise.resolve(value) });
  return new Bridge(core.bindings, { pending, firstId: 1 });
}

Deno.test("call: a reply that fits its method's schema is read as that method's value", async () => {
  const done = await answering({ ok: true, seq: 4 }).call("board.run", { board: BOARD });
  assert(done.ok);
  assertEquals(done.seq, 4);
  const refused = { ok: false, code: "locked", message: "Someone else is moving it" };
  const answer = await answering(refused).call("board.history", { board: BOARD, step: "undo" });
  assert(!answer.ok);
  assertEquals([answer.code, answer.message], ["locked", "Someone else is moving it"]);
  // A method that only does something answers nothing, which the fake core sends as null.
  assertEquals(await answering(null).call("app.close.seen"), null);
  assertEquals(await answering("C:\\Vaults").call("app.folder.choose", {}), "C:\\Vaults");
  assertEquals(await answering(null).call("app.folder.choose", {}), null, "canceled");
});

Deno.test("call: a reply that does not fit is refused by method and field", async () => {
  const error = await assertRejects(
    () => answering({ ok: true, seq: -1 }).call("board.run", { board: BOARD }),
    BridgeError,
  );
  assert(error.message.startsWith("the core answered board.run with something unreadable"));
  assert(error.message.includes("seq"), error.message);
  // An unreadable answer is still an answer: a kept request is not sent again on reload.
  const pending = new PendingRequests(null);
  await assertRejects(() => answering("odd", pending).call("board.run", {}), BridgeError);
  assertEquals(pending.waiting, []);
});

Deno.test("call: hostile: no reply value reaches a screen unread or throws another error", async () => {
  await expectPrototypeUntouched(async () => {
    const odd = [
      ...VALUE_EDGES.filter((value) => value !== undefined),
      { ok: "yes" },
      { ok: true, seq: 1, extra: true },
      { ok: false, code: "no_such_code", message: "x" },
      { ok: false, code: "locked", message: "x".repeat(10_000) },
      ...PROTOTYPE_WORDS.map((word) => JSON.parse(`{"ok": true, "seq": 1, "${word}": {}}`)),
    ];
    for (const value of odd) {
      const reply = answering(value).call("board.run", { board: BOARD });
      await assertRejects(() => reply, BridgeError, undefined, String(typeof value));
    }
  });
});

Deno.test("call: a refusal from the core is still its own reason, not a reading problem", async () => {
  const core = fakeCore({
    answer: () => Promise.reject(Object.assign(new Error("The board stopped"), { problem: "x" })),
  });
  const bridge = new Bridge(core.bindings, { firstId: 1 });
  const error = await assertRejects(() => bridge.call("board.open", { board: BOARD }), BridgeError);
  assertEquals([error.message, error.problem], ["The board stopped", "x"]);
});

/**
 * One board in a vault's tree, as TREE_ENTRY reads it.
 */
const ENTRY: TreeEntry = {
  id: "1@1",
  kind: "board",
  name: "Plan",
  parent: null,
  index: 0,
  documentId: BOARD,
};

Deno.test("command: a command's answer is read through the schema the caller names", async () => {
  const change = { entries: [ENTRY], created: "1@1", board: BOARD };
  const bridge = answering(change);
  assertEquals(await bridge.command("tree.board.create", { name: "Plan" }, TREE_CHANGE), change);
  const written = { folder: "C:\\Exports", written: ["Plan.md"] };
  assertEquals(await answering(written).command("vault.export", {}, EXPORT_RESULT), written);
  const reopened = answering({ reopened: true });
  assertEquals(await reopened.command("app.board.reopen", { board: BOARD }, BOARD_REOPENED), {
    reopened: true,
  });
});

Deno.test("bridge: every answer is read through a schema; no unchecked request is left", async () => {
  assertEquals(Reflect.has(Bridge.prototype, "request"), false);
  // A reopen answered with another command's answer is refused by the field it lacks.
  const error = await assertRejects(
    () => answering({ shown: true }).command("app.board.reopen", {}, BOARD_REOPENED),
    BridgeError,
  );
  assert(error.message.startsWith("the core answered app.board.reopen with something unreadable"));
});

Deno.test("command: it sends command.run with the command and its input", async () => {
  const core = fakeCore({
    answer: () => Promise.resolve({ entries: [], created: null, board: null }),
  });
  const bridge = new Bridge(core.bindings, { firstId: 9 });
  await bridge.command("tree.rename", { entry: "1@1", name: "Next" }, TREE_CHANGE);
  assertEquals(core.sent[0], {
    type: "request",
    id: 9,
    method: "command.run",
    params: { command: "tree.rename", input: { entry: "1@1", name: "Next" } },
  });
});

Deno.test("command: an answer that does not fit is refused by command and field", async () => {
  const error = await assertRejects(
    () =>
      answering({ entries: "none", created: null, board: null }).command(
        "tree.move",
        {},
        TREE_CHANGE,
      ),
    BridgeError,
  );
  assert(error.message.startsWith("the core answered tree.move with something unreadable"));
  assert(error.message.includes("entries"), error.message);
  // An export answer is not a tree change, and the other way round.
  const written = { folder: "C:\\Exports", written: [] };
  await assertRejects(() => answering(written).command("tree.move", {}, TREE_CHANGE), BridgeError);
  const change = { entries: [], created: null, board: null };
  await assertRejects(
    () => answering(change).command("vault.export", {}, EXPORT_RESULT),
    BridgeError,
  );
});

Deno.test("command: a refusal from the core is its own reason, not a reading problem", async () => {
  const core = fakeCore({ answer: () => Promise.reject(new Error("No such board")) });
  const bridge = new Bridge(core.bindings, { firstId: 1 });
  const error = await assertRejects(
    () => bridge.command("tree.move", {}, TREE_CHANGE),
    BridgeError,
  );
  assertEquals(error.message, "No such board");
});

Deno.test("command: hostile: no answer reaches a screen unread or throws another error", async () => {
  await expectPrototypeUntouched(async () => {
    const odd = [
      ...VALUE_EDGES,
      { entries: [], created: null },
      { entries: [], created: null, board: null, extra: true },
      { entries: [{ ...ENTRY, id: "../1" }], created: null, board: null },
      { entries: [{ ...ENTRY, name: "x".repeat(10_000) }], created: null, board: null },
      ...PROTOTYPE_WORDS.map((word) =>
        JSON.parse(`{"entries": [], "created": null, "board": null, "${word}": {}}`)
      ),
    ];
    for (const value of odd) {
      const answer = answering(value).command("tree.move", {}, TREE_CHANGE);
      await assertRejects(() => answer, BridgeError, undefined, String(typeof value));
    }
    // A command named like an inherited property is only text in the message.
    for (const word of PROTOTYPE_WORDS) {
      const error = await assertRejects(
        () => answering(7).command(word, {}, TREE_CHANGE),
        BridgeError,
      );
      assert(error.message.includes(word), word);
    }
  });
});

/**
 * A chrome that records only the messages shown to the person.
 */
function recordingChrome(messages: string[]): BoardChromeEvents {
  return {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: (text) => messages.push(messageText(text)),
    peers: () => {},
  };
}

Deno.test("board writes: an unreadable answer to a write is shown, and the write fails", async () => {
  const messages: string[] = [];
  const controller = new BoardController(BOARD, answering({ ok: 1 }), recordingChrome(messages));
  const add = { command: "board.block.add", input: { block: { id: "n1" } } };
  assertEquals(await controller.run([add]), false);
  assertEquals(messages.length, 1);
  assert(messages[0]?.startsWith("the core answered board.run with something unreadable"));
  await controller.history("undo");
  assertEquals(messages.length, 2);
});

/**
 * Bindings whose events calls answer `answers` in turn, then wait for good; requests are
 * answered with nothing.
 */
function eventsAnswering(answers: readonly unknown[]): { bindings: PageBindings; calls: number[] } {
  const calls: number[] = [];
  const bindings: PageBindings = {
    notoriousRequest: (message) => {
      const id = typeof message === "object" && message !== null ? Reflect.get(message, "id") : 0;
      return Promise.resolve({ type: "reply", id, ok: true, value: null });
    },
    notoriousEvents: (cursor) => {
      calls.push(cursor);
      const next = answers[calls.length - 1];
      return next === undefined ? new Promise(() => {}) : Promise.resolve(next);
    },
  };
  return { bindings, calls };
}

Deno.test("events: an answer that is not the shared model is retried, never acted on", async () => {
  const event = { type: "event", topic: "app", seq: 2, name: "app.changed", data: null };
  const many = Array.from({ length: MAX_PAGE_EVENTS + 1 }, () => event);
  const { bindings, calls } = eventsAnswering([
    { cursor: 0, events: [], restart: true, extra: "field" },
    { cursor: 0, events: many, restart: false },
    { cursor: 1, events: [], restart: true },
    { cursor: 2, events: [event], restart: false },
  ]);
  const bridge = new Bridge(bindings, { firstId: 1 });
  const heard: string[] = [];
  const following = bridge.subscribe("app", (heardEvent) => heard.push(heardEvent.name));
  // Each refused answer waits before asking again, from where the page stood.
  await settle(1_200);
  await following;
  bridge.stop();
  assertEquals(calls.slice(0, 3), [-1, -1, -1]);
  assertEquals(calls[3], 1);
  assertEquals(heard, ["app.changed"]);
});
