/**
 * What the vault worker holds of an open board and the board lacks (lackedChanges.ts, #4342): the
 * board takes it in as one change of its own, which every client hears, the vault keeps and the
 * activity names no writer for, while writers go on writing; one that changes the note a person is
 * typing in waits until they are done; typing and moves from before it can still be undone, but for
 * typing in a note it changed; an undo names nobody for it; a planned run over a block it
 * changed is refused; and bytes that are no update, or that the board holds already, change nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import type { ActivityChange, ServerMessage } from "@notorious/protocol";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  type BoardActor,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "../module.ts";
import { takeInUpdate } from "../src/lackedChanges.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

const ANA = { kind: "person", name: "Ana" } as const;

/**
 * A note `id` with `text`, as a command adds it.
 */
function note(id: string, text = "", x = 0) {
  return { id, kind: "note" as const, x, y: 0, w: 320, h: 120, text };
}

/**
 * The board as its chunks hold it: the notes `typed` and `other`, joined by a line.
 */
function savedBoard(): Board {
  const board = Board.create();
  board.addBlock(note("typed", "abc"));
  board.addBlock(note("other", "one", 400));
  board.addConnector("line", "typed", "other");
  board.commit("saved");
  return board;
}

/**
 * What was made on `board` before a crash and never reached a chunk: the change `edit` makes on a
 * copy of it.
 */
function madeBefore(board: Board, edit: (copy: Board) => void): Uint8Array {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  const before = document.version();
  const copy = Board.open(document);
  edit(copy);
  copy.commit("before the crash");
  return document.exportSince(before);
}

/**
 * A client of the board, and what it heard.
 */
interface Heard {
  readonly client: CollaborationClient;
  readonly messages: ServerMessage[];
}

/**
 * A server with `savedBoard` open, what it hands the vault and reports, and two people and an agent
 * on it.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = savedBoard();
  const vault = CrdtDocument.create();
  vault.import(board.document.exportSince(null));
  const activity: ActivityChange[] = [];
  const keep = (update: Uint8Array) => {
    vault.import(update);
    return Promise.resolve();
  };
  const actor: BoardActor = server.openBoard(BOARD, board, keep, (told) => activity.push(...told));
  const join = async (kind: "person" | "agent", name: string): Promise<Heard> => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const messages: ServerMessage[] = [];
    client.listen((message) => messages.push(message));
    await after(client.hello({ kind, name }));
    await after(client.subscribe(BOARD));
    return { client, messages };
  };
  const after = async <Value>(asked: Promise<Value>): Promise<Value> => {
    await settle();
    clock.advance(20);
    await settle();
    return await asked;
  };
  // Long enough for the board's housekeeping, which looks again at what waits.
  const second = async () => {
    clock.advance(1_000);
    await settle();
    clock.advance(20);
    await settle();
  };
  const people = [await join("person", "Ana"), await join("person", "Ben")] as const;
  const agent = await join("agent", "Planner");
  return { server, board, vault, actor, activity, people, agent, after, second };
}

/**
 * The refusal in an answer, in its words, or undefined for one that is done.
 */
function refusedWith(answer: { type: string; message?: string }): string | undefined {
  return answer.type === "refused" ? answer.message : undefined;
}

const insert = (id: string, at: number, text: string) => ({
  command: "board.text.insert",
  input: { id, at, text },
});

Deno.test("lacked changes: what a crash left comes into an open board as one change every client hears", async () => {
  const { board, vault, actor, activity, people, agent, after } = await setup();
  const update = madeBefore(board, (copy) => {
    copy.addBlock(note("last", "told done", 800));
    copy.moveBlock("other", 40, 50);
    copy.removeConnector("line");
    const message = { id: "m1", text: "Look at this", mentions: [] };
    copy.addComment("talk", { type: "block", block: "typed", x: 0.5, y: 0.5 }, message, ANA, 1);
  });
  const before = actor.seq;
  actor.takeIn(update);
  await after(settle());
  for (const { client, messages } of [...people, agent]) {
    const replica = client.replica(BOARD);
    assert(replica !== undefined);
    assertEquals(replica.block("last")?.text, "told done");
    assertEquals(replica.block("other")?.x, 40);
    assertEquals(replica.connectors().size, 0);
    assertEquals(replica.comments().map((comment) => comment.id), ["talk"]);
    // One batch, which names what a window has to draw again and no writer's session.
    const batches = messages.flatMap((message) => message.type === "changes" ? [message] : []);
    assertEquals(batches.length, 1);
    assertEquals(batches[0]?.seq, before + 1);
    assertEquals(batches[0]?.commits.map((commit) => commit.session), ["board"]);
    assertEquals(batches[0]?.commits.flatMap((commit) => commit.blocks).sort(), ["last", "other"]);
    // Agents look at the comments again when a change says that it touched them.
    assertEquals(batches[0]?.commits.map((commit) => commit.comments), [true]);
  }
  assertEquals(Board.open(vault).block("last")?.text, "told done", "the vault is sent it back");
  assertEquals(activity.map((change) => [change.author, change.blockCount]), [[null, 2]]);
  assertEquals(activity[0]?.counts, {
    blocks: { added: 1, changed: 1, removed: 0 },
    connectors: { added: 0, changed: 0, removed: 1 },
  }, "History says what came back, what changed and what went");
  // The same again, and what the board holds already, change nothing.
  actor.takeIn(update);
  actor.takeIn(board.document.exportSince(null));
  await after(settle());
  assertEquals(actor.seq, before + 1);
});

Deno.test("lacked changes: a note folded or opened before the crash is named, so an open page draws it again", async () => {
  const { board, actor, people, after } = await setup();
  board.addBlock(note("folded", "", 800));
  board.setCollapsed("folded", true);
  board.commit("saved");
  const folds = () => ["typed", "other", "folded"].map((id) => board.block(id)?.collapsed);
  assertEquals(folds(), [false, false, true]);
  const named = async (edit: (copy: Board) => void): Promise<readonly string[]> => {
    const messages = people[0].messages.length;
    actor.takeIn(madeBefore(board, edit));
    await after(settle());
    const heard = people[0].messages.slice(messages);
    const commits = heard.flatMap((message) => message.type === "changes" ? message.commits : []);
    assertEquals(commits.map((commit) => commit.comments ?? false), commits.map(() => false));
    return commits.flatMap((commit) => commit.blocks);
  };
  assertEquals(await named((copy) => copy.setCollapsed("typed", true)), ["typed"]);
  assertEquals(folds(), [true, false, true]);
  assertEquals(await named((copy) => copy.setCollapsed("folded", false)), ["folded"]);
  assertEquals(folds(), [true, false, false]);
  // Only what the change folds is named, not every card that is folded, and none that is gone.
  assertEquals(await named((copy) => copy.moveBlock("other", 40, 50)), ["other"]);
  const both = await named((copy) => {
    copy.setCollapsed("other", true);
    copy.removeBlock("other");
  });
  assertEquals(both, ["other"]);
  assertEquals(board.hasBlock("other"), false);
});

Deno.test("lacked changes: writers go on writing while it comes in, and each is told the truth", async () => {
  const { board, vault, actor, people, agent, after } = await setup();
  const update = madeBefore(board, (copy) => copy.addBlock(note("last", "told done")));
  const answers = [];
  for (let at = 0; at < 30; at++) {
    if (at === 11) actor.takeIn(update);
    answers.push(people[0].client.run(BOARD, [insert("typed", 3 + at, `${at % 10}`)], null, "s1"));
    const block = note(`agent${at}`);
    answers.push(agent.client.run(BOARD, [{ command: "board.block.add", input: { block } }]));
  }
  for (const answer of await after(Promise.all(answers))) assertEquals(answer.type, "done");
  const typed = "abc012345678901234567890123456789";
  assertEquals(board.block("typed")?.text, typed);
  assertEquals(board.blockIds().length, 2 + 1 + 30);
  for (const { client } of [...people, agent]) {
    const replica = client.replica(BOARD);
    assertEquals(
      replica?.document.exportCanonicalSnapshot(),
      board.document.exportCanonicalSnapshot(),
    );
  }
  assertEquals(vault.exportCanonicalSnapshot(), board.document.exportCanonicalSnapshot());
});

Deno.test("lacked changes: text of the note a person is typing in waits until they are done", async () => {
  const { board, actor, people, after, second } = await setup();
  const [ana, ben] = people;
  // The last keystrokes before the crash were in the very note, and a note was moved.
  const text = madeBefore(board, (copy) => copy.insertText("typed", 0, "NOTE "));
  const elsewhere = madeBefore(board, (copy) => copy.addBlock(note("last", "told done")));
  assertEquals((await after(ana.client.edit(BOARD, "typed", "begin"))).type, "done");
  const taken: string[] = [];
  actor.takeIn(text, () => taken.push("text"));
  actor.takeIn(elsewhere, () => taken.push("elsewhere"));
  // Every keystroke says where it goes in the text her editor shows.
  for (const [at, letter] of ["d", "e", "f"].entries()) {
    const typed = await after(ana.client.run(BOARD, [insert("typed", 3 + at, letter)], null, "s1"));
    assertEquals(typed.type, "done");
    await second();
    assertEquals(board.block("typed")?.text, "abcdef".slice(0, 4 + at));
    assertEquals((await after(ana.client.edit(BOARD, "typed", "begin"))).type, "done");
  }
  assertEquals([taken, board.hasBlock("last")], [[], false], "all of it waits, in its order");
  assertEquals((await after(ana.client.edit(BOARD, "typed", "end"))).type, "done");
  await second();
  assertEquals(taken, ["text", "elsewhere"]);
  assertEquals(board.block("typed")?.text, "NOTE abcdef");
  assertEquals(board.block("last")?.text, "told done");
  assertEquals(ben.client.replica(BOARD)?.block("typed")?.text, "NOTE abcdef");
});

Deno.test("lacked changes: a person typing elsewhere, or an agent at work, holds nothing back", async () => {
  const { board, actor, people, agent, after } = await setup();
  assertEquals((await after(people[0].client.edit(BOARD, "other", "begin"))).type, "done");
  assertEquals((await after(agent.client.edit(BOARD, "typed", "begin"))).type, "done");
  actor.takeIn(madeBefore(board, (copy) => copy.insertText("typed", 0, "NOTE ")));
  assertEquals(board.block("typed")?.text, "NOTE abc");
});

Deno.test("lacked changes: what was done before it can be undone, but for typing in a note it changed", async () => {
  const { board, actor, people, after, second } = await setup();
  const [ana] = people;
  const run = async (commands: Parameters<CollaborationClient["run"]>[1]) =>
    assertEquals((await after(ana.client.run(BOARD, commands))).type, "done");
  await run([insert("typed", 3, " typed")]);
  await run([insert("other", 3, " more")]);
  await run([{ command: "board.block.move", input: { id: "other", x: 500, y: 500 } }]);
  // Her touch of the note counts as an edit for a few seconds, which passes.
  for (let at = 0; at < 6; at++) await second();
  actor.takeIn(madeBefore(savedOf(board), (copy) => copy.insertText("typed", 0, "NOTE ")));
  await after(settle());
  assertEquals(board.block("typed")?.text, "NOTE abc typed");
  assertEquals((await after(ana.client.history(BOARD, "undo"))).type, "done");
  assertEquals(board.block("other")?.x, 400);
  assertEquals((await after(ana.client.history(BOARD, "undo"))).type, "done");
  assertEquals(board.block("other")?.text, "one");
  assertEquals(
    refusedWith(await after(ana.client.history(BOARD, "undo"))),
    "can't undo: edits from before Notorious last stopped came back into it since",
  );
  assertEquals(board.block("typed")?.text, "NOTE abc typed", "nothing is put in the wrong place");
  // Typing from after it is undone as ever.
  await run([insert("typed", 14, "!")]);
  assertEquals((await after(ana.client.history(BOARD, "undo"))).type, "done");
  assertEquals(board.block("typed")?.text, "NOTE abc typed");
});

/**
 * A copy of `board`, so a change can be made beside it.
 */
function savedOf(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  return Board.open(document);
}

Deno.test("lacked changes: a block it changed or took away is told without a name, and never half undone", async () => {
  const { board, actor, people, agent, after, second } = await setup();
  const [ana] = people;
  const planned = actor.seq;
  const label = { command: "board.block.rename", input: { id: "other", title: "Mine" } };
  assertEquals((await after(ana.client.run(BOARD, [label]))).type, "done");
  // Her change holds the block for a few seconds, as it does against anyone else's.
  for (let at = 0; at < 6; at++) await second();
  actor.takeIn(madeBefore(board, (copy) => copy.removeBlock("other")));
  await after(settle());
  const undone = await after(ana.client.history(BOARD, "undo"));
  assertEquals(refusedWith(undone), "can't undo: someone else removed that block");
  // A run an agent planned before it, over a block it changed, is made again.
  actor.takeIn(madeBefore(board, (copy) => copy.insertText("typed", 0, "NOTE ")));
  const stale = await after(
    agent.client.run(BOARD, [insert("typed", 3, "x")], null, null, planned),
  );
  assert(stale.type === "refused" && stale.code === "stale", JSON.stringify(stale));
  assertEquals(board.block("typed")?.text, "NOTE abc");
});

Deno.test("lacked changes: more than can be told by its places names every block there was and is", () => {
  const board = savedBoard();
  const update = madeBefore(board, (copy) => {
    copy.removeBlock("other");
    for (let at = 0; at < 5_100; at++) copy.addBlock(note(`n${at}`, "x"));
  });
  const touched = takeInUpdate(board, update);
  assertEquals(new Set(touched?.blocks), new Set(["other", ...board.blockIds()]));
  assertEquals(touched?.connectors, ["line"]);
  assertEquals(touched?.counts, {
    blocks: { added: 5_100, changed: 1, removed: 1 },
    connectors: { added: 0, changed: 0, removed: 1 },
  });
});

Deno.test("lacked changes: adversarial: bytes that are no update change nothing, and names are only names", async () => {
  const { board, actor, after } = await setup();
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  const before = board.document.exportCanonicalSnapshot();
  try {
    const damaged = madeBefore(board, (copy) => copy.addBlock(note("last")));
    damaged[damaged.length - 1] = (damaged.at(-1) ?? 0) ^ 0xff;
    const hostile = [new Uint8Array(0), new Uint8Array([1, 2, 3]), damaged];
    for (const bytes of hostile) actor.takeIn(bytes);
    assertEquals([lines.length, actor.seq], [hostile.length, 0], "each is logged");
  } finally {
    restore();
  }
  assertEquals(board.document.exportCanonicalSnapshot(), before);
  const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
  actor.takeIn(madeBefore(board, (copy) => {
    for (const word of words) copy.addBlock(note(word, word));
  }));
  await after(settle());
  for (const word of words) assertEquals(board.block(word)?.text, word);
  // A board that closed takes nothing more in.
  const late = madeBefore(board, (copy) => copy.addBlock(note("late")));
  actor.close();
  actor.takeIn(late);
  assertEquals(board.hasBlock("late"), false);
});
