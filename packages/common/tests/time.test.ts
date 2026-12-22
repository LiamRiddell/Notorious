/**
 * @module
 * The time helper: ordinary times, the start of 1970 and before it, the last and first times a
 * date holds, and every edge number.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { isoTimeOf } from "../module.ts";

/**
 * The most milliseconds either side of 1970 a date holds: 100,000,000 days.
 */
const LAST_DATE_MS = 8.64e15;

Deno.test("isoTimeOf: a time as ISO 8601 text in UTC", () => {
  assertEquals(isoTimeOf(0), "1970-01-01T00:00:00.000Z");
  assertEquals(isoTimeOf(Date.UTC(2026, 10, 18, 9, 30)), "2026-11-18T09:30:00.000Z");
  assertEquals(isoTimeOf(-1), "1969-12-31T23:59:59.999Z");
  assertEquals(isoTimeOf(-0), "1970-01-01T00:00:00.000Z");
  assertEquals(isoTimeOf(1.9), "1970-01-01T00:00:00.001Z");
});

Deno.test("isoTimeOf: the first and last times a date holds are written, past them none", () => {
  assertEquals(isoTimeOf(LAST_DATE_MS), "+275760-09-13T00:00:00.000Z");
  assertEquals(isoTimeOf(-LAST_DATE_MS), "-271821-04-20T00:00:00.000Z");
  assertEquals(isoTimeOf(LAST_DATE_MS + 1), undefined);
  assertEquals(isoTimeOf(-LAST_DATE_MS - 1), undefined);
});

Deno.test("isoTimeOf: every edge number is text or undefined, never a throw", () => {
  for (const edge of NUMERIC_EDGES) {
    const written = isoTimeOf(edge);
    const isDate = Math.abs(edge) <= LAST_DATE_MS;
    assertEquals(written === undefined, !isDate, String(edge));
    if (written !== undefined) assert(/Z$/.test(written), String(edge));
  }
});
