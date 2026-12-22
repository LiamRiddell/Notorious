/**
 * A content document and the generic edit set (#1662, ADR-0406 §3): the envelope with its
 * grow-only version keys, a type's roots read through a `PlanDocument`, each edit checked and
 * applied with its inverse, a plan applied whole or not at all, and the plain value its readers
 * see. Hostile edits (other forms, reserved roots, values that are not plain data, child
 * containers, oversized and out-of-range input) are refused by name with the document untouched.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  applyContentEdits,
  checkContentEdits,
  type ContentEdit,
  ContentEditError,
  contentPlainValue,
  type ContentTypePart,
  contentTypeProblem,
  contentVersion,
  contentVersions,
  CrdtDocument,
  createContentDocument,
  isPlainValue,
  markContentVersion,
  planDocumentOf,
} from "../module.ts";
import { fieldsOf, text } from "@notorious/validation";

const ITEM = fieldsOf({ label: text({ max: 50 }) });

const CARDS: ContentTypePart = {
  type: "modelCards",
  roots: {
    title: { kind: "text", maxLength: 40 },
    cells: { kind: "map", value: text({ max: 20 }), maxKeys: 3 },
    files: { kind: "pointers", maxKeys: 5 },
    items: { kind: "list", item: ITEM, maxItems: 4 },
    outline: { kind: "tree", item: ITEM, maxItems: 10 },
  },
  limits: { maxEdits: 20, maxValueLength: 200 },
  create: () => [{ operation: "text", root: "title", changes: [{ insert: "Cards" }] }],
  summary: (document) => document.text("title"),
  searchText: (document) => document.text("title"),
  writers: { markdown: (document) => `# ${document.text("title")}` },
  steps: [],
};

const ASSET = "01JB8Q6Z3V4K5M6N7P8Q9R0S1T";

/**
 * A fresh document of the fixture at version 1.
 */
function fresh(): CrdtDocument {
  return createContentDocument(CARDS, 1);
}

/**
 * The reason `run` was refused with.
 */
function refusedWith(run: () => unknown): string {
  const error = assertThrows(run, ContentEditError);
  return error.reason;
}

Deno.test("content document: a new document holds the envelope, version 1 and what create made", () => {
  const document = fresh();
  assertEquals(contentVersion(document), 1);
  assertEquals(planDocumentOf(document, CARDS).text("title"), "Cards");
  assertEquals(planDocumentOf(document, CARDS).version, 1);
});

Deno.test("content document: version keys only grow, and a merge keeps the highest", () => {
  const one = fresh();
  const two = CrdtDocument.create();
  two.import(one.exportSince(null));
  markContentVersion(one, 2);
  one.commit("content.step:modelCards:1->2");
  markContentVersion(two, 3);
  two.commit("content.step:modelCards:2->3");
  one.import(two.exportSince(null));
  two.import(one.exportSince(null));
  // One LWW key went backward on a merge (the review's V2); grow-only keys cannot.
  assertEquals(contentVersions(one), [1, 2, 3]);
  assertEquals(contentVersion(one), 3);
  assertEquals(contentVersion(two), 3);
});

Deno.test("content document: each kind of root takes its edits and gives the inverse", () => {
  const document = fresh();
  const edits: ContentEdit[] = [
    { operation: "set", root: "cells", key: "r1.c1", value: "hello" },
    { operation: "set", root: "files", key: "r1.photo", value: { asset: ASSET } },
    { operation: "set", root: "items", key: "a", value: { label: "A" } },
    { operation: "set", root: "items", key: "b", value: { label: "B" } },
    { operation: "move", root: "items", key: "b", index: 0 },
    { operation: "set", root: "outline", key: "top", value: { label: "Top" } },
    { operation: "set", root: "outline", key: "child", value: { label: "Child" }, parent: "top" },
    { operation: "text", root: "title", changes: [{ retain: 5 }, { insert: " \u{1F600}" }] },
  ];
  const before = contentPlainValue(document, CARDS);
  const inverse = applyContentEdits(document, CARDS, edits);
  const view = planDocumentOf(document, CARDS);
  assertEquals(view.get("cells", "r1.c1"), "hello");
  assertEquals(view.page("items", 0, 10).map((entry) => entry.key), ["b", "a"]);
  assertEquals(view.page("outline", 0, 10).map((entry) => [entry.key, entry.parent]), [
    ["top", null],
    ["child", "top"],
  ]);
  assertEquals(view.text("title"), "Cards \u{1F600}");
  applyContentEdits(document, CARDS, inverse);
  assertEquals(contentPlainValue(document, CARDS), before);
});

Deno.test("content document: a removed item comes back to its place on undo", () => {
  const document = fresh();
  applyContentEdits(
    document,
    CARDS,
    ["a", "b", "c"].map((key) => ({
      operation: "set",
      root: "items",
      key,
      value: { label: key },
    })),
  );
  const inverse = applyContentEdits(document, CARDS, [
    { operation: "set", root: "items", key: "b", value: null },
  ]);
  assertEquals(planDocumentOf(document, CARDS).size("items"), 2);
  applyContentEdits(document, CARDS, inverse);
  assertEquals(planDocumentOf(document, CARDS).page("items", 0, 9).map((entry) => entry.key), [
    "a",
    "b",
    "c",
  ]);
});

Deno.test("content document: a plan applies whole or not at all", () => {
  const document = fresh();
  const before = document.version();
  const reason = refusedWith(() =>
    applyContentEdits(document, CARDS, [
      { operation: "set", root: "cells", key: "k", value: "fine" },
      { operation: "move", root: "items", key: "nobody", index: 0 },
    ])
  );
  assertEquals(reason, "missing_item");
  assertEquals(planDocumentOf(document, CARDS).get("cells", "k"), undefined);
  assert(!document.changedSince(before) || planDocumentOf(document, CARDS).size("cells") === 0);
});

Deno.test("content document: hostile edits are refused by name, the document untouched", () => {
  // Each case is one edit and the reason it is refused with.
  const document = fresh();
  const cases: readonly [unknown, string][] = [
    [{ operation: "set", root: "meta", key: "core", value: 9 }, "header_field"],
    [{ operation: "set", root: "box", key: "x", value: "1" }, "header_field"],
    [{ operation: "set", root: "elsewhere", key: "x", value: "1" }, "undeclared_root"],
    [{ operation: "set", root: "cells", key: "x", value: 12 }, "outside_schema"],
    [{ operation: "set", root: "cells", key: "x", value: "y".repeat(21) }, "outside_schema"],
    [
      { operation: "set", root: "files", key: "x", value: { asset: "../../etc" } },
      "outside_schema",
    ],
    [{ operation: "setContainer", root: "cells", key: "x", kind: "Map" }, "not_plain"],
    [{ operation: "set", root: "cells", key: "x", value: "y", container: "Map" }, "not_plain"],
    [{ operation: "set", root: "cells", key: "x", value: new Date() }, "not_plain"],
    [{ operation: "set", root: "cells", key: "x", value: () => 1 }, "not_plain"],
    [{ operation: "set", root: "cells", key: "", value: "y" }, "bad_edit"],
    [{ operation: "set", root: "cells", key: "k".repeat(300), value: "y" }, "bad_edit"],
    [{ operation: "text", root: "cells", changes: [] }, "wrong_root"],
    [{ operation: "set", root: "title", key: "x", value: "y" }, "wrong_root"],
    [{ operation: "move", root: "cells", key: "x", index: 0 }, "wrong_root"],
    [{ operation: "text", root: "title", changes: [{ retain: -1 }] }, "bad_edit"],
    [{ operation: "text", root: "title", changes: [{ retain: 99 }] }, "bad_edit"],
    [{ operation: "text", root: "title", changes: [{ insert: "x".repeat(50) }] }, "too_large"],
    [{ operation: "set", root: "items", key: "a", value: { label: "A" }, parent: "p" }, "bad_edit"],
    [{ operation: "move", root: "items", key: "a", index: -1 }, "bad_edit"],
    [{ operation: "set", root: "outline", key: "a", value: { label: "A" }, parent: 7 }, "bad_edit"],
    [{ operation: "move", root: "outline", key: "a", index: 0, parent: {} }, "bad_edit"],
    ["set", "bad_edit"],
  ];
  const before = contentPlainValue(document, CARDS);
  for (const [edit, reason] of cases) {
    assertEquals(
      refusedWith(() => applyContentEdits(document, CARDS, [edit])),
      reason,
      JSON.stringify(edit),
    );
  }
  assertEquals(contentPlainValue(document, CARDS), before);
});

Deno.test("content document: prototype words are ordinary keys and never roots", () => {
  const document = fresh();
  for (const word of PROTOTYPE_WORDS) {
    const reason = refusedWith(() =>
      applyContentEdits(document, CARDS, [{ operation: "set", root: word, key: "k", value: "v" }])
    );
    assert(reason === "undeclared_root" || reason === "header_field", word);
  }
  applyContentEdits(document, CARDS, [{
    operation: "set",
    root: "cells",
    key: "__proto__",
    value: "v",
  }]);
  assertEquals(planDocumentOf(document, CARDS).get("cells", "__proto__"), "v");
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("content document: a root's limits are kept", () => {
  // The cells root holds at most three keys, and a plan at most twenty edits.
  const document = fresh();
  applyContentEdits(
    document,
    CARDS,
    ["a", "b", "c"].map((key) => ({
      operation: "set",
      root: "cells",
      key,
      value: key,
    })),
  );
  assertEquals(
    refusedWith(() =>
      applyContentEdits(document, CARDS, [{
        operation: "set",
        root: "cells",
        key: "d",
        value: "d",
      }])
    ),
    "too_large",
  );
  const many = Array.from({ length: 21 }, (_, index) => ({
    operation: "set",
    root: "cells",
    key: "a",
    value: String(index),
  }));
  assert(checkContentEdits(many, CARDS) instanceof ContentEditError);
});

Deno.test("content document: a tree refuses a move that puts an item inside itself", () => {
  const document = fresh();
  applyContentEdits(document, CARDS, [
    { operation: "set", root: "outline", key: "a", value: { label: "a" } },
    { operation: "set", root: "outline", key: "b", value: { label: "b" }, parent: "a" },
  ]);
  assertEquals(
    refusedWith(() =>
      applyContentEdits(document, CARDS, [{
        operation: "move",
        root: "outline",
        key: "a",
        index: 0,
        parent: "b",
      }])
    ),
    "bad_edit",
  );
});

Deno.test("content document: concurrent moves that make a cycle read at the top on every replica", () => {
  // Two replicas each put one item under the other, then merge.
  const one = fresh();
  applyContentEdits(one, CARDS, [
    { operation: "set", root: "outline", key: "a", value: { label: "a" } },
    { operation: "set", root: "outline", key: "b", value: { label: "b" } },
  ]);
  one.commit("items");
  const two = CrdtDocument.create();
  two.import(one.exportSince(null));
  applyContentEdits(one, CARDS, [{
    operation: "move",
    root: "outline",
    key: "a",
    index: 0,
    parent: "b",
  }]);
  one.commit("move");
  applyContentEdits(two, CARDS, [{
    operation: "move",
    root: "outline",
    key: "b",
    index: 0,
    parent: "a",
  }]);
  two.commit("move");
  one.import(two.exportSince(null));
  two.import(one.exportSince(null));
  const read = (document: CrdtDocument) => planDocumentOf(document, CARDS).page("outline", 0, 9);
  assertEquals(read(one), read(two));
  assertEquals(read(one).length, 2);
});

Deno.test("content document: two devices making one item by id make it once", () => {
  const one = fresh();
  const two = CrdtDocument.create();
  two.import(one.exportSince(null));
  const make: ContentEdit[] = [{
    operation: "set",
    root: "items",
    key: "step.1.a",
    value: { label: "A" },
  }];
  applyContentEdits(one, CARDS, make);
  one.commit("step");
  applyContentEdits(two, CARDS, make);
  two.commit("step");
  one.import(two.exportSince(null));
  two.import(one.exportSince(null));
  assertEquals(planDocumentOf(one, CARDS).size("items"), 1);
  assertEquals(
    planDocumentOf(one, CARDS).page("items", 0, 9),
    planDocumentOf(two, CARDS).page("items", 0, 9),
  );
});

Deno.test("content document: two writers of two fields both keep theirs", () => {
  const one = fresh();
  const two = CrdtDocument.create();
  two.import(one.exportSince(null));
  applyContentEdits(one, CARDS, [{ operation: "set", root: "cells", key: "r1.c1", value: "one" }]);
  one.commit("one");
  applyContentEdits(two, CARDS, [{ operation: "set", root: "cells", key: "r1.c2", value: "two" }]);
  two.commit("two");
  one.import(two.exportSince(null));
  assertEquals(contentPlainValue(one, CARDS)["cells"], { "r1.c1": "one", "r1.c2": "two" });
});

Deno.test("content document: plain values are JSON and nothing else", () => {
  assert(isPlainValue({ a: [1, "b", null, true, { c: 2 }] }));
  assert(!isPlainValue(Number.NaN));
  assert(!isPlainValue(new Map()));
  assert(!isPlainValue(new Uint8Array(2)));
  assert(!isPlainValue({ [Symbol("x")]: 1 }));
  const deep: Record<string, unknown> = {};
  let level = deep;
  for (let index = 0; index < 40; index += 1) {
    const next: Record<string, unknown> = {};
    level["x"] = next;
    level = next;
  }
  assert(!isPlainValue(deep));
  const cycle: Record<string, unknown> = {};
  cycle["self"] = cycle;
  assert(!isPlainValue(cycle));
});

Deno.test("content type: join refuses a reserved root, an unknown root kind and no limits", () => {
  // Each part differs from the fixture in one way, and is refused for it.
  const reserved: ContentTypePart = {
    ...CARDS,
    type: "reservedRoots",
    roots: { meta: { kind: "text", maxLength: 1 } },
  };
  assert(contentTypeProblem("tables", reserved)?.includes("core's meta"));
  const header: ContentTypePart = {
    ...CARDS,
    type: "headerRoots",
    roots: { box: { kind: "text", maxLength: 1 } },
  };
  assert(contentTypeProblem("tables", header) !== null);
  const badKind: ContentTypePart = {
    ...CARDS,
    type: "badKind",
    roots: JSON.parse('{"x":{"kind":"container","maxLength":1}}'),
  };
  assert(contentTypeProblem("tables", badKind)?.includes("kind"));
  const unbounded: ContentTypePart = {
    ...CARDS,
    type: "unbounded",
    roots: { x: { kind: "text", maxLength: 0 } },
  };
  assert(contentTypeProblem("tables", unbounded)?.includes("unbounded"));
  const badName: ContentTypePart = { ...CARDS, type: "__proto__" };
  assert(contentTypeProblem("tables", badName)?.includes("no form"));
  const twoSteps: ContentTypePart = {
    ...CARDS,
    type: "twoSteps",
    steps: [{ from: 1, describe: "a", migrate: () => [] }, {
      from: 1,
      describe: "b",
      migrate: () => [],
    }],
  };
  assert(contentTypeProblem("tables", twoSteps)?.includes("two steps"));
  assertEquals(contentTypeProblem("tables", CARDS), null);
});

Deno.test("content type: plans are functions under dotted names, at most sixty-four, or the part is refused", () => {
  // A part with a plan of a dotted name joins; each refusal below differs in one way.
  const plan = () => [];
  const planned: ContentTypePart = { ...CARDS, type: "plannedA", plans: { "row.add": plan } };
  assertEquals(contentTypeProblem("tables", planned), null);
  const refused: Record<string, unknown>[] = [
    { "Row.add": plan },
    { "row add": plan },
    { "": plan },
    { "row.": plan },
    { "a.b.c.d.e": plan },
    JSON.parse('{"__proto__": 0}'),
    { [`a${"x".repeat(40)}`]: plan },
    { "row.add": "not a function" },
    { "row.add": null },
    Object.fromEntries(Array.from({ length: 65 }, (_, at) => [`plan${at}`, plan])),
  ];
  for (const plans of refused) {
    const part = { ...CARDS, type: "plannedB", plans: Object.assign(Object.create(null), plans) };
    assert(
      contentTypeProblem("tables", part) !== null,
      JSON.stringify(Object.keys(plans)).slice(0, 60),
    );
  }
  const notAnObject: ContentTypePart = { ...CARDS, type: "plannedC", plans: JSON.parse("[1]") };
  assert(contentTypeProblem("tables", notAnObject) !== null);
});
