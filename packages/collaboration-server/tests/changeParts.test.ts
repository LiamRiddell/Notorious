/**
 * @module
 * A large update goes to a board's members in parts (#1532, ADR-0495): each piece at most
 * `CHANGE_PART_BYTES`, every part a `changes` message with no commits and the sequence number sent
 * before, the last with the commits and the new one, so the replicas agree once all of it is
 * in, a reader that knows nothing of parts finds nothing to tell in one, and an operation too
 * large to cut goes whole. Hostile: a flush with no commits, a size limit of nothing, ids named
 * like inherited properties.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import type { CommandCall, Commit } from "@notorious/protocol";
import { CHANGE_PART_BYTES, changeMessages, updatesSince } from "../src/changeParts.ts";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A call that adds a note `id` at `x`.
 */
function note(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 100, h: 60, text: "words ".repeat(20) } },
  };
}

/**
 * A board of `count` notes added after the version `since`.
 */
function bulk(count: number) {
  const first = Board.create();
  first.document.commit();
  const base = first.document.exportSnapshot();
  const document = CrdtDocument.create();
  document.import(base);
  const board = Board.open(document);
  const since = board.document.version();
  for (let at = 0; at < count; at++) {
    board.addBlock({ id: `b${at}`, kind: "note", x: at * 120, y: 0, w: 100, h: 60, text: "words" });
  }
  board.commit("bulk");
  return { board, since, base };
}

/**
 * A board holding the base the pieces build on.
 */
function fromBase(base: Uint8Array): Board {
  const document = CrdtDocument.create();
  document.import(base);
  return Board.open(document);
}

/**
 * A commit of the batch, at `seq`.
 */
function commit(seq: number): Commit {
  return { session: "s", id: seq, seq, blocks: ["b0"], note: null };
}

Deno.test("change parts: a small update is one piece, as it always was", () => {
  const { board, since } = bulk(3);
  const pieces = updatesSince(board.document, since);
  assertEquals(pieces.length, 1);
  assertEquals(pieces[0], board.document.exportSince(since));
});

Deno.test("change parts: a large update is cut into pieces that import to the same board, in order or not", () => {
  const { board, since, base } = bulk(1_200);
  const pieces = updatesSince(board.document, since, 16 * 1024);
  assert(pieces.length > 3, `${pieces.length} pieces`);
  assert(pieces.every((piece) => piece.byteLength <= 16 * 1024));
  const inOrder = fromBase(base);
  for (const piece of pieces) inOrder.document.import(piece);
  const reversed = fromBase(base);
  for (const piece of [...pieces].reverse()) reversed.document.import(piece);
  assertEquals(inOrder.blocks().size, 1_200);
  assertEquals(reversed.blocks().size, 1_200);
  assertEquals(inOrder.document.version(), board.document.version());
  assertEquals(reversed.document.version(), board.document.version());
});

Deno.test("change parts: the parts carry no commits and the sequence number before, the last carries both", () => {
  const { board, since } = bulk(1_200);
  const messages = changeMessages(BOARD, board.document, since, 9, [commit(8), commit(9)]);
  const parts = messages.slice(0, -1);
  const last = messages.at(-1);
  assert(parts.length >= 1);
  for (const part of parts) {
    assert(part.type === "changes");
    assertEquals([part.seq, part.commits.length], [7, 0], "the number before the first commit");
    assert(part.update.byteLength <= CHANGE_PART_BYTES);
  }
  assert(last?.type === "changes");
  assertEquals([last.seq, last.commits.length], [9, 2]);
});

Deno.test("change parts: a small update is one message with the commits, and a flush with none still answers", () => {
  const { board, since } = bulk(2);
  const one = changeMessages(BOARD, board.document, since, 4, [commit(4)]);
  assertEquals(one.length, 1);
  assert(one[0]?.type === "changes" && one[0].commits.length === 1);
  const none = changeMessages(BOARD, board.document, since, 4, []);
  const last = none.at(-1);
  assert(last?.type === "changes" && last.seq === 4);
});

Deno.test("change parts: nothing since the version, or a limit of nothing, still gives an update", () => {
  const board = Board.create();
  board.document.commit();
  assertEquals(updatesSince(board.document, board.document.version(), 1).length, 1);
  const { board: filled, since } = bulk(5);
  assert(updatesSince(filled.document, since, 0).length >= 1);
});

Deno.test("change parts: a member hears a bulk change in parts, holds the board whole after the last, and its seq moves once", async () => {
  const server = new CollaborationServer();
  server.openBoard(BOARD, Board.create());
  const connect = async (kind: "person" | "agent", name: string) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    await client.hello({ kind, name });
    return client;
  };
  try {
    const agent = await connect("agent", "Scout");
    await agent.subscribe(BOARD);
    const person = await connect("person", "Sam");
    const replica = await person.subscribe(BOARD);
    const heard: { seq: number; commits: number }[] = [];
    person.listen((message) => {
      if (message.type === "changes") {
        heard.push({ seq: message.seq, commits: message.commits.length });
      }
    });
    // Ids named like inherited properties are blocks like any other.
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z_]\w*$/.test(word));
    const ids = [...Array.from({ length: 1_500 }, (_value, at) => `n${at}`), ...words];
    const written = await agent.run(BOARD, ids.map((id, at) => note(id, at * 120)));
    assert(written.type === "done");
    // The server tells its members once a batch has passed.
    for (let tries = 0; tries < 300 && !heard.some((each) => each.commits > 0); tries++) {
      await new Promise((done) => setTimeout(done, 10));
    }
    assert(heard.length > 1, `${heard.length} changes messages for a bulk change`);
    const withCommits = heard.filter((each) => each.commits > 0);
    assertEquals(withCommits.length, 1, "the commits come once, with the last part");
    assertEquals(heard.at(-1)?.commits, withCommits[0]?.commits);
    const final = heard.at(-1)?.seq ?? 0;
    assert(heard.slice(0, -1).every((each) => each.seq < final), "a part says the number before");
    assertEquals(replica.blocks().size, ids.length);
    assertEquals(person.seq(BOARD), written.seq);
  } finally {
    server.close();
  }
});
