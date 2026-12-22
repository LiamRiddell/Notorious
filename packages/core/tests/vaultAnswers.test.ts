/**
 * Reading the vault worker's answers: a tree and a tree change through the Core API's own
 * models, and the health answer one field at a time. The worker is trusted code, so a fault in
 * its answer must surface as a clear error naming the field, never as a wrong value.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { list } from "@notorious/validation";
import { MAX_TREE_ENTRIES, TREE_CHANGE, TREE_ENTRY, type TreeEntryView } from "@notorious/protocol";
import { HEALTHY } from "../src/attachedVault.ts";
import { readVaultAnswer } from "../src/vaultThread.ts";
import { readHealth } from "../src/vaultHealthRead.ts";

const TREE = list(TREE_ENTRY, { max: MAX_TREE_ENTRIES });

const PROJECT: TreeEntryView = {
  id: "0@123456",
  kind: "project",
  name: "Plans",
  parent: null,
  index: 0,
  documentId: null,
};

const BOARD: TreeEntryView = {
  id: "1@123456",
  kind: "board",
  name: "Budget",
  parent: "0@123456",
  index: 0,
  documentId: "01JB8Q00000000000000000BEN",
};

Deno.test("vault answers: a tree and a tree change read as the worker sends them", () => {
  assertEquals(readVaultAnswer(TREE, [PROJECT, BOARD], "tree"), [PROJECT, BOARD]);
  assertEquals(readVaultAnswer(TREE, [], "tree"), []);
  const change = { entries: [PROJECT, BOARD], created: BOARD.id, board: BOARD.documentId };
  assertEquals(readVaultAnswer(TREE_CHANGE, change, "tree change"), change);
  const renamed = { entries: [PROJECT], created: null, board: null };
  assertEquals(readVaultAnswer(TREE_CHANGE, renamed, "tree change"), renamed);
});

Deno.test("vault answers: a malformed answer throws an error naming the field", () => {
  const cases: [unknown, string][] = [
    [[PROJECT, { ...BOARD, kind: "folder" }], "tree[1].kind"],
    [[{ ...BOARD, name: 7 }], "tree[0].name"],
    [[{ ...BOARD, documentId: "../x" }], "tree[0].documentId"],
    [[{ ...BOARD, extra: true }], "tree[0]"],
    [{ entries: [BOARD] }, "tree"],
  ];
  for (const [value, path] of cases) {
    assertThrows(() => readVaultAnswer(TREE, value, "tree"), Error, `malformed ${path}`);
  }
  assertThrows(
    () => readVaultAnswer(TREE_CHANGE, { entries: [], created: 1, board: null }, "tree change"),
    Error,
    "malformed tree change.created",
  );
});

Deno.test("vault answers: a tree past its limit is refused before its entries are read", () => {
  const tooMany = Array(MAX_TREE_ENTRIES + 1).fill(BOARD);
  assertThrows(() => readVaultAnswer(TREE, tooMany, "tree"), Error, "malformed tree");
});

Deno.test("vault answers: hostile: prototype names, inherited fields and odd values are refused", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      // A tree entry id is a counter and a peer, so no prototype name is one.
      assertThrows(() => readVaultAnswer(TREE, [{ ...BOARD, id: word }], "tree"), Error);
      const smuggled = JSON.parse(`{"${word}": 1, "entries": [], "created": null, "board": null}`);
      assertThrows(() => readVaultAnswer(TREE_CHANGE, smuggled, "tree change"), Error);
    }
    for (
      const value of [...VALUE_EDGES, Object.create({ entries: [], created: null, board: null })]
    ) {
      assertThrows(() => readVaultAnswer(TREE_CHANGE, value, "tree change"), Error);
    }
  });
});

Deno.test("health: hostile: an inherited or getter field is never read, and reads as healthy", async () => {
  await expectPrototypeUntouched(() => {
    let ran = false;
    const getter = {
      get diskFull() {
        ran = true;
        return true;
      },
    };
    assertEquals(readHealth(getter), HEALTHY);
    assertEquals(ran, false, "the getter never runs");
    assertEquals(readHealth(Object.create({ diskFull: true, reach: "denied" })), HEALTHY);
    const skipped = [Object.create({ path: "a", problem: "b" })];
    assertEquals(readHealth({ skipped }).skipped, []);
  });
});
