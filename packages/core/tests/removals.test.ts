import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import type { TreeEntry } from "@notorious/model";
import {
  listing,
  MAX_REMOVAL_ENTRIES,
  MAX_REMOVALS,
  readRemovals,
  type Removal,
  removalsKey,
  subtreeOf,
  withRemoval,
} from "../src/removals.ts";

const entry = (id: string, kind: "project" | "board", parent: string | null): TreeEntry => ({
  id,
  kind,
  name: `n${id}`,
  parent,
  index: 0,
  documentId: kind === "board" ? "01JB8Q00000000000000000BRD" : null,
});

const TREE = [
  entry("1@1", "project", null),
  entry("2@1", "project", "1@1"),
  entry("3@1", "board", "2@1"),
  entry("4@1", "board", null),
  entry("5@1", "board", "1@1"),
];

const removal = (id: string, entries = 1): Removal => ({
  id,
  removedAt: "2026-10-06T12:00:00.000Z",
  kind: "board",
  name: id,
  parent: null,
  entries: Array.from({ length: entries }, (_, index) => ({
    key: `${index + 1}@9`,
    kind: "board" as const,
    name: "x".repeat(50),
    parent: null,
    documentId: "01JB8Q00000000000000000BRD",
  })),
});

Deno.test("removals: a project takes everything inside it, parents first", () => {
  const taken = subtreeOf(TREE, "1@1");
  assertEquals(taken?.map((item) => [item.key, item.parent]), [
    ["1@1", null],
    ["2@1", "1@1"],
    ["3@1", "2@1"],
    ["5@1", "1@1"],
  ]);
  assertEquals(subtreeOf(TREE, "4@1")?.length, 1);
  assertEquals(subtreeOf(TREE, "9@9"), null);
  const huge = Array.from(
    { length: MAX_REMOVAL_ENTRIES + 1 },
    (_, i) => entry(`${i + 2}@1`, "board", "1@1"),
  );
  assertEquals(subtreeOf([entry("1@1", "project", null), ...huge], "1@1"), null);
});

Deno.test("removals: kept newest first, capped by count and by size", () => {
  let kept: Removal[] = [];
  for (let index = 0; index < MAX_REMOVALS + 5; index++) {
    kept = withRemoval(kept, removal(`r${index}`));
  }
  assertEquals(kept.length, MAX_REMOVALS);
  assertEquals(kept[0]?.id, `r${MAX_REMOVALS + 4}`);
  const big = withRemoval([removal("old", 300), removal("older", 300)], removal("new", 300));
  assert(JSON.stringify(big).length <= 60_000);
  assertEquals(big[0]?.id, "new");
  assertEquals(listing(removal("a", 3)).boards, 3);
});

Deno.test("removals: stored values are read defensively", () => {
  assertEquals(readRemovals(JSON.stringify([removal("a")])).map((item) => item.id), ["a"]);
  for (
    const bad of [undefined, 7, "not json", "{}", JSON.stringify([{ id: 1 }]), "x".repeat(70_000)]
  ) {
    assertEquals(readRemovals(bad), []);
  }
  assertEquals(
    removalsKey("01JB8Q00000000000000000VLT"),
    "removedEntries.v01jb8q00000000000000000vlt",
  );
});

Deno.test("subtreeOf: a starred board keeps its star for the restore; an unstarred one says nothing", () => {
  const starred: TreeEntry = { ...entry("1@1", "board", null), starred: true };
  assertEquals(subtreeOf([starred], "1@1")?.[0]?.starred, true);
  const plain = subtreeOf([entry("1@1", "board", null)], "1@1")?.[0];
  assert(plain !== undefined && !Object.hasOwn(plain, "starred"));
});

Deno.test("readRemovals: a removal with a malformed entry is dropped on its own", () => {
  const good = removal("good");
  const kept = present(good.entries[0], "the kept entry");
  const bad: unknown[] = [
    { ...removal("kind"), entries: [{ ...kept, kind: "folder" }] },
    { ...removal("key"), entries: [{ ...kept, key: "../x" }] },
    { ...removal("tone"), entries: [{ ...kept, icon: "rocket", tone: "Blue!" }] },
    { ...removal("extra"), extra: true },
    { ...removal("many"), entries: Array(MAX_REMOVAL_ENTRIES + 1).fill(kept) },
    { ...removal("time"), removedAt: 7 },
  ];
  const read = readRemovals(JSON.stringify([...bad, good]));
  assertEquals(read.map((item) => item.id), ["good"]);
  const styled = {
    ...removal("styled"),
    entries: [{ ...kept, icon: "ms:rocket", tone: "blue", starred: true }],
  };
  assertEquals(readRemovals(JSON.stringify([styled])), [styled]);
});

Deno.test("readRemovals: hostile: prototype names and odd values never become removals", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const smuggled = JSON.parse(`[{"${word}": 1, "id": "a"}]`);
      assertEquals(readRemovals(JSON.stringify(smuggled)), [], word);
      const named = { ...removal(word), name: word };
      // A removal named after a prototype member is plain text and is kept.
      assertEquals(readRemovals(JSON.stringify([named])).length, 1, word);
    }
    const odd = VALUE_EDGES.filter((value) => typeof value !== "bigint");
    assertEquals(readRemovals(JSON.stringify(odd)), []);
  });
});

Deno.test("listing: names the boards a removal took by document, for board link cards", () => {
  const taken = subtreeOf(TREE, "1@1");
  assert(taken !== null);
  const listed = listing({ ...removal("r1"), entries: taken });
  assertEquals(listed.boards, 2);
  assertEquals(listed.documents, ["01JB8Q00000000000000000BRD", "01JB8Q00000000000000000BRD"]);
  assertEquals(Object.hasOwn(listed, "entries"), false, "the entries stay in the core");
  // A kept entry with no document, or one an older build wrote in another form, is left out.
  const odd = listing({
    ...removal("r2"),
    entries: [
      { key: "1@9", kind: "board", name: "a", parent: null, documentId: null },
      { key: "2@9", kind: "board", name: "b", parent: null, documentId: "__proto__" },
      { key: "3@9", kind: "project", name: "c", parent: null, documentId: null },
    ],
  });
  assertEquals([odd.boards, odd.documents], [2, []]);
});
