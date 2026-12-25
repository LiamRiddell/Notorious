/**
 * The documents a content worker hosts (#1666, ADR-0436): one actor per document id however many
 * boards show it, so edits from two boards keep one order; an edit token is scoped to one writer,
 * one document and one board, and is refused by name for another document, after its board let go,
 * after the document closed, and when forged; a writer is told done only once its change is kept, by
 * the journal or, when that takes nothing, by the save.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import {
  contentPlainValue,
  CrdtDocument,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { FIXTURE_CARDS } from "#content-document";
import {
  ContentDocuments,
  ContentOpenRefused,
  ContentTokenRefused,
  MAX_EDIT_TOKENS,
  readContentMessage,
} from "../module.ts";

joinContentType("timers", FIXTURE_CARDS);

const DOCUMENT = "01JD0000000000000000000001";
const OTHER = "01JD0000000000000000000002";
const BOARD_A = "01JD00000000000000000000A1";
const BOARD_B = "01JD00000000000000000000B1";
const PERSON = { id: "person", agent: false };
const AGENT = { id: "agent", agent: true };

/**
 * A new document's state, as the vault worker hands it over: one document, so every replica
 * built from it shares its history.
 */
const STATE = createContentDocument(FIXTURE_CARDS, 1).exportSince(null);

/**
 * The new document's state.
 */
function freshState(): Uint8Array {
  return STATE;
}

/**
 * A registry hosting `DOCUMENT`, with every change it sends kept in `sent`.
 */
function hosting(): { documents: ContentDocuments; sent: Uint8Array[] } {
  const documents = new ContentDocuments();
  const sent: Uint8Array[] = [];
  documents.open(
    { document: DOCUMENT, type: FIXTURE_CARDS.type, state: freshState(), installed: 1, floor: 0 },
    {
      send: (update) => {
        sent.push(update);
        return Promise.resolve();
      },
    },
  );
  return { documents, sent };
}

/**
 * Sets cell `key` to `value`.
 */
function cell(key: string, value: string): unknown[] {
  return [{ operation: "set", root: "cells", key, value }];
}

Deno.test("content documents: two boards edit one document through one actor, in one order", async () => {
  const { documents, sent } = hosting();
  const onBoardA = documents.grant(DOCUMENT, BOARD_A, PERSON);
  const onBoardB = documents.grant(DOCUMENT, BOARD_B, AGENT);
  const edits = [];
  for (let index = 0; index < 20; index += 1) {
    const token = index % 2 === 0 ? onBoardA : onBoardB;
    edits.push(documents.edit(token, DOCUMENT, "timers", cell("k", `v${index}`)));
  }
  const outcomes = await Promise.all(edits);
  assert(outcomes.every((outcome) => outcome.ok));
  // The vault worker's copy, rebuilt from what was sent, holds the last edit to arrive.
  const replica = CrdtDocument.create();
  replica.import(freshState());
  replica.importBatch(sent);
  const cells = contentPlainValue(replica, FIXTURE_CARDS)["cells"];
  assertEquals(cells, { k: "v19" });
  const actor = documents.actorOf(DOCUMENT);
  assert(actor !== undefined);
  assertEquals(contentPlainValue(actor.document, FIXTURE_CARDS)["cells"], cells);
  assertEquals(documents.counts, { documents: 1, tokens: 2 });
});

Deno.test("content documents: a token for another document, revoked, or forged is refused", async () => {
  const { documents } = hosting();
  documents.open({
    document: OTHER,
    type: FIXTURE_CARDS.type,
    state: freshState(),
    installed: 1,
    floor: 0,
  });
  const token = documents.grant(DOCUMENT, BOARD_A, PERSON);
  await assertRejects(
    () => documents.edit(token, OTHER, "timers", cell("x", "y")),
    ContentTokenRefused,
    "another document",
  );
  const forged = "0".repeat(32);
  await assertRejects(() => documents.edit(forged, DOCUMENT, "timers", []), ContentTokenRefused);
  await assertRejects(() => documents.undo("__proto__", DOCUMENT), ContentTokenRefused);
  // Board A closes: its token grants nothing, and board B's own still works.
  const kept = documents.grant(DOCUMENT, BOARD_B, PERSON);
  assertEquals(documents.revoke(BOARD_A), 1);
  await assertRejects(
    () => documents.edit(token, DOCUMENT, "timers", cell("x", "y")),
    ContentTokenRefused,
    "revoked",
  );
  assert((await documents.edit(kept, DOCUMENT, "timers", cell("x", "y"))).ok);
  // Closing the document revokes every token for it.
  assert(documents.close(DOCUMENT));
  await assertRejects(() => documents.edit(kept, DOCUMENT, "timers", []), ContentTokenRefused);
  assertThrows(() => documents.grant(DOCUMENT, BOARD_B, PERSON), ContentTokenRefused);
  assertEquals(documents.close(DOCUMENT), false);
});

Deno.test("content documents: the token says who writes, so undo stacks never mix", async () => {
  const { documents } = hosting();
  const person = documents.grant(DOCUMENT, BOARD_A, PERSON);
  const agent = documents.grant(DOCUMENT, BOARD_B, AGENT);
  await documents.edit(person, DOCUMENT, "timers", cell("p", "person"));
  await documents.edit(agent, DOCUMENT, "timers", cell("a", "agent"));
  // The agent's undo takes back the agent's cell only, whatever board asks.
  assert((await documents.undo(agent, DOCUMENT)).ok);
  const actor = documents.actorOf(DOCUMENT);
  assert(actor !== undefined);
  assertEquals(contentPlainValue(actor.document, FIXTURE_CARDS)["cells"], { p: "person" });
  assertEquals(actor.undoDepth({ id: `person ${BOARD_A}`, agent: false }), 1);
  // A writer named like a prototype is just a name.
  const odd = documents.grant(DOCUMENT, BOARD_A, { id: "__proto__", agent: false });
  assert((await documents.edit(odd, DOCUMENT, "timers", cell("o", "odd"))).ok);
  assertEquals(actor.undoDepth({ id: `__proto__ ${BOARD_A}`, agent: false }), 1);
});

Deno.test("content documents: hostile edits are refused by the edit set and nothing is sent", async () => {
  const { documents, sent } = hosting();
  const token = documents.grant(DOCUMENT, BOARD_A, PERSON);
  const hostile: readonly unknown[] = [
    "not a list",
    [{ operation: "set", root: "kind", key: "kind", value: "sticky" }],
    [{ operation: "set", root: "cells", key: "x", value: "y".repeat(100_000) }],
    [{ operation: "set", root: "__proto__", key: "x", value: "y" }],
    Array.from({ length: 10_000 }, (_, index) => cell(`k${index}`, "v")[0]),
  ];
  for (const edits of hostile) {
    const outcome = await documents.edit(token, DOCUMENT, "timers", edits);
    assert(!outcome.ok, JSON.stringify(edits).slice(0, 80));
  }
  // Another plugin's plan is refused too, the document untouched.
  assert(!(await documents.edit(token, DOCUMENT, "tables", cell("x", "y"))).ok);
  assertEquals(sent.length, 0);
});

Deno.test("content documents: a writer is answered only once its change is kept", async () => {
  const documents = new ContentDocuments();
  let keep = () => {};
  documents.open(
    { document: DOCUMENT, type: FIXTURE_CARDS.type, state: freshState(), installed: 1, floor: 0 },
    { send: () => new Promise<void>((resolve) => (keep = resolve)) },
  );
  const token = documents.grant(DOCUMENT, BOARD_A, PERSON);
  let answered = false;
  const edit = documents.edit(token, DOCUMENT, "timers", cell("x", "y")).then(() => {
    answered = true;
  });
  await Promise.resolve();
  assertEquals(answered, false);
  keep();
  await edit;
  assert(answered);
});

Deno.test("content documents: a writer is answered once a chunk holds its change when the journal takes none (#4342)", async () => {
  const documents = new ContentDocuments();
  // The journal is held by another program: a change is kept only by the save that holds it.
  let unkept: (() => void)[] = [];
  const saves: number[] = [];
  const answered: string[] = [];
  documents.open(
    { document: DOCUMENT, type: FIXTURE_CARDS.type, state: freshState(), installed: 1, floor: 0 },
    {
      send: () => new Promise<void>((resolve) => unkept.push(resolve)),
      save: () => {
        assertEquals(answered, saves.map((_, at) => `v${at}`), "nobody is answered before it");
        saves.push(unkept.length);
        for (const keep of unkept.splice(0)) keep();
        unkept = [];
        return Promise.resolve(true);
      },
    },
  );
  const token = documents.grant(DOCUMENT, BOARD_A, PERSON);
  for (const value of ["v0", "v1"]) {
    const outcome = await documents.edit(token, DOCUMENT, "timers", cell("k", value));
    assert(outcome.ok);
    answered.push(value);
  }
  assertEquals(saves, [1, 1], "each edit is saved by itself, with no other to wait for");
  documents.close(DOCUMENT);
});

Deno.test("content documents: a floor raised while open shuts the document to writes", async () => {
  const { documents } = hosting();
  const token = documents.grant(DOCUMENT, BOARD_A, AGENT);
  documents.setFloor(DOCUMENT, 2);
  const outcome = await documents.edit(token, DOCUMENT, "timers", cell("x", "y"));
  assert(!outcome.ok && outcome.error.reason === "update_required");
  documents.setFloor(OTHER, 9);
});

Deno.test("content documents: an open twice, of bad bytes, or past the token bound is refused", () => {
  // An open of a document already hosted, then one of bytes that are no document.
  const { documents } = hosting();
  assertThrows(
    () =>
      documents.open({
        document: DOCUMENT,
        type: FIXTURE_CARDS.type,
        state: freshState(),
        installed: 1,
        floor: 0,
      }),
    ContentOpenRefused,
  );
  assertThrows(() =>
    documents.open({
      document: OTHER,
      type: FIXTURE_CARDS.type,
      state: new Uint8Array([1, 2, 3]),
      installed: 1,
      floor: 0,
    })
  );
  assertEquals(documents.has(OTHER), false);
  // Tokens up to the bound are granted, and the one past it refused by name.
  for (let index = 1; index < MAX_EDIT_TOKENS; index += 1) {
    documents.grant(DOCUMENT, BOARD_A, PERSON);
  }
  documents.grant(DOCUMENT, BOARD_A, PERSON);
  assertThrows(() => documents.grant(DOCUMENT, BOARD_A, PERSON), ContentTokenRefused, "as many");
  assertEquals(documents.revoke(BOARD_A), MAX_EDIT_TOKENS);
});

Deno.test("content documents: a block's tokens are revoked as its editing ends, the rest kept", async () => {
  const { documents } = hosting();
  const editingN1 = documents.grant(DOCUMENT, BOARD_A, PERSON, "n1");
  const editingN2 = documents.grant(DOCUMENT, BOARD_A, AGENT, "n2");
  const board = documents.grant(DOCUMENT, BOARD_A, PERSON);
  assertEquals(documents.revoke(BOARD_A, "n1"), 1);
  await assertRejects(() => documents.edit(editingN1, DOCUMENT, "timers", []), ContentTokenRefused);
  assert((await documents.edit(editingN2, DOCUMENT, "timers", cell("b", "two"))).ok);
  assert((await documents.edit(board, DOCUMENT, "timers", cell("c", "three"))).ok);
  // The same block on another board is that board's.
  const other = documents.grant(DOCUMENT, BOARD_B, PERSON, "n1");
  assertEquals(documents.revoke(BOARD_A, "n1"), 0);
  assert((await documents.edit(other, DOCUMENT, "timers", cell("d", "four"))).ok);
});

Deno.test("content documents: a grant or revoke naming no block id is refused as it is read", () => {
  for (const block of ["__proto__x y", "../n1", "", "x".repeat(65)]) {
    const grant = readContentMessage({
      type: "content.grant",
      id: 1,
      document: DOCUMENT,
      board: BOARD_A,
      writer: "ana",
      agent: false,
      block,
    });
    assert(!grant.ok, block);
    const revoke = readContentMessage({ type: "content.revoke", id: 1, board: BOARD_A, block });
    assert(!revoke.ok, block);
  }
  assert(
    readContentMessage({ type: "content.revoke", id: 1, board: BOARD_A, block: null }).ok,
    "a board's whole revoke names no block",
  );
});

Deno.test("content documents: Ctrl+Z on one board never undoes what was typed on another", async () => {
  // One document on two boards: the same person types a cell on each, and so does an agent.
  for (const writer of [PERSON, AGENT]) {
    const { documents } = hosting();
    const onA = documents.grant(DOCUMENT, BOARD_A, writer);
    const onB = documents.grant(DOCUMENT, BOARD_B, writer);
    await documents.edit(onA, DOCUMENT, "timers", cell("a", "typed on A"));
    await documents.edit(onB, DOCUMENT, "timers", cell("b", "typed on B"));
    // Undo on board A takes back A's cell; B's stays, and undo on A has nothing more to take.
    assert((await documents.undo(onA, DOCUMENT)).ok);
    const nothing = await documents.undo(onA, DOCUMENT);
    assert(nothing.ok && nothing.edits === 0);
    const actor = documents.actorOf(DOCUMENT);
    assert(actor !== undefined);
    assertEquals(contentPlainValue(actor.document, FIXTURE_CARDS)["cells"], { b: "typed on B" });
    // Board B's own undo takes back B's cell.
    assert((await documents.undo(onB, DOCUMENT)).ok);
    assertEquals(contentPlainValue(actor.document, FIXTURE_CARDS)["cells"], {});
  }
});

Deno.test("content documents: plans write both shapes while the floor's window is open", () => {
  const documents = new ContentDocuments();
  documents.open({
    document: OTHER,
    type: FIXTURE_CARDS.type,
    state: freshState(),
    installed: 1,
    floor: 1,
    window: true,
  });
  const bothShapes = () => {
    const opened = documents.actorOf(OTHER)?.openForEditing();
    return opened !== undefined && "view" in opened ? opened.view.bothShapes : null;
  };
  assertEquals(bothShapes(), true);
  // Every device has acknowledged: the window closes and plans write the new shape only.
  documents.setFloor(OTHER, 1, false);
  assertEquals(bothShapes(), false);
  // A document opened with no window named has none.
  const { documents: plain } = hosting();
  const opened = plain.actorOf(DOCUMENT)?.openForEditing();
  assertEquals(opened !== undefined && "view" in opened ? opened.view.bothShapes : null, false);
});
