/**
 * An old device must update before it touches a plugin's newer data (#1717, ADR-0408), as the
 * convergence proof `forcedUpgrade.ts` showed on the pinned Loro, through the content actor: a
 * rename step (version 1 keeps a cell in `cells`, version 2 in `cells2`) with a pre-floor edit, an
 * edit in the bounded window, an edit held offline and rebased after the update, and a contract
 * run by two devices at once, one of them far busier; every replica ends equal with every edit
 * kept. A month of a version 1 and a version 2 device sharing one document converges the same way,
 * and a step runs in the background in slices while the document stays read-only at its old
 * version.
 */
import { assert, assertEquals } from "@std/assert";
import { contentKit, type ContentReplica, PERSON } from "#content-document";
import {
  type ContentEdit,
  contentPlainValue,
  type ContentTypePart,
  contentVersion,
  CrdtDocument,
  type PlanDocument,
  rebaseHeld,
} from "@notorious/model";
import { text } from "@notorious/validation";
import { ContentActor } from "../module.ts";

/**
 * A type whose cells move from `cells` (version 1) to `cells2` (version 2).
 */
function renamed(type: string): ContentTypePart {
  // The expand copies every cell to the new root; the contract moves the merged cells and drops
  // the old keys, as a pure function of the merged state.
  return {
    type,
    roots: {
      cells: { kind: "map", value: text({ max: 200 }), maxKeys: 100_000 },
      cells2: { kind: "map", value: text({ max: 200 }), maxKeys: 100_000 },
      other: { kind: "map", value: text({ max: 20 }), maxKeys: 10 },
    },
    limits: { maxEdits: 100, maxValueLength: 400 },
    create: () => [],
    summary: () => "",
    searchText: () => "",
    writers: { markdown: () => "" },
    steps: [{
      from: 1,
      describe: "copies each cell to cells2; the contract moves the merged cells and drops cells",
      migrate: (document) =>
        document.page("cells", 0, document.size("cells")).map((entry): ContentEdit => ({
          operation: "set",
          root: "cells2",
          key: entry.key,
          value: entry.value,
        })),
      contract: (document) =>
        document.page("cells", 0, document.size("cells")).flatMap((entry): ContentEdit[] => [
          { operation: "set", root: "cells2", key: entry.key, value: entry.value },
          { operation: "set", root: "cells", key: entry.key, value: null },
        ]),
    }],
  };
}

/**
 * A person's plan writing cell `key`: the old key on version 1, both shapes in the window with the
 * old key the source of truth, the new key alone after it.
 */
function writeCell(key: string, value: string): (document: PlanDocument) => ContentEdit[] {
  return (document) => {
    const old: ContentEdit = { operation: "set", root: "cells", key, value };
    const next: ContentEdit = { operation: "set", root: "cells2", key, value };
    if (document.version < 2) return [old];
    return document.bothShapes ? [old, next] : [next];
  };
}

/**
 * The plain value of a replica's document.
 */
function stateOf(replica: { readonly document: CrdtDocument }, part: ContentTypePart) {
  return JSON.stringify(contentPlainValue(replica.document, part));
}

/**
 * Hands `from`'s changes to `to`, one way.
 */
function send(from: { readonly document: CrdtDocument }, to: { readonly document: CrdtDocument }) {
  to.document.import(from.document.exportSince(null));
}

for (const busy of [false, true]) {
  Deno.test(`forced upgrade: the rename converges with every edit kept (${busy ? "busy" : "quiet"})`, async () => {
    // Device B stays on version 1; devices A and C run version 2, as forcedUpgrade.ts set it out.
    const part = renamed(busy ? "renameBusy" : "renameQuiet");
    const kit = contentKit("tables", part);
    let floorAtDeviceB = 0;
    let windowOpen = true;
    const deviceB = kit.replica({ installed: 1, floor: () => floorAtDeviceB });
    kit.plan(deviceB, "tables", () => [
      { operation: "set", root: "cells", key: "k1", value: "x" },
      { operation: "set", root: "cells", key: "k2", value: "y" },
    ]);
    const deviceA = kit.replica({ installed: 2, windowOpen: () => windowOpen });
    const deviceC = kit.replica({ installed: 2, windowOpen: () => windowOpen });
    // B, still on version 1, writes k1 and pushes it; A raises the floor and expands meanwhile.
    kit.plan(deviceB, "tables", writeCell("k1", "B pre-floor"));
    assertEquals((await kit.runSteps(deviceA)).version, 2);
    assertEquals(kit.plan(deviceA, "tables", writeCell("k2", "A in window")).ok, true);
    send(deviceB, deviceA);
    send(deviceB, deviceC);
    send(deviceA, deviceC);
    // B edits offline before it hears of the floor: the edit is held, never sent.
    const base = deviceB.document.version();
    kit.plan(deviceB, "tables", writeCell("k2", "B held offline"));
    const held = CrdtDocument.create();
    held.import(deviceB.document.exportSince(null));
    send(deviceA, deviceB);
    floorAtDeviceB = 2;
    assertEquals(
      kit.plan(deviceB, "tables", writeCell("k3", "too late")).ok,
      false,
      "below the floor",
    );
    // Every device acknowledged: A and C run the contract at once, A far busier first.
    windowOpen = false;
    for (let index = 0; index < (busy ? 200 : 0); index += 1) {
      kit.plan(
        deviceA,
        "tables",
        () => [{ operation: "set", root: "other", key: "n", value: String(index) }],
      );
    }
    await kit.runSteps(deviceA);
    await kit.runSteps(deviceC);
    kit.sync(deviceA, deviceC);
    // B updates and rebases what it held onto the vault under a fresh peer.
    const rebased = rebaseHeld(held, base, deviceA.document.exportSince(null), part, 2, true);
    assertEquals(rebased.conflicts, []);
    const upgraded = { document: rebased.document };
    send(upgraded, deviceA);
    send(upgraded, deviceC);
    send(deviceA, upgraded);
    const cells2 = contentPlainValue(deviceA.document, part)["cells2"];
    assertEquals(cells2, { k1: "B pre-floor", k2: "B held offline" });
    assertEquals(contentPlainValue(deviceA.document, part)["cells"], {}, "no old key is left");
    assertEquals(stateOf(deviceA, part), stateOf(deviceC, part));
    assertEquals(stateOf(deviceA, part), stateOf(upgraded, part));
  });
}

Deno.test("forced upgrade: a held change never reaches another device in the old shape", () => {
  const part = renamed("renameHeld");
  const kit = contentKit("tables", part);
  const old = kit.replica({ installed: 1, floor: () => 2 });
  const outcome = kit.plan(old, "tables", writeCell("k1", "held"));
  assert(!outcome.ok && outcome.error.reason === "update_required");
  assertEquals(contentPlainValue(old.document, part)["cells"], {}, "nothing was written");
});

Deno.test("forced upgrade: a month on versions 1 and 2 converges with every edit kept", async () => {
  const part = renamed("renameMonth");
  const kit = contentKit("tables", part);
  let floorAtOld = 0;
  const old = kit.replica({ installed: 1, floor: () => floorAtOld });
  kit.plan(old, "tables", writeCell("day0", "made on the old device"));
  const fresh = kit.replica({ installed: 2 });
  await kit.runSteps(fresh);
  let base = old.document.version();
  let held: ContentReplica["document"] | null = null;
  for (let day = 1; day <= 30; day += 1) {
    kit.plan(fresh, "tables", writeCell(`new${day}`, `day ${day} on the new device`));
    if (day === 3) {
      // The old device, offline, edits before it hears of the floor; then it hears.
      base = old.document.version();
      kit.plan(old, "tables", writeCell("offline", "kept through the update"));
      held = CrdtDocument.create();
      held.import(old.document.exportSince(null));
      send(fresh, old);
      floorAtOld = 2;
    }
    if (day > 3) {
      const refused = kit.plan(old, "tables", writeCell(`old${day}`, "refused"));
      assert(!refused.ok && refused.error.reason === "update_required", `day ${day}`);
      send(fresh, old);
    }
  }
  assert(held !== null);
  const rebased = rebaseHeld(held, base, fresh.document.exportSince(null), part, 2, true);
  send({ document: rebased.document }, fresh);
  send(fresh, { document: rebased.document });
  const cells2 = contentPlainValue(fresh.document, part)["cells2"];
  assert(typeof cells2 === "object" && cells2 !== null);
  assertEquals(Object.keys(cells2).length, 32, "30 days, the first cell and the held one");
  assertEquals(Reflect.get(cells2, "offline"), "kept through the update");
  assertEquals(Reflect.get(cells2, "day0"), "made on the old device");
  assertEquals(stateOf(fresh, part), stateOf({ document: rebased.document }, part));
  assertEquals(contentVersion(rebased.document), 2);
});

Deno.test("forced upgrade: a step runs in slices, the document read-only at its old version", async () => {
  const part = renamed("renameSlices");
  const kit = contentKit("tables", part);
  const old = kit.replica({ installed: 1 });
  const cells = Array.from({ length: 2_000 }, (_, index): ContentEdit => ({
    operation: "set",
    root: "cells",
    key: `r${index}.c1`,
    value: `value ${index}`,
  }));
  for (let start = 0; start < cells.length; start += 100) {
    kit.plan(old, "tables", () => cells.slice(start, start + 100));
  }
  // A clock that moves a millisecond each time it is read, so a slice holds a few chunks.
  let time = 0;
  let pauses = 0;
  const document = CrdtDocument.create();
  document.import(old.document.exportSince(null));
  const actor = new ContentActor(document, part.type, {
    installed: 2,
    clock: { now: () => time++, pause: () => (pauses++, Promise.resolve()) },
  });
  const running = actor.migrate();
  // While the step runs the document is at version 1 and nothing writes it.
  assertEquals(contentVersion(document), 1);
  assertEquals(actor.migrating, true);
  const refused = actor.plan("tables", PERSON, writeCell("k", "v"));
  assert(!refused.ok && refused.error.reason === "migrating");
  assert(!actor.openForEditing().ok);
  const run = await running;
  assertEquals([run.version, run.error], [2, null]);
  // The expand and the contract each yield between their slices.
  assert(run.slices > 2 && pauses === run.slices - 2, `${run.slices} slices, ${pauses} pauses`);
  assertEquals(Object.keys(contentPlainValue(document, part)["cells2"] ?? {}).length, 2_000);
  assertEquals(actor.migrating, false);
  assertEquals(actor.plan("tables", PERSON, writeCell("k", "v")).ok, true);
});

Deno.test("forced upgrade: a refused step leaves the document as it was", async () => {
  const part: ContentTypePart = {
    ...renamed("renameRefused"),
    steps: [{
      from: 1,
      describe: "writes outside its schema",
      migrate: () => [{ operation: "set", root: "cells2", key: "k", value: 42 }],
    }],
  };
  const kit = contentKit("tables", part);
  const old = kit.replica({ installed: 1 });
  const before = old.document.version();
  const upgraded = new ContentActor(old.document, part.type, { installed: 2 });
  const run = await upgraded.migrate();
  assertEquals(run.error?.reason, "outside_schema");
  assertEquals(contentVersion(old.document), 1);
  assert(!old.document.changedSince(before));
});
