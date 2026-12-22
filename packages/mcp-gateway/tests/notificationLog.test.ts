/**
 * The notification log on its own (#269): numbers from 1, the last KEPT_NOTIFICATIONS kept,
 * what an agent missed answered when it is all kept and null otherwise, and `Last-Event-ID`
 * read only as a plain whole number.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { KEPT_NOTIFICATIONS, NotificationLog, readLastEventId } from "../module.ts";

Deno.test("log: notifications are numbered from 1, and an agent is sent what came after", () => {
  const log = new NotificationLog();
  assertEquals(log.last, 0);
  assertEquals(log.since(0), []);
  assertEquals(log.add({ n: 1 }), 1);
  assertEquals(log.add({ n: 2 }), 2);
  assertEquals(log.add({ n: 3 }), 3);
  assertEquals(log.since(1)?.map((entry) => entry.id), [2, 3]);
  assertEquals(log.since(3), [], "up to date");
  assertEquals(log.since(0)?.length, 3);
});

Deno.test("log: past what is kept, or a number never given, answers null", () => {
  assertEquals(KEPT_NOTIFICATIONS, 1_000);
  const log = new NotificationLog(3);
  for (let count = 1; count <= 5; count++) log.add({ count });
  assertEquals(log.since(2)?.map((entry) => entry.id), [3, 4, 5]);
  assertEquals(log.since(1), null, "event 2 is gone");
  assertEquals(log.since(6), null, "from the future");
  for (const edge of NUMERIC_EDGES) {
    const missed = log.since(edge);
    if (!Number.isSafeInteger(edge) || edge < 0 || edge > 5) assertEquals(missed, null, `${edge}`);
  }
});

Deno.test("log: a limit that is no whole positive number keeps the default", () => {
  for (const limit of [0, -1, 1.5, Number.NaN]) {
    const log = new NotificationLog(limit);
    for (let count = 0; count < KEPT_NOTIFICATIONS + 1; count++) log.add({ count });
    assertEquals(log.since(1)?.length, KEPT_NOTIFICATIONS, String(limit));
  }
});

Deno.test("readLastEventId: a plain whole number, or null", () => {
  assertEquals(readLastEventId("12"), 12);
  assertEquals(readLastEventId(" 7 "), 7);
  assertEquals(readLastEventId("0"), 0);
  for (
    const bad of [
      null,
      "",
      "-1",
      "1.5",
      "1e3",
      "0x10",
      "9".repeat(16),
      "１２",
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
    ]
  ) {
    assertEquals(readLastEventId(bad), null, String(bad));
  }
});
