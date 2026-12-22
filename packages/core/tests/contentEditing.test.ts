/**
 * Editing a block's content (#1666, ADR-0436 §3): a token is granted only to a writer who holds the
 * block's editing lease, so the board actor refuses first, by name, a block that is not there, one
 * locked in place and one another writer is editing; a token granted for a block is revoked as its
 * editing ends, and the block is let go for the next writer; a token refused after the lease was
 * taken ends the lease again.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { Board, ContentEditError, createContentDocument, joinContentType } from "@notorious/model";
import { FIXTURE_CARDS } from "#content-fixtures";
import {
  CollaborationClient,
  CollaborationServer,
  ContentTokenRefused,
  inProcessPair,
} from "@notorious/collaboration-server";
import { newId } from "@notorious/vault";
import { CONTENT_THREAD, ContentPool } from "../src/contentPool.ts";
import {
  beginContentEditing,
  type ContentEditing,
  type EditingAnswer,
  endContentEditing,
} from "../src/contentEditing.ts";
import { startThread } from "../src/threads.ts";

joinContentType("timers", FIXTURE_CARDS);

const FIXTURE_WORKER = new URL("./fixtures/contentFixtureWorker.ts", import.meta.url);
const BOARD = "01JB8Q00000000000000000EDC";
const STATE = createContentDocument(FIXTURE_CARDS, 1).exportSince(null);
const ANA = { id: "ana", agent: false };
const SCOUT = { id: "scout", agent: true };

/**
 * A board with a note `n1` and a note `n2` locked in place, two writers connected to it, and a
 * content pool hosting one document the board shows.
 */
async function withEditing(
  run: (kit: {
    pool: ContentPool;
    document: string;
    ana: CollaborationClient;
    scout: CollaborationClient;
    points: Map<string, string>;
    begin: (lease: CollaborationClient, editing: ContentEditing) => Promise<EditingAnswer>;
  }) => Promise<void>,
): Promise<void> {
  // The board: a note to edit, and a note locked in place.
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 200, h: 100, text: "content" });
  board.addBlock({ id: "n2", kind: "note", x: 300, y: 0, w: 200, h: 100, text: "kept" });
  board.setLocked("n2", true, { kind: "person", name: "Ana" });
  board.commit("notes");
  // Its server, and a person and an agent connected to it.
  const server = new CollaborationServer();
  server.openBoard(BOARD, board);
  const connect = async (kind: "person" | "agent", name: string) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    await client.hello({ kind, name });
    await client.subscribe(BOARD);
    return client;
  };
  const ana = await connect("person", "Ana");
  const scout = await connect("agent", "Scout");
  // One content worker, hosting the document the board shows.
  const pool = await ContentPool.start(
    1,
    () =>
      startThread({ ...CONTENT_THREAD, module: FIXTURE_WORKER }, { vault: ".", searchIndex: "." }),
  );
  const document = newId();
  await pool.open(BOARD, {
    document,
    type: FIXTURE_CARDS.type,
    state: STATE,
    installed: 1,
    floor: 0,
  });
  // Each block's pointer as the board holds it: every block here shows the one document.
  const points = new Map<string, string>([["n1", document], ["n2", document], ["n9", document]]);
  const pointed = (_board: string, block: string) => Promise.resolve(points.get(block) ?? null);
  const begin = (lease: CollaborationClient, editing: ContentEditing) =>
    beginContentEditing(pool, lease, editing, pointed);
  try {
    await run({ pool, document, ana, scout, points, begin });
  } finally {
    pool.close();
    server.close();
  }
}

/**
 * Sets cell `key` to `value`.
 */
function cell(key: string, value: string): unknown[] {
  return [{ operation: "set", root: "cells", key, value }];
}

Deno.test("content editing: the lease comes first, and another writer is refused by the board", async () => {
  await withEditing(async ({ begin, pool, document, ana, scout }) => {
    const begun = await begin(ana, {
      document,
      board: BOARD,
      block: "n1",
      writer: ANA,
    });
    assert(begun.ok);
    assert((await pool.edit(begun.token, document, "timers", cell("a", "Ana's"))).ok);
    // The agent is refused at the board, by name, and gets no token.
    const refused = await begin(scout, {
      document,
      board: BOARD,
      block: "n1",
      writer: SCOUT,
    });
    assertEquals(refused.ok ? "granted" : refused.code, "locked");
    assert(!refused.ok && refused.message.includes("Ana"));
  });
});

Deno.test("content editing: a missing block or one locked in place grants nothing", async () => {
  await withEditing(async ({ begin, document, ana }) => {
    for (const [block, code] of [["n2", "locked_block"], ["n9", "missing"]] as const) {
      const answer = await begin(ana, {
        document,
        board: BOARD,
        block,
        writer: ANA,
      });
      assertEquals(answer.ok ? "granted" : answer.code, code, block);
    }
  });
});

Deno.test("content editing: ending revokes the block's token and lets the next writer in", async () => {
  await withEditing(async ({ begin, pool, document, ana, scout }) => {
    const editing = { document, board: BOARD, block: "n1" };
    const first = await begin(ana, { ...editing, writer: ANA });
    assert(first.ok);
    await endContentEditing(pool, ana, editing);
    const late = await pool.edit(first.token, document, "timers", cell("late", "after the end"));
    assert(!late.ok && late.error instanceof ContentTokenRefused);
    const next = await begin(scout, { ...editing, writer: SCOUT });
    assert(next.ok, "the block is free once Ana's editing ends");
    assert((await pool.edit(next.token, document, "timers", cell("s", "Scout's"))).ok);
  });
});

Deno.test("content editing: a token refused after the lease ends the lease again", async () => {
  await withEditing(async ({ begin, points, document, ana, scout }) => {
    // A document this board does not show: the lease is taken, the token refused, the lease ended.
    const elsewhere = { document: newId(), board: BOARD, block: "n1", writer: ANA };
    points.set("n1", elsewhere.document);
    await assertRejects(() => begin(ana, elsewhere), ContentTokenRefused);
    // So the block is free for the next writer, never left held by the refusal.
    points.set("n1", document);
    const next = await begin(scout, {
      document,
      board: BOARD,
      block: "n1",
      writer: SCOUT,
    });
    assert(next.ok);
  });
});

Deno.test("content editing: a block whose pointer names another document grants nothing", async () => {
  await withEditing(async ({ begin, points, document, ana, scout }) => {
    // The page names a document the block does not show: refused before the lease is asked.
    points.set("n1", newId());
    const answer = await begin(ana, { document, board: BOARD, block: "n1", writer: ANA });
    assertEquals(answer.ok ? "granted" : answer.code, "not_allowed");
    // A block with no pointer at all grants nothing either.
    points.delete("n1");
    const none = await begin(ana, { document, board: BOARD, block: "n1", writer: ANA });
    assertEquals(none.ok ? "granted" : none.code, "not_allowed");
    // No lease was taken: once the pointer names it, the next writer takes the block.
    points.set("n1", document);
    assert((await begin(scout, { document, board: BOARD, block: "n1", writer: SCOUT })).ok);
  });
});

Deno.test("content editing: a device below the vault's floor is refused every edit as update_required", async () => {
  await withEditing(async ({ begin, pool, points, ana }) => {
    // This device runs the timers plugin at data version 1; the vault's ledger sets a floor of 2.
    const outdated = newId();
    await pool.open(BOARD, {
      document: outdated,
      type: FIXTURE_CARDS.type,
      state: STATE,
      installed: 1,
      floor: 2,
    });
    points.set("n1", outdated);
    const begun = await begin(ana, { document: outdated, board: BOARD, block: "n1", writer: ANA });
    assert(begun.ok, "the lease and token are the board's to give; the document refuses the edit");
    const edited = await pool.edit(begun.token, outdated, "timers", cell("a", "Ana's"));
    assert(!edited.ok && edited.error instanceof ContentEditError);
    assertEquals(edited.error.reason, "update_required");
  });
});

Deno.test("content editing: a floor raised while a document is open refuses the next edit", async () => {
  await withEditing(async ({ begin, pool, document, ana }) => {
    const begun = await begin(ana, { document, board: BOARD, block: "n1", writer: ANA });
    assert(begun.ok);
    assert((await pool.edit(begun.token, document, "timers", cell("a", "before"))).ok);
    await pool.setFloor(document, 2);
    const edited = await pool.edit(begun.token, document, "timers", cell("a", "after"));
    assert(!edited.ok && edited.error instanceof ContentEditError);
    assertEquals(edited.error.reason, "update_required");
  });
});
