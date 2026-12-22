/**
 * A bucketed map root (#1668, #2008, ADR-0414 §2, ADR-0438): a key lands in the bucket its prefix
 * names (`<n>-<id>`) or hashes to, so a row's cells share one bucket, and the count is recorded in
 * the envelope when the document is made; a plan reads and writes it as one root, each bucket is
 * capped at its type's `bucketKeys`, a read touches only the buckets of the keys it reads, its edits invert,
 * replicas that write two cells of one row both keep theirs, a recorded count of no form falls
 * back to the declared one, and joining refuses a root of no bucket count.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { number, text, union } from "@notorious/validation";
import {
  applyContentEdits,
  ContentEditError,
  contentPlainValue,
  type ContentTypePart,
  contentTypeProblem,
  CrdtDocument,
  createContentDocument,
  planDocumentOf,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import {
  bucketCount,
  bucketHash,
  bucketMap,
  bucketNumber,
  bucketPrefix,
} from "../src/content/contentRoots.ts";

const SHEET: ContentTypePart = {
  type: "bucketSheet",
  roots: {
    cells: {
      kind: "buckets",
      value: union([text({ max: 100 }), number({ min: -1e9, max: 1e9 })]),
      maxKeys: 50,
      buckets: 8,
      bucketKeys: 25,
    },
  },
  limits: { maxEdits: 100, maxValueLength: 1_000 },
  create: () => [],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [],
};

/**
 * Sets `key` of the cells to `value` in `document`, committed.
 */
function set(document: CrdtDocument, key: string, value: unknown) {
  const inverse = applyContentEdits(document, SHEET, [{
    operation: "set",
    root: "cells",
    key,
    value,
  }]);
  document.commit("test");
  return inverse;
}

Deno.test("buckets: a row's cells share the bucket its id hashes to, and read as one root", () => {
  const document = createContentDocument(SHEET, 1);
  set(document, "r1.a", "one");
  set(document, "r1.b", 2);
  set(document, "r2.a", "three");
  const loro = loroOf(document);
  const bucket = bucketHash("r1") % 8;
  assertEquals(bucketMap(loro, "cells", bucket).get("r1.a"), "one");
  assertEquals(bucketMap(loro, "cells", bucket).get("r1.b"), 2);
  assertEquals(loro.getMap("cells").size, 0);
  const view = planDocumentOf(document, SHEET);
  assertEquals(view.get("cells", "r1.b"), 2);
  assertEquals(view.size("cells"), 3);
  assertEquals(view.page("cells", 0, 10).map((entry) => entry.key), ["r1.a", "r1.b", "r2.a"]);
  assertEquals(contentPlainValue(document, SHEET), {
    cells: { "r1.a": "one", "r1.b": 2, "r2.a": "three" },
  });
});

Deno.test("buckets: the count is recorded when the document is made, and a key's bucket never moves", () => {
  const document = createContentDocument(SHEET, 1);
  const loro = loroOf(document);
  assertEquals(loro.getMap("meta").get("b.cells"), 8);
  // A later build that declares another count still reads the recorded one.
  const wider = {
    ...SHEET.roots["cells"],
    kind: "buckets" as const,
    value: text({ max: 100 }),
    maxKeys: 50,
    buckets: 64,
    bucketKeys: 25,
  };
  assertEquals(bucketCount(loro, "cells", wider), 8);
  for (const forged of [0, 500_000, "8", -1, 1.5]) {
    loro.getMap("meta").set("b.cells", forged);
    assertEquals(bucketCount(loro, "cells", wider), 64, String(forged));
  }
});

Deno.test("buckets: an edit inverts, and one bucket holds its type's bucketKeys", () => {
  const document = createContentDocument(SHEET, 1);
  const inverse = set(document, "r1.a", "one");
  assertEquals(inverse, [{ operation: "set", root: "cells", key: "r1.a", value: null }]);
  applyContentEdits(document, SHEET, inverse);
  assertEquals(planDocumentOf(document, SHEET).size("cells"), 0);
  // Every key of one row shares its bucket, which holds 25.
  applyContentEdits(
    document,
    SHEET,
    Array.from({ length: 25 }, (_, index) => ({
      operation: "set",
      root: "cells",
      key: `r1.c${index}`,
      value: "x",
    })),
  );
  const error = assertThrows(() => set(document, "r1.over", "over"), ContentEditError);
  assertEquals(error.reason, "too_large");
  // A key already there may still change, and another row's bucket still takes keys.
  set(document, "r1.c0", "changed");
  assertEquals(planDocumentOf(document, SHEET).get("cells", "r1.c0"), "changed");
  if (bucketHash("r2") % 8 !== bucketHash("r1") % 8) set(document, "r2.a", "elsewhere");
});

Deno.test("buckets: two writers of two cells of one row both keep theirs", () => {
  const first = createContentDocument(SHEET, 1);
  const second = CrdtDocument.create();
  second.import(first.exportSince(null));
  set(first, "r1.a", "from first");
  set(second, "r1.b", "from second");
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  assertEquals(contentPlainValue(first, SHEET), contentPlainValue(second, SHEET));
  assertEquals(contentPlainValue(first, SHEET)["cells"], {
    "r1.a": "from first",
    "r1.b": "from second",
  });
});

Deno.test("buckets: prototype words, keys with no dot and hostile values are ordinary or refused", () => {
  const document = createContentDocument(SHEET, 1);
  for (const word of PROTOTYPE_WORDS) set(document, `${word}.a`, word.slice(0, 100));
  set(document, "nodot", "whole key");
  assertEquals(bucketPrefix("nodot"), "nodot");
  assertEquals(planDocumentOf(document, SHEET).get("cells", "nodot"), "whole key");
  assertEquals(planDocumentOf(document, SHEET).get("cells", "__proto__.a"), "__proto__");
  const hostile: readonly unknown[] = [{ nested: true }, "x".repeat(101), Number.NaN, ["a"]];
  for (const value of hostile) {
    assertThrows(() => set(document, "r1.a", value), ContentEditError);
  }
  assertThrows(
    () =>
      applyContentEdits(document, SHEET, [{
        operation: "text",
        root: "cells",
        changes: [{ insert: "x" }],
      }]),
    ContentEditError,
  );
});

Deno.test("buckets: joining refuses no count, too many buckets and no schema", () => {
  // Each root breaks one bound: the bucket count, the keys a bucket holds, the schema, the cap.
  const cases: readonly [unknown, string][] = [
    [
      { kind: "buckets", value: text({ max: 10 }), maxKeys: 10, buckets: 0, bucketKeys: 5 },
      "too many buckets",
    ],
    [
      { kind: "buckets", value: text({ max: 10 }), maxKeys: 10, buckets: 100_001, bucketKeys: 5 },
      "too many buckets",
    ],
    [{ kind: "buckets", value: text({ max: 10 }), maxKeys: 10, bucketKeys: 5 }, "too many buckets"],
    [{ kind: "buckets", value: text({ max: 10 }), maxKeys: 10, buckets: 4 }, "buckets unbounded"],
    [
      { kind: "buckets", value: text({ max: 10 }), maxKeys: 10, buckets: 4, bucketKeys: 0 },
      "buckets unbounded",
    ],
    [{ kind: "buckets", value: "schema", maxKeys: 10, buckets: 4, bucketKeys: 5 }, "no schema"],
    [
      { kind: "buckets", value: text({ max: 10 }), maxKeys: 2_000_000, buckets: 4, bucketKeys: 5 },
      "unbounded",
    ],
  ];
  for (const [root, words] of cases) {
    const part: ContentTypePart = { ...SHEET, type: "bucketBad" };
    Reflect.set(part, "roots", { cells: root });
    const problem = contentTypeProblem("tables", part);
    assert(problem !== null && problem.includes(words), `${String(problem)} for ${words}`);
  }
});

Deno.test("buckets: a key whose prefix starts with a number lands in that bucket, any other is hashed", () => {
  assertEquals(bucketNumber("7-abc", 8), 7);
  assertEquals(bucketNumber("15-abc", 8), 7);
  assertEquals(bucketNumber("abc", 8), bucketHash("abc") % 8);
  // A number with no dash, too many digits or a sign is hashed like any other prefix.
  for (const prefix of ["7", "1234567-a", "-7-a", "+7-a", "７-a"]) {
    assertEquals(bucketNumber(prefix, 8), bucketHash(prefix) % 8, prefix);
  }
  const document = createContentDocument(SHEET, 1);
  set(document, "3-row.a", "three");
  set(document, "3-other.b", "shares it");
  const loro = loroOf(document);
  assertEquals(bucketMap(loro, "cells", 3).size, 2);
  assertEquals(planDocumentOf(document, SHEET).get("cells", "3-other.b"), "shares it");
});

Deno.test("buckets: a read touches only the buckets of the keys it reads", () => {
  const document = createContentDocument(SHEET, 1);
  for (let row = 0; row < 8; row++) set(document, `${row}-r.a`, `row ${row}`);
  const fresh = CrdtDocument.create();
  fresh.import(document.exportSince(null));
  const view = planDocumentOf(fresh, SHEET);
  assertEquals(view.get("cells", "2-r.a"), "row 2");
  assertEquals(view.get("cells", "5-r.a"), "row 5");
  assertEquals(view.get("cells", "5-missing.a"), undefined);
});
