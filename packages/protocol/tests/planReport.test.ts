/**
 * @module
 * What a replace tells its writer (#1252, protocol 56): `replaced` and `skipped` on a `done`
 * reply and on the page's write result. The counts are whole and not negative, a skipped item
 * names an id, a kind, one of three reasons and, for a lock, who holds it, the list holds at most
 * 1,000, and anything else is refused by schema.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  COLLABORATION_PROTOCOL_VERSION,
  MAX_SKIPPED_LISTED,
  readServerMessage,
  REPLACED,
  SKIP_REASONS,
  SKIPPED_ITEM,
  WRITE_RESULT,
} from "../module.ts";

/**
 * Whether a done reply carrying `fields` is read.
 */
function doneReads(fields: Readonly<Record<string, unknown>>): boolean {
  return readServerMessage({ type: "done", id: 1, seq: 4, ...fields }).ok;
}

const COUNTS = { occurrences: 3, items: 2, skipped: 1 };
const LOCKED = { id: "n1", kind: "note", reason: "locked", by: { kind: "person", name: "Ana" } };

Deno.test("plan report: the protocol is at least 56, which brought it, and a replace names its three reasons", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 56);
  assertEquals(SKIP_REASONS, ["locked", "held", "too_long"]);
  assertEquals(MAX_SKIPPED_LISTED, 1_000);
});

Deno.test("plan report: a done reply carries what changed and what was left, and an old reply is still read", () => {
  assert(doneReads({}));
  assert(doneReads({ replaced: COUNTS }));
  assert(doneReads({ replaced: COUNTS, skipped: [LOCKED] }));
  assert(doneReads({ replaced: { occurrences: 0, items: 0, skipped: 0 }, skipped: [] }));
  assert(doneReads({
    replaced: COUNTS,
    skipped: [{ id: "s1", kind: "connector", reason: "held", by: { kind: "agent", name: "R" } }],
  }));
  assert(doneReads({
    replaced: COUNTS,
    skipped: [{ id: "s1", kind: "shape", reason: "too_long" }],
  }));
});

Deno.test("plan report: counts that are not whole, not counts or negative are refused", () => {
  const bad: unknown[] = [
    { occurrences: -1, items: 0, skipped: 0 },
    { occurrences: 1.5, items: 0, skipped: 0 },
    { occurrences: "3", items: 0, skipped: 0 },
    { occurrences: Number.NaN, items: 0, skipped: 0 },
    { occurrences: Infinity, items: 0, skipped: 0 },
    { occurrences: 1, items: 1 },
    { occurrences: 1, items: 1, skipped: 1, extra: 1 },
    null,
    [],
    3,
  ];
  for (const replaced of bad) {
    assertEquals(check(REPLACED, replaced).ok, false, JSON.stringify(replaced));
    assertEquals(doneReads({ replaced }), false, JSON.stringify(replaced));
  }
});

Deno.test("plan report: an item left alone must name a real id, a kind, one reason and a writer", () => {
  const bad: unknown[] = [
    { ...LOCKED, id: "" },
    { ...LOCKED, id: "a b" },
    { ...LOCKED, id: "../x" },
    { ...LOCKED, reason: "because" },
    { ...LOCKED, reason: "" },
    { ...LOCKED, kind: 4 },
    { ...LOCKED, by: { kind: "robot", name: "x" } },
    { ...LOCKED, by: { kind: "person" } },
    { ...LOCKED, by: { kind: "person", name: "x".repeat(81) } },
    { ...LOCKED, extra: true },
    { id: "n1" },
    null,
  ];
  for (const item of bad) {
    assertEquals(check(SKIPPED_ITEM, item).ok, false, JSON.stringify(item));
    assertEquals(doneReads({ replaced: COUNTS, skipped: [item] }), false, JSON.stringify(item));
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(check(SKIPPED_ITEM, { ...LOCKED, reason: word }).ok, false, word);
  }
});

Deno.test("plan report: the list holds at most 1,000 items", () => {
  const items = Array.from({ length: MAX_SKIPPED_LISTED }, (_, at) => ({
    id: `b${at}`,
    kind: "note",
    reason: "locked",
  }));
  assert(doneReads({ replaced: COUNTS, skipped: items }));
  assertEquals(doneReads({ replaced: COUNTS, skipped: [...items, items[0]] }), false);
});

Deno.test("plan report: the page's write result carries the same fields", () => {
  assert(check(WRITE_RESULT, { ok: true, seq: 3, replaced: COUNTS, skipped: [LOCKED] }).ok);
  assert(check(WRITE_RESULT, { ok: true, seq: null }).ok);
  assertEquals(check(WRITE_RESULT, { ok: true, seq: 3, replaced: { occurrences: -1 } }).ok, false);
  assertEquals(
    check(WRITE_RESULT, { ok: true, seq: 3, skipped: [{ ...LOCKED, reason: "x" }] }).ok,
    false,
  );
});
