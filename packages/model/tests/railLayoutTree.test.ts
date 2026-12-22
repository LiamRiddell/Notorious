/**
 * @module
 * The rail's pinned tools and their order in the vault tree (ADR-0465): set whole and read back;
 * none until one is written, and reading makes no change; a list that does not read refused by
 * name; a value of a later version never written over; a damaged value read as damaged and
 * replaced by the next change; two devices setting it at once settling on one list, the same on
 * both; and hostile ids (prototype words, look-alikes, oversized lists) refused or kept as plain
 * text.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { MAX_PINNED_TOOLS } from "@notorious/protocol";
import type { Value } from "loro-crdt";
import { CrdtDocument, TreeError, VaultTree } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A second device's copy of `tree`.
 */
function replicaOf(tree: VaultTree): VaultTree {
  tree.commit();
  const document = CrdtDocument.create();
  document.import(tree.document.exportSince(null));
  return new VaultTree(document);
}

/**
 * Two devices sending each other everything they hold.
 */
function exchange(first: VaultTree, second: VaultTree): void {
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
}

/**
 * The problem a tree edit was refused with.
 */
function problemOf(edit: () => void): string {
  return assertThrows(edit, TreeError).problem;
}

/**
 * Writes `value` straight under `settings.railLayout`, as another build or a hand edit would.
 */
function plant(tree: VaultTree, value: Value): void {
  loroOf(tree.document).getMap("settings").set("railLayout", value);
}

Deno.test("rail layout: a vault with none reads as none, and reading makes no change", () => {
  const tree = new VaultTree();
  const before = tree.document.exportSince(null);
  assertEquals(tree.railLayout(), { state: "none" });
  assertEquals(tree.document.exportSince(null), before);
});

Deno.test("rail layout: a list set is read back in its order", () => {
  const tree = new VaultTree();
  tree.setRailLayout(["select", "text", "sticky"]);
  assertEquals(tree.railLayout(), { state: "layout", pinned: ["select", "text", "sticky"] });
  tree.setRailLayout(["select", "sticky"]);
  assertEquals(tree.railLayout(), { state: "layout", pinned: ["select", "sticky"] });
});

Deno.test("rail layout: a list is kept by another device that imports the tree", () => {
  const tree = new VaultTree();
  tree.setRailLayout(["select", "pen", "frame"]);
  assertEquals(replicaOf(tree).railLayout(), {
    state: "layout",
    pinned: ["select", "pen", "frame"],
  });
});

Deno.test("rail layout: an empty list is a layout, not none", () => {
  const tree = new VaultTree();
  tree.setRailLayout([]);
  assertEquals(tree.railLayout(), { state: "layout", pinned: [] });
});

Deno.test("rail layout: a repeated id, an id out of form and a list over the cap are refused", () => {
  const tree = new VaultTree();
  assertEquals(problemOf(() => tree.setRailLayout(["select", "select"])), "bad_layout");
  assertEquals(problemOf(() => tree.setRailLayout(["1select"])), "bad_layout");
  assertEquals(problemOf(() => tree.setRailLayout(["sel ect"])), "bad_layout");
  assertEquals(problemOf(() => tree.setRailLayout(["a".repeat(65)])), "bad_layout");
  const many = Array.from({ length: MAX_PINNED_TOOLS + 1 }, (_, at) => `tool${at}`);
  assertEquals(problemOf(() => tree.setRailLayout(many)), "bad_layout");
  assertEquals(tree.railLayout(), { state: "none" });
});

Deno.test("rail layout: exactly the cap is kept", () => {
  const tree = new VaultTree();
  const full = Array.from({ length: MAX_PINNED_TOOLS }, (_, at) => `tool${at}`);
  tree.setRailLayout(full);
  assertEquals(tree.railLayout(), { state: "layout", pinned: full });
});

Deno.test("rail layout: prototype words and look-alike letters are refused or plain text", () => {
  const tree = new VaultTree();
  for (const hostile of ["__proto__", "_constructor", "sеlect", "select​", "<script>", ""]) {
    assertEquals(problemOf(() => tree.setRailLayout([hostile])), "bad_layout", hostile);
  }
  // A word of the prototype that fits the form is an ordinary id in a list, never a key.
  tree.setRailLayout(["constructor", "prototype", "tostring"]);
  assertEquals(tree.railLayout(), {
    state: "layout",
    pinned: ["constructor", "prototype", "tostring"],
  });
  assert(Object.getPrototypeOf({}) === Object.prototype);
  assertEquals(Reflect.get({}, "pinned"), undefined);
});

Deno.test("rail layout: a value that is not a list or an object reads as damaged", () => {
  const tree = new VaultTree();
  for (
    const damaged of [
      "a string",
      42,
      true,
      [],
      ["select"],
      {},
      { version: 1 },
      { version: 1, pinned: "select" },
      { version: 1, pinned: [1, 2] },
      { version: 1, pinned: ["select", "select"].concat(["__proto__"]) },
      { version: 0, pinned: [] },
      { version: 1.5, pinned: [] },
      { version: "1", pinned: [] },
      { version: 1, pinned: Array.from({ length: 51 }, (_, at) => `tool${at}`) },
    ]
  ) {
    plant(tree, damaged);
    assertEquals(tree.railLayout().state, "damaged", JSON.stringify(damaged));
  }
});

Deno.test("rail layout: a damaged value is replaced by the next change", () => {
  const tree = new VaultTree();
  plant(tree, { version: 1, pinned: "select" });
  tree.setRailLayout(["select", "text"]);
  assertEquals(tree.railLayout(), { state: "layout", pinned: ["select", "text"] });
});

Deno.test("rail layout: a value of a later version is read as newer and never written over", () => {
  const tree = new VaultTree();
  const later = { version: 2, pinned: ["select", "future"], extra: { a: 1 } };
  plant(tree, later);
  assertEquals(tree.railLayout(), { state: "newer" });
  assertEquals(problemOf(() => tree.setRailLayout(["select"])), "newer_layout");
  assertEquals(loroOf(tree.document).getMap("settings").get("railLayout"), later);
});

Deno.test("rail layout: two devices setting it at once settle on one list, the same on both", () => {
  const first = new VaultTree();
  first.setRailLayout(["select", "text"]);
  const second = replicaOf(first);
  first.setRailLayout(["select", "pen", "text"]);
  second.setRailLayout(["select", "frame", "text"]);
  exchange(first, second);
  const settled = first.railLayout();
  assertEquals(settled.state, "layout");
  assertEquals(second.railLayout(), settled);
  // Never a mixture of the two: it is one of the lists written.
  assert(
    JSON.stringify(settled).includes('"pen"') !== JSON.stringify(settled).includes('"frame"'),
  );
});

Deno.test("rail layout: three devices in any order of exchange agree", () => {
  const base = new VaultTree();
  base.setRailLayout(["select"]);
  const second = replicaOf(base);
  const third = replicaOf(base);
  base.setRailLayout(["select", "text"]);
  second.setRailLayout(["select", "pen"]);
  third.setRailLayout(["select", "frame"]);
  exchange(base, second);
  exchange(second, third);
  exchange(third, base);
  exchange(base, second);
  assertEquals(second.railLayout(), base.railLayout());
  assertEquals(third.railLayout(), base.railLayout());
});

Deno.test("rail layout: setting the same list again is a layout still, with the retention untouched", () => {
  const tree = new VaultTree();
  tree.setRetention("90d");
  tree.setRailLayout(["select"]);
  tree.setRailLayout(["select"]);
  assertEquals(tree.retention(), "90d");
  assertEquals(tree.railLayout(), { state: "layout", pinned: ["select"] });
});
