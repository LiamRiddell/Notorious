/**
 * A block made with its first content, through a real board actor and real content documents
 * (#1673, ADR-0404 §5): `vault.content.add` writes the dataset's first edits and the table that
 * points at it as one group, the person's one undo takes back both and redo makes both again.
 * A group the core no longer remembers is logged and answered, the board's step standing; edits
 * the content refuses, hostile ones among them, leave the board as it was and nothing to undo.
 */
import "#sticky-kind";
import "./tableStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FIXTURE_ROWS } from "#content-fixtures";
import { Board, contentPlainValue, createContentDocument, joinContentType } from "@notorious/model";
import {
  CollaborationClient,
  CollaborationServer,
  ContentDocuments,
  inProcessPair,
} from "@notorious/collaboration-server";
import { addContentCommand, ContentGroups, type GroupPool } from "../src/contentGroups.ts";
import { writeResult } from "../src/writeResults.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

const DATASET = { ...FIXTURE_ROWS, type: "dataset" };
joinContentType("tables", DATASET);

const BOARD = "01JD00000000000000000000A1";
const ASSET = "01JD0000000000000000000001";
const TABLE = { id: "t1", kind: "table" as const, x: 0, y: 0, w: 400, h: 200, title: "Costs" };
const FIRST = [
  { operation: "set", root: "columns", key: "c1", value: "Name" },
  { operation: "set", root: "cells", key: "r1.c1", value: "Rent" },
];

/**
 * The pool's calls over the content documents, as the content worker answers them.
 */
function poolOf(documents: ContentDocuments): GroupPool {
  return {
    edit: (token, document, planner, edits, link) =>
      documents.edit(token, document, planner, edits, link ?? null),
    undoGroup: (token, document, group) => documents.undoGroup(token, document, group),
    redoGroup: (token, document, group) => documents.redoGroup(token, document, group),
    save: () => Promise.resolve(true),
    grant: (document, board, writer) => Promise.resolve(documents.grant(document, board, writer)),
  };
}

/**
 * A board with the person connected, the content documents, and the person's content groups.
 */
async function setup() {
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  await client.hello({ kind: "person", name: "Sam" });
  await client.subscribe(BOARD);
  const documents = new ContentDocuments();
  const groups = new ContentGroups({
    pool: () => Promise.resolve(poolOf(documents)),
    open: (_board, pointer) => {
      const state = createContentDocument(DATASET, 1).exportSince(null);
      documents.open({
        document: pointer.document,
        type: pointer.type,
        state,
        installed: 1,
        floor: 0,
      });
      return Promise.resolve();
    },
  });
  // Each document the vault makes takes the next id; the first is ASSET.
  let made = 0;
  const parts = {
    thread: {
      createContent: () => Promise.resolve(ASSET.slice(0, -2) + String(++made).padStart(2, "0")),
    },
    enabled: () => true,
    run: async (
      ...[board, commands, note, group, _imported, grants, link]: Parameters<
        Parameters<typeof addContentCommand>[1]["run"]
      >
    ) => writeResult(await client.run(board, commands, note, group, null, grants, link)),
  };
  const add = (edits: readonly unknown[]) =>
    addContentCommand(groups, parts, {
      board: BOARD,
      block: TABLE,
      type: DATASET.type,
      edits: [...edits],
    });
  const cells = () => {
    const document = documents.actorOf(ASSET)?.document;
    return document === undefined ? undefined : contentPlainValue(document, DATASET)["cells"];
  };
  return { server, actor, client, groups, add, cells, parts };
}

Deno.test("content groups: a table and its dataset's first content are one change and one undo", async () => {
  const { server, actor, client, groups, add, cells } = await setup();
  const added = await add(FIRST);
  assert(added.ok, JSON.stringify(added));
  assertEquals(added.history?.undo, 1, "one step for both documents");
  assertEquals(actor.board.block("t1")?.content?.asset, ASSET);
  assertEquals(cells(), { "r1.c1": "Rent" });
  // The person's undo of the run names its group, and the content goes back with the board.
  const undone = await client.history(BOARD, "undo");
  assert(undone.type === "done" && typeof undone.group === "string");
  assertEquals(await groups.stepped("undo", undone.group), { ok: true, documents: 1 });
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals(cells(), {});
  const redone = await client.history(BOARD, "redo");
  assert(redone.type === "done" && redone.group === undone.group);
  assertEquals(await groups.stepped("redo", redone.group), { ok: true, documents: 1 });
  assertEquals(actor.board.hasBlock("t1"), true);
  assertEquals(cells(), { "r1.c1": "Rent" });
  server.close();
});

Deno.test("content groups: a group the core does not remember is answered, the board's step standing", async () => {
  const { server, groups } = await setup();
  for (const group of ["0".repeat(32), ...PROTOTYPE_WORDS]) {
    const answer = await groups.stepped("undo", group);
    assert(!answer.ok && answer.code === "missing", group);
  }
  assertEquals(groups.size, 0);
  server.close();
});

Deno.test("content groups: refused first content leaves the board as it was and nothing to undo", async () => {
  const { server, actor, client, groups, add } = await setup();
  const hostile: readonly unknown[][] = [
    [{ operation: "set", root: "__proto__", key: "c1", value: "x" }],
    [{ operation: "set", root: "columns", key: "c1", value: "x".repeat(1_000) }],
    [{ operation: "drop", root: "columns" }],
    [{
      operation: "set",
      root: "columns",
      key: "c1",
      value: "<script>alert(1)</script>",
      extra: 1,
    }],
  ];
  for (const edits of hostile) {
    const answer = await add(edits);
    assert(!answer.ok && answer.code === "invalid", JSON.stringify(edits));
  }
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals(groups.size, 0);
  const nothing = await client.history(BOARD, "undo");
  assertEquals(nothing.type, "refused");
  server.close();
});

Deno.test("content groups: an agent's first content is kept by group, and the undo by author steps it back with the board", async () => {
  const { server, actor, client, groups, cells, parts } = await setup();
  const who = { name: "Planner", thread: "t-plan-1", agent: "key-1", ticket: null };
  const added = await addContentCommand(groups, parts, {
    board: BOARD,
    block: TABLE,
    type: DATASET.type,
    edits: [...FIRST],
  }, who);
  assert(added.ok, JSON.stringify(added));
  assertEquals(cells(), { "r1.c1": "Rent" });
  assertEquals(groups.size, 1, "the agent's group is remembered, apart from the person's");
  // The board half goes (here by the person's undo, which names the group the plan names).
  const undone = await client.history(BOARD, "undo");
  assert(undone.type === "done" && typeof undone.group === "string");
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals(cells(), { "r1.c1": "Rent" }, "the content stays until its half is stepped");
  assertEquals(await groups.steppedByAuthor([undone.group]), 0);
  assertEquals(cells(), {}, "no first content is left in the document");
  // The known limit (ADR-0505 addendum): the person's undo of the undo by author brings the block
  // back, and the content half is not redone with it, so the block returns with no first content.
  const back = await client.history(BOARD, "redo");
  assert(back.type === "done");
  assertEquals(actor.board.hasBlock("t1"), true);
  assertEquals(cells(), {}, "the redo of the board change does not redo the content (limit)");
  server.close();
});

Deno.test("content groups: the undo by author answers groups it does not remember, hostile names included, without throwing", async () => {
  const { server, groups, add, cells } = await setup();
  await add(FIRST);
  assertEquals(groups.size, 1);
  const unknown = ["0".repeat(32), ...PROTOTYPE_WORDS, "x".repeat(10_000), ""];
  assertEquals(await groups.steppedByAuthor(unknown), unknown.length);
  assertEquals(cells(), { "r1.c1": "Rent" }, "a group nobody remembers steps nothing");
  assertEquals(await groups.steppedByAuthor([]), 0);
  server.close();
});

Deno.test("content groups: an agent's groups are counted with the person's and kept apart from them", async () => {
  const { server, groups, add, parts } = await setup();
  await add(FIRST);
  const who = { name: "Planner", thread: null, agent: null, ticket: null };
  for (let count = 0; count < 3; count++) {
    await addContentCommand(groups, parts, {
      board: BOARD,
      block: { ...TABLE, id: `agent${count}` },
      type: DATASET.type,
      edits: [...FIRST],
    }, who);
  }
  assertEquals(groups.size, 4);
  server.close();
});

Deno.test("content groups: a pool that cannot start does not fail an undo by author whose board change landed", async () => {
  const groups = new ContentGroups({
    pool: () =>
      Promise.reject(
        new InvalidOperationError({ code: "content.group-step", message: "the vault closed" }),
      ),
    open: () => Promise.resolve(),
  });
  assertEquals(await groups.steppedByAuthor(["0".repeat(32), "1".repeat(32)]), 2);
  assertEquals(await groups.steppedByAuthor([]), 0);
});
