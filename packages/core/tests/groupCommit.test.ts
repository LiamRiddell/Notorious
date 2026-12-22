/**
 * The group commit (ADR-0404 §5, #1673, #1666): the content halves first, each in a chunk on disk
 * before the index half runs, the index half naming each content document's frontiers. A content
 * half refused, a save not confirmed (a full disk), an index half refused, and a board worker that
 * fails between the two commits each leave both documents as they were: the content halves are
 * undone by their group, and an undo that fails is logged while the rest still go back.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { contentPlainValue, createContentDocument, joinContentType } from "@notorious/model";
import { FIXTURE_CARDS } from "#content-document";
import { ContentDocuments, readCommitGroup } from "@notorious/collaboration-server";
import type { GroupLink } from "@notorious/protocol/documentGroup";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import {
  commitGroup,
  type ContentHalf,
  type GroupContent,
  type IndexAnswer,
} from "../src/groupCommit.ts";

joinContentType("timers", FIXTURE_CARDS);

const FIRST = "01JD0000000000000000000001";
const SECOND = "01JD0000000000000000000002";
const BOARD = "01JD00000000000000000000A1";
const PERSON = { id: "person", agent: false };

/**
 * Two hosted content documents behind the pool's calls, with every call kept in order and the
 * save answer `saved` gives.
 */
function hosting(saved: (document: string) => boolean = () => true) {
  // Two fresh documents of the fixture type, hosted as a content worker hosts them.
  const documents = new ContentDocuments();
  const calls: string[] = [];
  for (const document of [FIRST, SECOND]) {
    const state = createContentDocument(FIXTURE_CARDS, 1).exportSince(null);
    documents.open({ document, type: FIXTURE_CARDS.type, state, installed: 1, floor: 0 });
  }
  // The pool's three calls, each kept in order before it reaches the documents.
  const content: GroupContent = {
    edit: async (token, document, planner, edits, link) => {
      calls.push(`edit ${document}`);
      return await documents.edit(token, document, planner, edits, link ?? null);
    },
    undoGroup: async (token, document, group) => {
      calls.push(`undo ${document}`);
      return await documents.undoGroup(token, document, group);
    },
    save: (document) => {
      calls.push(`save ${document}`);
      return Promise.resolve(saved(document));
    },
  };
  // A half that sets cell `k`, and readers of the cells and of the last commit's group.
  const half = (document: string, value: unknown): ContentHalf => ({
    token: documents.grant(document, BOARD, PERSON),
    document,
    planner: "timers",
    edits: [{ operation: "set", root: "cells", key: "k", value }],
  });
  const cells = (document: string) => {
    const actor = documents.actorOf(document);
    assert(actor !== undefined);
    return contentPlainValue(actor.document, FIXTURE_CARDS)["cells"];
  };
  const lastGroup = (document: string) =>
    readCommitGroup(documents.actorOf(document)?.document.changes().at(-1)?.message ?? null);
  return { documents, content, calls, half, cells, lastGroup };
}

/**
 * An index half that keeps the link it was handed and answers `answer`.
 */
function index(answer: IndexAnswer) {
  const links: GroupLink[] = [];
  return {
    links,
    run: (link: GroupLink) => {
      links.push(link);
      return Promise.resolve(answer);
    },
  };
}

Deno.test("group commit: content first, saved, then the index naming each content frontier", async () => {
  const { content, calls, half, documents, lastGroup } = hosting();
  const board = { document: BOARD, version: ["9@3"] };
  const halves = [half(FIRST, "a"), half(SECOND, "b")];
  const indexHalf = index({ ok: true, seq: 12 });
  const calls0 = calls.length;
  const answer = await commitGroup(content, halves, (link) => {
    calls.push("index");
    return indexHalf.run(link);
  }, board);
  assert(answer.ok);
  assertEquals(answer.seq, 12);
  assertEquals(calls.slice(calls0), [
    `edit ${FIRST}`,
    `edit ${SECOND}`,
    `save ${FIRST}`,
    `save ${SECOND}`,
    "index",
  ]);
  const [link] = indexHalf.links;
  assertEquals(link?.group, answer.group);
  assertEquals(link?.deps, [
    { document: FIRST, version: documents.actorOf(FIRST)?.document.frontiers() },
    { document: SECOND, version: documents.actorOf(SECOND)?.document.frontiers() },
  ]);
  // Each content half names the group and the board version it was made against.
  assertEquals(lastGroup(FIRST), { group: answer.group, deps: [board] });
  assertEquals(lastGroup(SECOND), { group: answer.group, deps: [board] });
});

Deno.test("group commit: a crash between the two commits puts the content back", async () => {
  const { content, half, cells } = hosting();
  const halves = [half(FIRST, "a"), half(SECOND, "b")];
  const crash = () => Promise.reject(new IOError({ message: "board worker failed" }));
  await assertRejects(() => commitGroup(content, halves, crash), IOError);
  assertEquals(cells(FIRST), {});
  assertEquals(cells(SECOND), {});
});

Deno.test("group commit: an index half the board refuses puts the content back", async () => {
  const { content, half, cells } = hosting();
  const refusal = index({ ok: false, code: "locked", message: "Sam has s locked" });
  const answer = await commitGroup(content, [half(FIRST, "a")], refusal.run);
  assertEquals(answer, {
    ok: false,
    stage: "index",
    code: "locked",
    message: "Sam has s locked",
  });
  assertEquals(cells(FIRST), {});
});

Deno.test("group commit: content not on disk (a full disk) never lets the index be written", async () => {
  const { content, half, cells, calls } = hosting((document) => document !== SECOND);
  const indexHalf = index({ ok: true, seq: 1 });
  const answer = await commitGroup(content, [half(FIRST, "a"), half(SECOND, "b")], indexHalf.run);
  assert(!answer.ok);
  assertEquals(answer.stage, "save");
  assertEquals(indexHalf.links, []);
  assertEquals(cells(FIRST), {});
  assertEquals(cells(SECOND), {});
  assert(!calls.includes("index"));
});

Deno.test("group commit: a hostile content half is refused and the halves before it go back", async () => {
  const { content, half, cells } = hosting();
  const hostile = { ...half(SECOND, "b"), edits: [{ operation: "set", root: "__proto__" }] };
  const indexHalf = index({ ok: true, seq: 1 });
  const answer = await commitGroup(content, [half(FIRST, "a"), hostile], indexHalf.run);
  assert(!answer.ok);
  assertEquals(answer.stage, "content");
  assertEquals(indexHalf.links, []);
  assertEquals(cells(FIRST), {});
});

Deno.test("group commit: an undo that fails is logged and the other halves still go back", async () => {
  const { content, half, cells } = hosting();
  const failing: GroupContent = {
    ...content,
    undoGroup: (token, document, group) =>
      document === SECOND
        ? Promise.reject(new IOError({ message: "content worker restarting" }))
        : content.undoGroup(token, document, group),
  };
  const refusal = index({ ok: false, code: "missing", message: "gone" });
  const answer = await commitGroup(failing, [half(FIRST, "a"), half(SECOND, "b")], refusal.run);
  assert(!answer.ok);
  assertEquals(cells(FIRST), {});
  assertEquals(cells(SECOND), { k: "b" });
});

Deno.test("group commit: no halves, or more than a link can name, is refused", async () => {
  const { content, half } = hosting();
  const indexHalf = index({ ok: true, seq: 1 });
  await assertRejects(() => commitGroup(content, [], indexHalf.run), ArgumentError);
  const many = Array.from({ length: 5 }, () => half(FIRST, "a"));
  await assertRejects(() => commitGroup(content, many, indexHalf.run), ArgumentError);
  assertEquals(indexHalf.links, []);
});
