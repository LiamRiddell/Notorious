/**
 * Search finds the text of a board written before `boxes` (#2111) once it has been reopened
 * (ADR-0454, parity_21): opening fills `boxes` from each block's own map, and the index reads the
 * board's blocks, every one with its text, as it reads any board.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { BOARD_SCHEMA, documentFromRoots, migrateBoard } from "@notorious/model";
import type { ErrorReply, SearchReply } from "@notorious/protocol";
import { SearchHost } from "../module.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";

Deno.test("search: a board from before boxes, reopened, has every block's text found", async () => {
  // Two stickies as a build before #2111 kept them, each box on its own map.
  const document = documentFromRoots({
    meta: { kind: "board", schema: 1 },
    blocks: {
      s1: { kind: "sticky", x: 0, y: 0, w: 220, h: 220, z: "a0", text: { $text: "zyzzyva plan" } },
      s2: { kind: "sticky", x: 300, y: 0, w: 220, h: 220, z: "a1", text: { $text: "ryokan" } },
    },
  });
  // Reopening runs the board's steps, as every open does.
  assertEquals(
    migrateBoard(document),
    Array.from({ length: BOARD_SCHEMA - 1 }, (_, at) => at + 1),
  );
  const replies: (SearchReply | ErrorReply)[] = [];
  const host = new SearchHost((reply) => replies.push(reply));
  let id = 0;
  const send = async (request: Record<string, unknown>) => {
    const next = ++id;
    host.receive({ ...request, id: next }, next);
    await host.settled();
    return present(replies.find((reply) => reply.id === next), "reply");
  };
  await send({
    type: "search.board",
    board: BOARD,
    vault: VAULT,
    state: document.exportSnapshot(),
    only: null,
  });
  for (const [query, found] of [["zyzzyva", ["s1"]], ["ryokan", ["s2"]]] as const) {
    const answer = await send({
      type: "search.query",
      query,
      limit: 50,
      boards: null,
      kinds: null,
    });
    const hits = answer.type === "search.answer" ? answer.hits.map((hit) => hit.id) : [];
    assertEquals(hits, [...found], query);
  }
});

Deno.test("search: a board read before its migration was saved is found again, the same, after it is", async () => {
  const document = documentFromRoots({
    meta: { kind: "board", schema: 1 },
    blocks: {
      s1: { kind: "sticky", x: 0, y: 0, w: 220, h: 220, z: "a0", text: { $text: "zyzzyva plan" } },
      s2: { kind: "sticky", x: 300, y: 0, w: 220, h: 220, z: "a1", text: { $text: "ryokan" } },
    },
  });
  const replies: (SearchReply | ErrorReply)[] = [];
  const host = new SearchHost((reply) => replies.push(reply));
  let id = 0;
  const send = async (request: Record<string, unknown>) => {
    const next = ++id;
    host.receive({ ...request, id: next }, next);
    await host.settled();
    return present(replies.find((reply) => reply.id === next), "reply");
  };
  const hitsFor = async (query: string) => {
    const answer = await send({
      type: "search.query",
      query,
      limit: 50,
      boards: null,
      kinds: null,
    });
    return answer.type === "search.answer" ? answer.hits.map((hit) => hit.id) : [];
  };
  const read = (state: Uint8Array) =>
    send({ type: "search.board", board: BOARD, vault: VAULT, state, only: null });
  // The index reads the board as the earlier build saved it (the steps run on a copy)...
  await read(document.exportSnapshot());
  assertEquals(await hitsFor("zyzzyva"), ["s1"]);
  // ...then the board is opened and its migration saved, and the index reads it again.
  migrateBoard(document);
  await read(document.exportSnapshot());
  assertEquals(await hitsFor("zyzzyva"), ["s1"]);
  assertEquals(await hitsFor("ryokan"), ["s2"]);
});
