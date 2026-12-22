/**
 * Undo and redo of a command that wrote a dataset and the board, as one step (ADR-0404 §5, #1673):
 * a real board actor and content documents. The board's undo names the command's group, and the
 * core steps the content half with it; typing done since in the same dataset stays, and so does a
 * cell the same person typed into it on another board. A group the core no longer remembers, and
 * a half whose token is gone, are refused by name while the rest still step.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { Board, contentPlainValue, createContentDocument, joinContentType } from "@notorious/model";
import { FIXTURE_CARDS } from "#content-document";
import {
  CollaborationClient,
  CollaborationServer,
  ContentDocuments,
  inProcessPair,
} from "@notorious/collaboration-server";
import { IOError } from "@notorious/validation/errors";
import { commitGroup, type GroupContent } from "../src/groupCommit.ts";
import { GroupHistory, type GroupSteps, MAX_REMEMBERED_GROUPS } from "../src/groupHistory.ts";

joinContentType("timers", FIXTURE_CARDS);

const DATASET = "01JD0000000000000000000001";
const BOARD = "01JD00000000000000000000A1";
const BOARD_B = "01JD00000000000000000000B1";
const PERSON = { id: "person", agent: false };

/**
 * The content documents as the pool answers them.
 */
function poolOf(documents: ContentDocuments): GroupContent & GroupSteps {
  return {
    edit: (token, document, planner, edits, link) =>
      documents.edit(token, document, planner, edits, link ?? null),
    undoGroup: (token, document, group) => documents.undoGroup(token, document, group),
    redoGroup: (token, document, group) => documents.redoGroup(token, document, group),
    save: () => Promise.resolve(true),
  };
}

/**
 * A board with a person connected, one hosted dataset, and a group commit that adds sticky `s`
 * and sets cell `k` as one command.
 */
async function setup() {
  // The board and the person, on the real clock.
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  await client.hello({ kind: "person", name: "Sam" });
  await client.subscribe(BOARD);
  // The dataset, its pool calls, and the person's token for it on this board.
  const documents = new ContentDocuments();
  const state = createContentDocument(FIXTURE_CARDS, 1).exportSince(null);
  documents.open({ document: DATASET, type: FIXTURE_CARDS.type, state, installed: 1, floor: 0 });
  const pool = poolOf(documents);
  const token = documents.grant(DATASET, BOARD, PERSON);
  const history = new GroupHistory();
  const block = { id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Costs" };
  const half = { token, document: DATASET, planner: "timers", edits: cell("k", "grouped") };
  const answer = await commitGroup(pool, [half], async (link) => {
    const reply = await client.run(
      BOARD,
      [{ command: "board.block.add", input: { block } }],
      null,
      null,
      null,
      [],
      link,
    );
    return reply.type === "done"
      ? { ok: true, seq: reply.seq }
      : { ok: false, code: "refused", message: "refused" };
  });
  assert(answer.ok);
  history.remember(answer.group, [half]);
  const cells = () => {
    const document = documents.actorOf(DATASET)?.document;
    assert(document !== undefined);
    return contentPlainValue(document, FIXTURE_CARDS)["cells"];
  };
  return { server, actor, client, documents, pool, token, history, cells };
}

/**
 * Sets cell `key` to `value`.
 */
function cell(key: string, value: string): unknown[] {
  return [{ operation: "set", root: "cells", key, value }];
}

Deno.test("group history: undo and redo take back and make again both halves as one step", async () => {
  const { actor, client, documents, pool, token, history, cells, server } = await setup();
  // Typing after the command, here and on another board, is not the command's.
  await documents.edit(token, DATASET, "timers", cell("later", "typed"));
  const onB = documents.grant(DATASET, BOARD_B, PERSON);
  await documents.edit(onB, DATASET, "timers", cell("b", "board B"));
  const undone = await client.history(BOARD, "undo");
  assert(undone.type === "done" && undone.group !== undefined);
  assertEquals(await history.stepped(pool, "undo", undone.group), { ok: true, documents: 1 });
  assertEquals(actor.board.hasBlock("s"), false);
  assertEquals(cells(), { later: "typed", b: "board B" });
  const redone = await client.history(BOARD, "redo");
  assert(redone.type === "done" && redone.group === undone.group);
  assertEquals(await history.stepped(pool, "redo", redone.group), { ok: true, documents: 1 });
  assertEquals(actor.board.hasBlock("s"), true);
  assertEquals(cells(), { k: "grouped", later: "typed", b: "board B" });
  server.close();
});

Deno.test("group history: a forgotten group or a revoked token is refused by name", async () => {
  const { client, documents, pool, history, server } = await setup();
  const undone = await client.history(BOARD, "undo");
  assert(undone.type === "done" && undone.group !== undefined);
  assertEquals((await new GroupHistory().stepped(pool, "undo", undone.group)).ok, false);
  documents.revoke(BOARD);
  const refused = await history.stepped(pool, "undo", undone.group);
  assertEquals(refused.ok ? null : refused.code, "content.token-refused");
  // A worker that fails mid-step is logged and answered by its error's code.
  const failing: GroupSteps = {
    undoGroup: () => Promise.reject(new IOError({ message: "content worker failed" })),
    redoGroup: () => Promise.reject(new IOError({ message: "content worker failed" })),
  };
  assertEquals((await history.stepped(failing, "undo", undone.group)).ok, false);
  server.close();
});

Deno.test("group history: it remembers a bounded number of groups, the oldest forgotten", () => {
  const history = new GroupHistory();
  for (let index = 0; index <= MAX_REMEMBERED_GROUPS; index += 1) {
    history.remember(index.toString(16).padStart(32, "0"), []);
  }
  assertEquals(history.size, MAX_REMEMBERED_GROUPS);
});
