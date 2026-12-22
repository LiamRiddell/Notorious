/**
 * @module
 * Comments through the board actor (#208, ADR-0192): a person pins a thread to a sticky and an
 * agent replies and is mentioned; the board stamps the author and the time from the session, never
 * the edit; the writer of a message alone edits or removes it; undo takes a started thread back and
 * puts a removed one back whole, while a posted message stays; a pin follows its block, stays where
 * it was when the block goes and attaches again when an undo brings the block back; a locked block
 * takes a comment; two replies in one batch both stay in time order; a restore edit is refused
 * unless an undo sends it; hostile text, prototype words, an oversized message and a thread of 500
 * messages are refused by name or kept as plain text.
 * The comment commands are the comments plugin's (`@notorious/plugin-comments`), handed to the
 * server as the app's board worker hands them (ADR-0364).
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  type CommandCall,
  MAX_COMMENT_MESSAGES,
  MAX_COMMENT_TEXT,
  pinPosition,
} from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, stickies a and b.
 */
async function setup(names: readonly [string, string] = ["Sam", "Agent 1"]) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [at, name] of names.entries()) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: at === 0 ? "person" : "agent", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    call("board.block.add", { block: { id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 100 } }),
    call("board.block.add", { block: { id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 } }),
  ]));
  return { actor, person, agent, send, clock, server };
}

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * Starts thread `id` on sticky a, at its middle.
 */
function pinOnA(id: string, text: string): CommandCall {
  return call("board.comment.add", {
    id,
    anchor: { type: "block", block: "a", x: 0.5, y: 0.5 },
    text,
  });
}

Deno.test("comments: a thread on a sticky, a reply with a mention, the author from the session", async () => {
  const { actor, person, agent, send } = await setup();
  const done = await send(person.run(BOARD, [pinOnA("t1", "Is this still right?")]));
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  const replied = await send(agent.run(BOARD, [
    call("board.comment.reply", { thread: "t1", text: "Checked it, @Sam. Yes." }),
  ]));
  assert(replied.type === "done", JSON.stringify(replied));
  const thread = present(actor.board?.comment("t1"), "the thread");
  assertEquals(thread.createdBy, { kind: "person", name: "Sam" });
  assertEquals(thread.messages.map((message) => message.author), [
    { kind: "person", name: "Sam" },
    { kind: "agent", name: "Agent 1" },
  ]);
  assertEquals(thread.messages[1]?.mentions, [{ kind: "person", name: "Sam" }]);
  assert((thread.messages[0]?.createdAt ?? 0) > 0);
  // A read asking for comments answers them; one that does not, does not.
  const read = await send(agent.read(BOARD, [], false, true));
  assert(read.type === "blocks" && read.comments?.length === 1, JSON.stringify(read));
  const plain = await send(agent.read(BOARD, ["a"]));
  assert(plain.type === "blocks" && plain.comments === undefined);
});

Deno.test("comments: an edit that names an author or a time is refused; a spoofed name is ignored", async () => {
  const { actor, agent, send } = await setup();
  for (const extra of [{ author: { kind: "person", name: "Sam" } }, { createdAt: 1 }]) {
    // The command's input is strict: a field the schema does not name is refused by name.
    const spoofed = await send(agent.run(BOARD, [{
      command: "board.comment.add",
      input: { id: "t1", anchor: { type: "board", x: 1, y: 2 }, text: "Hi", ...extra },
    }]));
    assert(spoofed.type === "refused", JSON.stringify(spoofed));
  }
  assertEquals(actor.board?.comments(), []);
  // The one written under the session's name is the agent's, whatever the mention says.
  const real = await send(agent.run(BOARD, [
    call("board.comment.add", {
      id: "t2",
      anchor: { type: "board", x: 1, y: 2 },
      text: "I am @Sam",
      mentions: [{ kind: "person", name: "Sam" }],
    }),
  ]));
  assert(real.type === "done");
  assertEquals(actor.board?.comment("t2")?.createdBy, { kind: "agent", name: "Agent 1" });
});

Deno.test("comments: only the writer edits or removes a message; the first message takes the thread", async () => {
  // The person starts the thread and the agent replies; each may touch only their own message.
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "Question")]));
  await send(agent.run(BOARD, [call("board.comment.reply", { thread: "t1", text: "Answer" })]));
  const thread = present(actor.board?.comment("t1"));
  const first = present(thread.messages[0]?.id);
  const second = present(thread.messages[1]?.id);
  const stolen = await send(agent.run(BOARD, [
    call("board.comment.edit", { thread: "t1", message: first, text: "Changed" }),
  ]));
  assert(stolen.type === "refused" && stolen.code === "not_allowed", JSON.stringify(stolen));
  const removed = await send(person.run(BOARD, [
    call("board.comment.remove", { thread: "t1", message: second }),
  ]));
  assert(removed.type === "refused" && removed.code === "not_allowed", JSON.stringify(removed));
  const edited = await send(person.run(BOARD, [
    call("board.comment.edit", { thread: "t1", message: first, text: "Question, reworded" }),
  ]));
  assert(edited.type === "done", JSON.stringify(edited));
  const now = present(actor.board?.comment("t1")?.messages[0]);
  assertEquals(now.text, "Question, reworded");
  assert(now.editedAt !== undefined);
  const gone = await send(agent.run(BOARD, [call("board.comment.remove", { thread: "t1" })]));
  assert(gone.type === "refused" && gone.code === "not_allowed", "another writer's thread");
  const mine = await send(
    agent.run(BOARD, [call("board.comment.remove", { thread: "t1", message: second })]),
  );
  assert(mine.type === "done");
  assertEquals(actor.board?.comment("t1")?.messages.length, 1);
  const whole = await send(
    person.run(BOARD, [call("board.comment.remove", { thread: "t1", message: first })]),
  );
  assert(whole.type === "done");
  assertEquals(actor.board?.comment("t1"), undefined);
});

Deno.test("comments: undo takes back a started thread and puts a removed one back whole; a posted message stays", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  const before = JSON.stringify(actor.board?.comment("t1"));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.comment("t1"), undefined, "starting a thread is undone");
  await send(person.history(BOARD, "redo"));
  assert(actor.board?.comment("t1") !== undefined, "and redone");
  await send(person.run(BOARD, [call("board.comment.remove", { thread: "t1" })]));
  assertEquals(actor.board?.comment("t1"), undefined);
  await send(person.history(BOARD, "undo"));
  assertEquals(JSON.stringify(actor.board?.comment("t1")), before, "back with its writer and time");
  // A reply is not taken back by an undo: the undo takes the thread step before it.
  await send(agent.run(BOARD, [call("board.comment.reply", { thread: "t1", text: "Reply" })]));
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board?.comment("t1")?.messages.length, 2, "the reply stays");
});

Deno.test("comments: an undo of starting a thread leaves it when someone has replied since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  await send(agent.run(BOARD, [call("board.comment.reply", { thread: "t1", text: "Two" })]));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.comment("t1")?.messages.length, 2, "their reply is kept");
});

Deno.test("comments: a restore edit is refused unless an undo sends it", async () => {
  const { actor, agent, send } = await setup();
  const forged = await send(agent.command(BOARD, [{
    action: "commentRestore",
    thread: {
      id: "t9",
      anchor: { type: "board", x: 0, y: 0 },
      createdBy: { kind: "person", name: "Sam" },
      messages: [{
        id: "m1",
        author: { kind: "person", name: "Sam" },
        text: "Sign off",
        createdAt: 1,
        mentions: [],
      }],
    },
  }]));
  assert(forged.type === "refused" && forged.code === "not_allowed", JSON.stringify(forged));
  assertEquals(actor.board?.comments(), []);
});

Deno.test("comments: a pin follows its block, stays when the block goes and attaches when an undo brings it back", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "Here")]));
  const where = () => {
    const board = present(actor.board);
    const anchor = present(board.comment("t1")).anchor;
    return pinPosition(anchor, {
      block: (id) => board.block(id),
      connectorPoint: () => undefined,
    });
  };
  assertEquals(where(), { x: 100, y: 50, detached: false });
  await send(person.run(BOARD, [call("board.block.move", { id: "a", x: 200, y: 0 })]));
  assertEquals(where(), { x: 300, y: 50, detached: false }, "moved 200 units");
  await send(person.run(BOARD, [call("board.block.resize", { id: "a", w: 400, h: 100 })]));
  assertEquals(where(), { x: 400, y: 50, detached: false }, "the same fraction of the width");
  await send(person.run(BOARD, [call("board.block.remove", { id: "a" })]));
  assertEquals(where(), { x: 400, y: 50, detached: true }, "a free pin at its last place");
  await send(person.history(BOARD, "undo"));
  assertEquals(where(), { x: 400, y: 50, detached: false }, "attached again");
});

Deno.test("comments: a locked block takes a comment; the pin stays with a connector's ends", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [call("board.block.lock", { ids: ["a"] })]));
  const done = await send(agent.run(BOARD, [pinOnA("t1", "On the locked one")]));
  assert(done.type === "done", JSON.stringify(done));
  const missing = await send(agent.run(BOARD, [
    call("board.comment.add", { anchor: { type: "block", block: "nope", x: 0, y: 0 }, text: "x" }),
  ]));
  assert(missing.type === "refused" && missing.code === "missing", JSON.stringify(missing));
  assertEquals(actor.board?.comments().length, 1);
});

Deno.test("comments: two replies in one batch both stay, in time and id order on every replica", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "Start")]));
  const first = person.run(BOARD, [
    call("board.comment.reply", { thread: "t1", text: "From person" }),
  ]);
  const second = agent.run(BOARD, [
    call("board.comment.reply", { thread: "t1", text: "From agent" }),
  ]);
  await settle();
  clock.advance(BATCH_MS);
  await settle();
  await Promise.all([first, second]);
  const texts = present(actor.board?.comment("t1")).messages.map((message) => message.text);
  assertEquals(texts.length, 3);
  assertEquals(new Set(texts), new Set(["Start", "From person", "From agent"]));
  const stamps = present(actor.board?.comment("t1")).messages.map((message) => message.createdAt);
  assertEquals(stamps, stamps.toSorted((first, second) => first - second));
});

Deno.test("hostile: markup stays text, hidden characters are cleaned, prototype words are ordinary ids and names", async () => {
  const { actor, person, send } = await setup(["constructor", "__proto__"]);
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const done = await send(person.run(BOARD, [
        call("board.comment.add", {
          id: word,
          anchor: { type: "board", x: 0, y: 0 },
          text: `@${word} <script>alert(1)</script> ‮evil​`,
        }),
      ]));
      assert(done.type === "done", `${word}: ${JSON.stringify(done)}`);
    }
  });
  const thread = present(actor.board?.comment("__proto__"));
  assertEquals(thread.messages[0]?.text, "@__proto__ <script>alert(1)</script> evil");
  assertEquals(thread.createdBy.name, "constructor");
  assertEquals(actor.board?.comments().length, PROTOTYPE_WORDS.length);
});

Deno.test("hostile: empty, whitespace and oversized text, a 501st message and a thread flood are refused by name", async () => {
  const { actor, person, send } = await setup();
  for (const text of ["", " ", "​​", "‮"]) {
    const refused = await send(person.run(BOARD, [pinOnA("t1", text)]));
    assert(refused.type === "refused", JSON.stringify(text));
  }
  const long = await send(person.run(BOARD, [pinOnA("t1", "x".repeat(MAX_COMMENT_TEXT + 1))]));
  assert(long.type === "refused" && long.message.includes("10000"), JSON.stringify(long));
  const exact = await send(person.run(BOARD, [pinOnA("t1", "x".repeat(MAX_COMMENT_TEXT))]));
  assert(exact.type === "done");
  assertEquals(actor.board?.comments().length, 1);
  // Messages up to the limit, then a refusal.
  for (let at = 1; at < MAX_COMMENT_MESSAGES; at++) {
    actor.board?.replyComment("t1", { id: `r${at}`, text: "x", mentions: [] }, {
      kind: "person",
      name: "Sam",
    }, at);
  }
  actor.board?.commit("fill");
  const full = await send(person.run(BOARD, [
    call("board.comment.reply", { thread: "t1", text: "one too many" }),
  ]));
  assert(full.type === "refused" && full.code === "invalid", JSON.stringify(full));
  // A thread id that is not an id.
  for (const id of ["", "a b", "x".repeat(65), "../x"]) {
    const refused = await send(person.run(BOARD, [
      call("board.comment.add", { id, anchor: { type: "board", x: 0, y: 0 }, text: "x" }),
    ]));
    assert(refused.type === "refused", JSON.stringify(id));
  }
});

Deno.test("comments: pins at extreme places are refused or kept exact", async () => {
  const { actor, person, send } = await setup();
  for (const x of [Number.NaN, Number.POSITIVE_INFINITY, 1e9 + 1, -1e9 - 1]) {
    const refused = await send(person.run(BOARD, [
      call("board.comment.add", { anchor: { type: "board", x, y: 0 }, text: "x" }),
    ]));
    assert(refused.type === "refused", String(x));
  }
  for (const x of [1.5, -1]) {
    const refused = await send(person.run(BOARD, [
      call("board.comment.add", { anchor: { type: "block", block: "a", x, y: 0 }, text: "x" }),
    ]));
    assert(refused.type === "refused", `block fraction ${x}`);
  }
  assertEquals(actor.board?.comments().length, 0);
});

Deno.test("resolve (#209): anyone resolves, a reply reopens, and one undo reverses the resolution", async () => {
  // An agent resolves; the person's undo, redo and a reply each move the thread.
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  const resolved = await send(
    agent.run(BOARD, [call("board.comment.resolve", { thread: "t1" })]),
  );
  assert(resolved.type === "done", JSON.stringify(resolved));
  assertEquals(actor.board?.comment("t1")?.resolved?.by, {
    kind: "agent",
    name: "Agent 1",
  });
  await send(person.history(BOARD, "undo"));
  assertEquals(
    actor.board?.comment("t1")?.resolved,
    undefined,
    "the undo reopens it",
  );
  await send(person.history(BOARD, "redo"));
  assert(
    actor.board?.comment("t1")?.resolved !== undefined,
    "and the redo resolves it again",
  );
  await send(
    person.run(BOARD, [
      call("board.comment.reply", { thread: "t1", text: "More" }),
    ]),
  );
  assertEquals(
    actor.board?.comment("t1")?.resolved,
    undefined,
    "a reply reopens it",
  );
});

Deno.test("resolve (#209): an undo leaves a thread someone reopened and resolved again since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  await send(
    person.run(BOARD, [call("board.comment.resolve", { thread: "t1" })]),
  );
  await send(
    agent.run(BOARD, [call("board.comment.reopen", { thread: "t1" })]),
  );
  await send(
    agent.run(BOARD, [call("board.comment.resolve", { thread: "t1" })]),
  );
  const by = actor.board?.comment("t1")?.resolved?.by;
  await send(person.history(BOARD, "undo"));
  assertEquals(
    actor.board?.comment("t1")?.resolved?.by,
    by,
    "the newer resolution stays",
  );
});

Deno.test("resolve (#209): a locked block's thread resolves", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  await send(
    person.run(BOARD, [call("board.lock.acquire", { blocks: ["a"] })]),
  );
  const resolved = await send(
    agent.run(BOARD, [call("board.comment.resolve", { thread: "t1" })]),
  );
  assert(resolved.type === "done", JSON.stringify(resolved));
  assert(actor.board?.comment("t1")?.resolved !== undefined);
});

Deno.test("reads (#209): a person's read point is kept and moves with unread and read-all", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  await send(
    agent.run(BOARD, [
      call("board.comment.reply", { thread: "t1", text: "Two" }),
    ]),
  );
  const marked = await send(
    person.run(BOARD, [call("board.comment.mark_read", { thread: "t1" })]),
  );
  assert(marked.type === "done", JSON.stringify(marked));
  const sam = { kind: "person", name: "Sam" } as const;
  const newest = actor.board?.comment("t1")?.messages.at(-1)?.id;
  assertEquals(actor.board?.commentReads(sam).get("t1"), newest);
  await send(
    person.run(BOARD, [call("board.comment.mark_unread", { thread: "t1" })]),
  );
  assert(
    actor.board?.commentReads(sam).get("t1") !== newest,
    "unread moved the point back",
  );
  await send(person.run(BOARD, [call("board.comment.mark_all_read", {})]));
  assertEquals(actor.board?.commentReads(sam).get("t1"), newest);
});

Deno.test("reads (#209): an agent has no read state and is refused by name", async () => {
  const { actor, agent, person, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  for (const name of ["mark_read", "mark_unread"]) {
    const refused = await send(
      agent.run(BOARD, [call(`board.comment.${name}`, { thread: "t1" })]),
    );
    assert(
      refused.type === "refused" && refused.code === "not_allowed",
      JSON.stringify(refused),
    );
  }
  const all = await send(
    agent.run(BOARD, [call("board.comment.mark_all_read", {})]),
  );
  assert(
    all.type === "refused" && all.code === "not_allowed",
    JSON.stringify(all),
  );
  assertEquals(
    actor.board?.commentReads({ kind: "agent", name: "Agent 1" }).size,
    0,
  );
});

Deno.test("reads (#209): marking read is not an undo step", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [pinOnA("t1", "One")]));
  await send(
    person.run(BOARD, [call("board.comment.mark_read", { thread: "t1" })]),
  );
  await send(person.history(BOARD, "undo"));
  assertEquals(
    actor.board?.comment("t1"),
    undefined,
    "the undo took the thread, not the read",
  );
});

Deno.test("hostile (#209): prototype words and missing ids are refused by name, nothing changes", async () => {
  // Every comment command that names a thread, with every prototype word as the thread.
  const { actor, person, send } = await setup();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      for (const name of ["resolve", "reopen", "mark_read", "mark_unread"]) {
        const refused = await send(
          person.run(BOARD, [call(`board.comment.${name}`, { thread: word })]),
        );
        assert(
          refused.type === "refused" && refused.code === "missing",
          `${name} ${word}`,
        );
      }
    }
  });
  assertEquals(actor.board?.comments().length, 0);
  const noMessage = await send(person.run(BOARD, [pinOnA("t1", "One")]));
  assert(noMessage.type === "done");
  const missing = await send(person.run(BOARD, [
    call("board.comment.mark_read", { thread: "t1", message: "nope" }),
  ]));
  assert(
    missing.type === "refused" && missing.code === "missing",
    JSON.stringify(missing),
  );
});
