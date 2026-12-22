/**
 * The halves of one command that writes several documents (ADR-0404 §5, #1673): each half's
 * commit names the group and the other documents' versions it was made against, read back whole
 * or not at all; a content half answers its document's frontiers and its undo entry keeps the
 * group, so the group's undo finds it under later edits; a board run with a link writes it into
 * its commit. Hostile links (prototype names, look-alike digits, oversized deps, a forged group)
 * read as no link and are refused as messages.
 */
import "#sticky-kind";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  contentPlainValue,
  CrdtDocument,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { FIXTURE_CARDS } from "#content-document";
import { COLLABORATION_PROTOCOL_VERSION, parseClientMessage } from "@notorious/protocol";
import { type GroupLink } from "@notorious/protocol/documentGroup";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  ContentDocuments,
  inProcessPair,
  MAX_KEPT_MESSAGE,
  readCommitGroup,
  readCommitMessage,
  readContentMessage,
  writeCommitMessage,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

joinContentType("timers", FIXTURE_CARDS);

const DOCUMENT = "01JD0000000000000000000001";
const BOARD = "01JD00000000000000000000A1";
const BOARD_B = "01JD00000000000000000000B1";
const GROUP = "0123456789abcdef0123456789abcdef";
const PERSON = { id: "person", agent: false };
const AUTHOR = { kind: "person", name: "Sam" } as const;

const LINK: GroupLink = { group: GROUP, deps: [{ document: BOARD, version: ["4@12"] }] };

/**
 * A registry hosting one fresh `DOCUMENT`.
 */
function hosting(): ContentDocuments {
  const documents = new ContentDocuments();
  const state = createContentDocument(FIXTURE_CARDS, 1).exportSince(null);
  documents.open({ document: DOCUMENT, type: FIXTURE_CARDS.type, state, installed: 1, floor: 0 });
  return documents;
}

/**
 * Sets cell `key` to `value`.
 */
function cell(key: string, value: string): unknown[] {
  return [{ operation: "set", root: "cells", key, value }];
}

/**
 * The cells of the hosted document.
 */
function cells(documents: ContentDocuments): unknown {
  const actor = documents.actorOf(DOCUMENT);
  assert(actor !== undefined);
  return contentPlainValue(actor.document, FIXTURE_CARDS)["cells"];
}

/**
 * The messages of the hosted document's changes, in causal order.
 */
function messages(documents: ContentDocuments): (string | null)[] {
  return documents.actorOf(DOCUMENT)?.document.changes().map((change) => change.message) ?? [];
}

Deno.test("document groups: a content half names its group and deps, and answers its frontiers", async () => {
  const documents = hosting();
  const token = documents.grant(DOCUMENT, BOARD, PERSON);
  const outcome = await documents.edit(token, DOCUMENT, "timers", cell("a", "1"), LINK);
  assert(outcome.ok);
  assertEquals(outcome.frontiers, documents.actorOf(DOCUMENT)?.document.frontiers());
  assertEquals(readCommitGroup(messages(documents).at(-1) ?? null), LINK);
  // An edit in no group answers no frontiers and names no group.
  const plain = await documents.edit(token, DOCUMENT, "timers", cell("b", "2"));
  assertEquals(plain, { ok: true, edits: 1 });
  assertEquals(readCommitGroup(messages(documents).at(-1) ?? null), null);
});

Deno.test("document groups: the group's undo finds its half under later edits and leaves them", async () => {
  const documents = hosting();
  const token = documents.grant(DOCUMENT, BOARD, PERSON);
  await documents.edit(token, DOCUMENT, "timers", cell("a", "grouped"), LINK);
  await documents.edit(token, DOCUMENT, "timers", cell("b", "typed after"));
  const undone = await documents.undoGroup(token, DOCUMENT, GROUP);
  assertEquals(undone, { ok: true, edits: 1 });
  assertEquals(cells(documents), { b: "typed after" });
  // Undone once: the group has nothing more to undo, and the later edit is still on the stack.
  assertEquals(await documents.undoGroup(token, DOCUMENT, GROUP), { ok: true, edits: 0 });
  assertEquals(await documents.undo(token, DOCUMENT), { ok: true, edits: 1 });
  assertEquals(cells(documents), {});
});

Deno.test("document groups: one board's group undo never takes back another board's half", async () => {
  const documents = hosting();
  const onA = documents.grant(DOCUMENT, BOARD, PERSON);
  const onB = documents.grant(DOCUMENT, BOARD_B, PERSON);
  await documents.edit(onB, DOCUMENT, "timers", cell("b", "board B"), LINK);
  // The same group id named from another board finds nothing on board A's stack.
  assertEquals(await documents.undoGroup(onA, DOCUMENT, GROUP), { ok: true, edits: 0 });
  assertEquals(cells(documents), { b: "board B" });
});

Deno.test("document groups: a long note is cut so the link is kept whole", () => {
  const deps = Array.from({ length: 4 }, (_, index) => ({
    document: `01JD000000000000000000000${index}`,
    version: ["4294967295@18446744073709551615", "1@2", "3@4", "5@6"],
  }));
  const link: GroupLink = { group: GROUP, deps };
  const message = writeCommitMessage(AUTHOR, "\u0001".repeat(500), null, 7, link);
  assert(message.length <= MAX_KEPT_MESSAGE);
  assertEquals(readCommitGroup(message), link);
  assertEquals(readCommitMessage(message).author, AUTHOR);
  // A message in no group is written as it always was.
  assertEquals(
    writeCommitMessage(AUTHOR, "note", null, 3),
    JSON.stringify({ author: AUTHOR, note: "note", step: 3 }),
  );
});

Deno.test("document groups: a hostile or broken link reads as none", () => {
  const good = { group: GROUP, deps: LINK.deps };
  const hostile: unknown[] = [
    { ...good, group: GROUP.toUpperCase() },
    { ...good, group: "../../etc/passwd" },
    { ...good, deps: [{ document: BOARD, version: ["4@1٢"] }] },
    { ...good, deps: [{ document: "01jd00000000000000000000a1", version: [] }] },
    { ...good, deps: Array.from({ length: 5 }, () => LINK.deps[0]) },
    { ...good, deps: [{ document: BOARD, version: ["1@1", "2@2", "3@3", "4@4", "5@5"] }] },
    { ...good, deps: [{ document: BOARD, version: ["4@12"], extra: true }] },
    ...PROTOTYPE_WORDS.map((word) => ({ ...good, deps: [{ document: word, version: [] }] })),
  ];
  for (const link of hostile) assertEquals(readCommitGroup(JSON.stringify(link)), null);
  assertEquals(readCommitGroup('{"__proto__":{"group":"x"},"group":1}'), null);
  assertEquals(readCommitGroup("content.edit:timers:person"), null);
  assertEquals(readCommitGroup(`{"group":"${GROUP}","deps":[` + "x".repeat(5_000)), null);
  assertEquals(readCommitGroup(null), null);
  assertEquals(readCommitGroup(JSON.stringify(good)), good);
});

Deno.test("document groups: a content edit or a run naming a hostile link is refused as it is read", () => {
  // A content edit reads with a good link, never with a forged group or a group undo naming none.
  const edit = {
    type: "content.edit",
    id: 1,
    token: "0".repeat(32),
    document: DOCUMENT,
    planner: "timers",
    edits: [],
  };
  assert(readContentMessage({ ...edit, link: LINK }).ok);
  assertFalse(readContentMessage({ ...edit, link: { group: "nope", deps: [] } }).ok);
  assertFalse(
    readContentMessage({ type: "content.undo.group", id: 1, token: edit.token, document: DOCUMENT })
      .ok,
  );
  // A run reads with a good link, never with a version that is not frontiers.
  const run = {
    type: "run",
    id: 1,
    board: BOARD,
    commands: [{ command: "board.block.move", input: {} }],
    note: null,
  };
  assert(parseClientMessage({ ...run, link: LINK }).ok);
  const forged = { ...LINK, deps: [{ document: BOARD, version: [1] }] };
  assertFalse(parseClientMessage({ ...run, link: forged }).ok);
});

Deno.test("document groups: frontiers name a version this document holds, or nothing", () => {
  const document = CrdtDocument.create();
  const before = document.frontiers();
  assertEquals(before, []);
  const board = Board.create();
  const version = board.document.frontiers();
  assertEquals(board.document.versionOfFrontiers(version), board.document.version());
  assertEquals(board.document.versionOfFrontiers(["999999@1"]), null);
  assertEquals(board.document.versionOfFrontiers(["constructor"]), null);
  assertEquals(board.document.versionOfFrontiers(["1@1٢"]), null);
  assertEquals(document.versionOfFrontiers([]), document.version());
});

/**
 * The commit message of a run with a link, sent by a writer of `kind`, whose hello said `grouped`
 * when asked to.
 */
async function runLinked(kind: "person" | "agent", grouped = false): Promise<string | null> {
  // A server with one board, and one writer of `kind` connected and subscribed to it.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = present(new CollaborationClient(clientEnd), "client");
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  await send(client.hello({ kind, name: "Sam" }, null, grouped));
  await send(client.subscribe(BOARD));
  // One run that adds a sticky, sent with a link.
  const block = { id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Ask" };
  const link = { group: GROUP, deps: [{ document: DOCUMENT, version: ["0@7"] }] };
  const add = [{ command: "board.block.add", input: { block } }];
  const reply = await send(client.run(BOARD, add, null, null, null, [], link));
  assertEquals(reply.type, "done");
  return actor.board.document.changes().at(-1)?.message ?? null;
}

Deno.test("document groups: a person's board run with a link writes it into its commit", async () => {
  const last = await runLinked("person");
  assertEquals(readCommitGroup(last), {
    group: GROUP,
    deps: [{ document: DOCUMENT, version: ["0@7"] }],
  });
  assertEquals(readCommitMessage(last).author, AUTHOR);
});

Deno.test("document groups: an agent's link is never written, so it cannot tie itself to a document", async () => {
  const last = await runLinked("agent");
  assertEquals(readCommitGroup(last), null);
  assertEquals(readCommitMessage(last).author?.kind, "agent");
});

Deno.test("document groups: a host's grouped connection writing as an agent has its link written, under the agent's name (ADR-0505)", async () => {
  const last = await runLinked("agent", true);
  assertEquals(readCommitGroup(last), {
    group: GROUP,
    deps: [{ document: DOCUMENT, version: ["0@7"] }],
  });
  assertEquals(readCommitMessage(last).author, { kind: "agent", name: "Sam" });
});

Deno.test("document groups: a person's hello saying grouped changes nothing, and an agent that did not say it is still refused its link", async () => {
  assertEquals(readCommitGroup(await runLinked("person", true))?.group, GROUP);
  assertEquals(readCommitGroup(await runLinked("agent", false)), null);
});

Deno.test("document groups: a hello's grouped must be a boolean, so a look-alike value is refused as a message", () => {
  const hello = (grouped: unknown) =>
    parseClientMessage({
      type: "hello",
      id: 1,
      protocol: COLLABORATION_PROTOCOL_VERSION,
      writer: { kind: "agent", name: "Sam" },
      grouped,
    });
  assert(hello(true).ok);
  for (const hostile of ["true", 1, null, {}, ["x"], "constructor"]) {
    assertFalse(hello(hostile).ok, String(hostile));
  }
});
