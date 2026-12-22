/**
 * The content actor (#1662, ADR-0406 §3, ADR-0408 §2): a plugin's plan writes only a type it owns,
 * never a header field, a value outside its schema or a child container; a device whose plugin is
 * below the vault's floor writes nothing and opens nothing for editing, for a person and an agent
 * alike, with the update words; an undo across a migration step is refused by name; and replicas
 * that plan, undo and sync converge.
 */
import { assert, assertEquals } from "@std/assert";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { AGENT, type ContentKit, contentKit, FIXTURE_CARDS, PERSON } from "#content-document";
import { contentPlainValue, type ContentTypePart, contentVersion } from "@notorious/model";
import { ContentActor, MAX_CONTENT_UNDO, updateRequiredMessage } from "../module.ts";

const KIT: ContentKit = contentKit("timers", FIXTURE_CARDS);

/**
 * The reason an outcome was refused with, or "ok".
 */
function reasonOf(outcome: ReturnType<ContentKit["plan"]>): string {
  return outcome.ok ? "ok" : outcome.error.reason;
}

Deno.test("content actor: the owner's plan applies, and the actor keeps its undo", () => {
  const replica = KIT.replica();
  const done = KIT.plan(replica, "timers", () => [
    { operation: "set", root: "cells", key: "r1.c1", value: "hello" },
  ]);
  assertEquals(reasonOf(done), "ok");
  assertEquals(replica.actor.undoDepth(PERSON), 1);
  assertEquals(reasonOf(KIT.undo(replica)), "ok");
  assertEquals(contentPlainValue(replica.document, FIXTURE_CARDS)["cells"], {});
});

Deno.test("content actor: another plugin's plan is refused by name, the document untouched", () => {
  const replica = KIT.replica();
  const before = contentPlainValue(replica.document, FIXTURE_CARDS);
  const write = () => [{ operation: "set", root: "cells", key: "x", value: "y" }];
  assertEquals(reasonOf(KIT.plan(replica, "tables", write)), "not_owner");
  assertEquals(reasonOf(KIT.plan(replica, null, write)), "not_owner");
  assertEquals(reasonOf(KIT.plan(replica, "__proto__", write)), "not_owner");
  assertEquals(contentPlainValue(replica.document, FIXTURE_CARDS), before);
});

Deno.test("content actor: a header field, a schema breach and a child container are refused", () => {
  const replica = KIT.replica();
  const before = contentPlainValue(replica.document, FIXTURE_CARDS);
  const plans: readonly [unknown, string][] = [
    [[{ operation: "set", root: "kind", key: "kind", value: "sticky" }], "header_field"],
    [[{ operation: "set", root: "meta", key: "v.999", value: true }], "header_field"],
    [[{ operation: "set", root: "cells", key: "x", value: 42 }], "outside_schema"],
    [[{ operation: "setContainer", root: "cells", key: "x", container: "LoroMap" }], "not_plain"],
    ["not a list", "bad_edit"],
  ];
  for (const [edits, reason] of plans) {
    assertEquals(reasonOf(KIT.plan(replica, "timers", () => edits)), reason, JSON.stringify(edits));
  }
  assertEquals(contentPlainValue(replica.document, FIXTURE_CARDS), before);
  assertEquals(replica.actor.undoDepth(PERSON), 0);
  // A field the item's schema does not describe is never stored.
  const extra = { label: "x", nested: { kind: "Map" } };
  KIT.plan(replica, "timers", () => [{ operation: "set", root: "items", key: "i", value: extra }]);
  assertEquals(contentPlainValue(replica.document, FIXTURE_CARDS)["items"], [
    { key: "i", value: { label: "x" } },
  ]);
});

Deno.test("content actor: a plan that reaches for the CRDT finds no handle", () => {
  const replica = KIT.replica();
  const outcome = KIT.plan(replica, "timers", (document) => {
    // The view is frozen data and functions: no Loro type, no document, no container to reach.
    const fields = Object.getOwnPropertyNames(document).sort();
    assertEquals(fields, ["bothShapes", "get", "page", "size", "text", "type", "version"]);
    assert(Object.isFrozen(document));
    return [];
  });
  assertEquals(reasonOf(outcome), "ok");
});

Deno.test("content actor: below the vault's floor nothing writes or opens for editing", () => {
  const replica = KIT.replica({ installed: 1, floor: () => 2 });
  const write = () => [{ operation: "set", root: "cells", key: "x", value: "y" }];
  for (const writer of [PERSON, AGENT]) {
    const outcome = KIT.plan(replica, "timers", write, writer);
    assertEquals(reasonOf(outcome), "update_required");
    assert(!outcome.ok && outcome.error.code === "content.update-required");
    assertEquals(!outcome.ok && outcome.error.message, updateRequiredMessage("timers"));
  }
  assertEquals(reasonOf(KIT.undo(replica, AGENT)), "update_required");
  const open = replica.actor.openForEditing();
  assert(!open.ok);
  assert("error" in open && open.error.reason === "update_required");
});

Deno.test("content actor: a floor that rises mid-edit ends the edit, and what was typed is kept", () => {
  let floor = 0;
  const replica = KIT.replica({ installed: 1, floor: () => floor });
  const typed =
    () => [{ operation: "text", root: "title", changes: [{ retain: 5 }, { insert: "!" }] }];
  assertEquals(reasonOf(KIT.plan(replica, "timers", typed)), "ok");
  floor = 2;
  assertEquals(reasonOf(KIT.plan(replica, "timers", typed)), "update_required");
  assertEquals(contentPlainValue(replica.document, FIXTURE_CARDS)["title"], "Cards!");
});

Deno.test("content actor: a document past the installed version is refused as newer", () => {
  const kit = contentKit("voting", { ...FIXTURE_CARDS, type: "newerCards" });
  const newer = kit.replica({ installed: 2 });
  const older = kit.replica({ installed: 1 });
  assertEquals(contentVersion(older.document), 2);
  assertEquals(reasonOf(kit.plan(older, "voting", () => [])), "newer_document");
  assertEquals(reasonOf(kit.plan(newer, "voting", () => [])), "ok");
});

Deno.test("content actor: an undo planned before a step is refused across it, by name", async () => {
  const stepped: ContentTypePart = {
    ...FIXTURE_CARDS,
    type: "acrossCards",
    steps: [{
      from: 1,
      describe: "copies r1.c1 to r1.c1.copy",
      migrate: (document) => {
        const value = document.get("cells", "r1.c1");
        return typeof value === "string"
          ? [{ operation: "set", root: "cells", key: "r1.c1.copy", value }]
          : [];
      },
    }],
  };
  const kit = contentKit("presence", stepped);
  const old = kit.replica({ installed: 1 });
  kit.plan(old, "presence", () => [{ operation: "set", root: "cells", key: "r1.c1", value: "a" }]);
  const upgraded = kit.replica({ installed: 2 });
  kit.sync(old, upgraded);
  // Planned at version 1 on the upgraded device, before its step runs.
  kit.plan(
    upgraded,
    "presence",
    () => [{ operation: "set", root: "cells", key: "r2.c1", value: "b" }],
  );
  const run = await kit.runSteps(upgraded);
  assertEquals([run.version, run.error], [2, null]);
  assertEquals(contentPlainValue(upgraded.document, stepped)["cells"], {
    "r1.c1": "a",
    "r1.c1.copy": "a",
    "r2.c1": "b",
  });
  const across = kit.undo(upgraded);
  assertEquals(reasonOf(across), "across_update");
  assert(!across.ok && across.error.message.includes("can't undo across an update"));
  // The old device now holds a document past its version, and writes nothing to it.
  kit.sync(upgraded, old);
  assertEquals(reasonOf(kit.plan(old, "presence", () => [])), "newer_document");
  assertEquals(reasonOf(kit.undo(old)), "newer_document");
});

Deno.test("content actor: running the steps twice, or on two devices, writes one result", async () => {
  const stepped: ContentTypePart = {
    ...FIXTURE_CARDS,
    type: "listStepCards",
    steps: [{
      from: 1,
      describe: "makes an item for each cell, by a deterministic id",
      migrate: (document) =>
        document.page("cells", 0, 100).map((entry) => ({
          operation: "set",
          root: "items",
          key: `step1.${entry.key}`,
          value: { label: String(entry.value) },
        })),
    }],
  };
  const kit = contentKit("layers", stepped);
  const origin = kit.replica({ installed: 1 });
  kit.plan(origin, "layers", () => [
    { operation: "set", root: "cells", key: "a", value: "A" },
    { operation: "set", root: "cells", key: "b", value: "B" },
  ]);
  const one = kit.replica({ installed: 2 });
  const two = kit.replica({ installed: 2 });
  kit.sync(origin, one, two);
  await kit.runSteps(one);
  await kit.runSteps(two);
  await kit.runSteps(two);
  kit.sync(one, two);
  // The review's C1: two devices running a list-building step make one list.
  assertEquals(contentPlainValue(one.document, stepped), contentPlainValue(two.document, stepped));
  assertEquals(contentPlainValue(one.document, stepped)["items"], [
    { key: "step1.a", value: { label: "A" } },
    { key: "step1.b", value: { label: "B" } },
  ]);
  assertEquals(contentVersion(one.document), 2);
});

Deno.test("content actor: the undo stack is bounded per writer", () => {
  const replica = KIT.replica();
  for (let index = 0; index < MAX_CONTENT_UNDO + 5; index += 1) {
    KIT.plan(
      replica,
      "timers",
      () => [{ operation: "set", root: "cells", key: "k", value: String(index) }],
    );
  }
  assertEquals(replica.actor.undoDepth(PERSON), MAX_CONTENT_UNDO);
  assertEquals(replica.actor.undoDepth(AGENT), 0);
});

Deno.test("content actor: replicas that plan, undo and sync converge", () => {
  const one = KIT.replica();
  const two = KIT.replica();
  KIT.plan(one, "timers", () => [
    { operation: "set", root: "items", key: "a", value: { label: "A" } },
    { operation: "set", root: "cells", key: "r1.c1", value: "one" },
  ]);
  KIT.plan(two, "timers", () => [
    { operation: "set", root: "items", key: "b", value: { label: "B" } },
    { operation: "text", root: "title", changes: [{ insert: "My " }] },
  ]);
  KIT.sync(one, two);
  KIT.undo(two);
  KIT.plan(one, "timers", () => [{ operation: "move", root: "items", key: "a", index: 1 }]);
  KIT.sync(one, two);
  assertEquals(
    contentPlainValue(one.document, FIXTURE_CARDS),
    contentPlainValue(two.document, FIXTURE_CARDS),
  );
  assertEquals(contentPlainValue(one.document, FIXTURE_CARDS)["title"], "Cards");
});

Deno.test("content actor: a type no plugin registers is shut to every plan", async () => {
  const replica = KIT.replica();
  const orphan = new ContentActor(replica.document, "nobodysType", { installed: 1 });
  assertEquals(orphan.joined, undefined);
  assertEquals(reasonOf(orphan.plan("timers", PERSON, () => [])), "not_owner");
  assert(!orphan.openForEditing().ok);
  assertEquals((await orphan.migrate()).version, 1);
});

Deno.test("content actor: a plan that throws is refused by name and logged, the document untouched", () => {
  const replica = KIT.replica();
  const before = contentPlainValue(replica.document, FIXTURE_CARDS);
  const reports: string[] = [];
  const unroute = routeErrorLog((line) => reports.push(line));
  try {
    const outcome = KIT.plan(replica, "timers", () => {
      throw new TypeError("a broken plan");
    });
    assertEquals(reasonOf(outcome), "plan_failed");
  } finally {
    unroute();
  }
  assertEquals(reports.length, 1);
  assertEquals(contentPlainValue(replica.document, FIXTURE_CARDS), before);
});
