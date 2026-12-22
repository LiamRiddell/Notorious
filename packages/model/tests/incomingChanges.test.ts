import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  CrdtDocument,
  CrdtError,
  holdsFrontiers,
  incomingChanges,
  MAX_INCOMING_CHANGES,
  updateSpans,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * What an update would add to a document, read from a detached copy before any of it goes in
 * (ADR-0444 addendum, #1680 part c).
 */

/**
 * One change by `document`'s writer, with a message.
 */
function write(document: CrdtDocument, key: string, message: string | null): void {
  loroOf(document).getMap("m").set(key, key);
  if (message === null) document.commit();
  else document.commit(message);
}

const WRITER = "01JB8Q00000000000000000AAA";

Deno.test("incomingChanges: lists each change an update adds, with its message, and applies none", () => {
  const origin = CrdtDocument.create(WRITER);
  write(origin, "a", "first");
  const behind = CrdtDocument.create();
  behind.import(origin.exportSince(null));
  write(origin, "b", '{"group":"x"}');
  write(origin, "c", null);
  const before = behind.version();
  const found = incomingChanges(behind, [origin.exportSince(behind.version())]);
  assertEquals(found.map((change) => change.message).sort(), ['{"group":"x"}']);
  assertEquals(found.length, 1, "the unmessaged change is not listed with a filter-free read");
  assertEquals(behind.version(), before, "nothing was applied");
  assertEquals(loroOf(behind).getMap("m").get("b"), undefined);
});

Deno.test("incomingChanges: a filter keeps only the messages it accepts", () => {
  const origin = CrdtDocument.create(WRITER);
  write(origin, "a", '{"deps":[]}');
  write(origin, "b", "plain");
  write(origin, "c", null);
  const found = incomingChanges(
    CrdtDocument.create(),
    [origin.exportSince(null)],
    (message) => message.includes('"deps"'),
  );
  assertEquals(found.map((change) => change.message), ['{"deps":[]}']);
});

Deno.test("incomingChanges: no blobs, a damaged blob and a document that is freed", () => {
  const document = CrdtDocument.create();
  assertEquals(incomingChanges(document, []), []);
  assertEquals(incomingChanges(document, [new Uint8Array([1, 2, 3])]), []);
  const origin = CrdtDocument.create(WRITER);
  write(origin, "a", "kept");
  // A damaged blob beside a good one hides nothing of the good one.
  const found = incomingChanges(document, [new Uint8Array([9, 9]), origin.exportSince(null)]);
  assertEquals(found.map((change) => change.message), ["kept"]);
  document.free();
  assertThrows(() => incomingChanges(document, [origin.exportSince(null)]));
});

Deno.test("incomingChanges: a change waiting on history not here is not listed", () => {
  const origin = CrdtDocument.create(WRITER);
  write(origin, "a", "one");
  const middle = origin.version();
  write(origin, "b", "two");
  const second = origin.exportSince(middle);
  assertEquals(incomingChanges(CrdtDocument.create(), [second]), []);
});

Deno.test("incomingChanges: the bound on changes is real", () => {
  assert(MAX_INCOMING_CHANGES >= 10_000);
});

Deno.test("updateSpans: each writer's counter range, and damage is a named error", () => {
  const origin = CrdtDocument.create(WRITER);
  write(origin, "a", null);
  const start = origin.version();
  write(origin, "b", null);
  write(origin, "c", null);
  const spans = updateSpans(origin.exportSince(start));
  assertEquals(spans.length, 1);
  assertEquals(spans[0]?.to, (spans[0]?.from ?? 0) + 2);
  assertThrows(() => updateSpans(new Uint8Array([1, 2, 3])), CrdtError);
  assertThrows(() => updateSpans(new Uint8Array(0)), CrdtError);
});

Deno.test("holdsFrontiers: a frontier is held when the writer's count reaches past it", () => {
  const origin = CrdtDocument.create(WRITER);
  write(origin, "a", null);
  write(origin, "b", null);
  const frontiers = origin.frontiers();
  assertEquals(frontiers.length, 1);
  assert(holdsFrontiers(origin, frontiers));
  assert(holdsFrontiers(origin, []), "no frontier needs nothing");
  assertFalse(holdsFrontiers(CrdtDocument.create(), frontiers));
  const [first = ""] = frontiers;
  const [counter = "0", peer = "0"] = first.split("@");
  assertFalse(holdsFrontiers(origin, [`${Number(counter) + 1}@${peer}`]));
  assertFalse(holdsFrontiers(origin, [`${counter}@${peer}1`]));
});

Deno.test("holdsFrontiers: hostile frontiers are never held and never throw", () => {
  const origin = CrdtDocument.create(WRITER);
  write(origin, "a", null);
  const hostile = [
    "",
    "@",
    "1@",
    "@1",
    "-1@5",
    "1.5@5",
    "1@99999999999999999999999",
    "99999999999@1",
    "1@1 ",
    " 1@1",
    "1@1\n",
    "١@1",
    "１@1",
    ...PROTOTYPE_WORDS.map((word) => `1@${word}`),
    ...PROTOTYPE_WORDS,
  ];
  for (const frontier of hostile) assertFalse(holdsFrontiers(origin, [frontier]), frontier);
  // One bad frontier among good ones holds nothing.
  const [good = ""] = origin.frontiers();
  assertFalse(holdsFrontiers(origin, [good, "1@"]));
});
