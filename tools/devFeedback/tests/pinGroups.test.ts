import { assertEquals } from "@std/assert";
import type { FeedbackHistoryEntry, FeedbackView } from "../schema.ts";
import {
  concluded,
  GROUP_COUNT_LIMIT,
  groupCountLabel,
  groupPins,
  groupState,
} from "../overlay/pinGroups.ts";

function view(
  status: FeedbackView["status"],
  history: FeedbackHistoryEntry[] = [],
): FeedbackView {
  return {
    id: "fb-1",
    number: 1,
    status,
    generation: 0,
    receivedAt: "2026-12-21T10:00:00.000Z",
    kind: "comment",
    text: "x",
    eventCount: history.length,
    history,
  };
}

function line(kind: FeedbackHistoryEntry["kind"], by: string, text: string): FeedbackHistoryEntry {
  return { kind, by, text, at: "2026-12-21T10:01:00.000Z" };
}

Deno.test("pins at one place group, newest first, and a lone pin makes no group", () => {
  const groups = groupPins([
    { id: "a", number: 1, where: "10:20" },
    { id: "b", number: 3, where: "10:20" },
    { id: "c", number: 2, where: "10:20" },
    { id: "d", number: 4, where: "50:60" },
  ]);
  assertEquals(groups, [{ key: "10:20", ids: ["b", "c", "a"] }]);
});

Deno.test("grouping is stable: equal numbers keep their given order, empty input gives nothing", () => {
  assertEquals(groupPins([]), []);
  const same = [
    { id: "x", number: 5, where: "1:1" },
    { id: "y", number: 5, where: "1:1" },
  ];
  assertEquals(groupPins(same)[0]?.ids, ["x", "y"]);
  assertEquals(groupPins(same), groupPins(same));
});

Deno.test("thirty threads on one element make one group", () => {
  const many = Array.from({ length: 30 }, (_, index) => ({
    id: `t${index}`,
    number: index + 1,
    where: "0:0",
  }));
  const groups = groupPins(many);
  assertEquals(groups.length, 1);
  assertEquals(groups[0]?.ids[0], "t29");
  assertEquals(groups[0]?.ids.length, 30);
});

Deno.test("prototype-like place keys group like any other", () => {
  const groups = groupPins([
    { id: "a", number: 1, where: "__proto__" },
    { id: "b", number: 2, where: "__proto__" },
  ]);
  assertEquals(groups, [{ key: "__proto__", ids: ["b", "a"] }]);
});

Deno.test("the count label never outgrows the pin and survives odd numbers", () => {
  assertEquals(groupCountLabel(2), "2");
  assertEquals(groupCountLabel(GROUP_COUNT_LIMIT), "99");
  assertEquals(groupCountLabel(GROUP_COUNT_LIMIT + 1), "99+");
  assertEquals(groupCountLabel(Number.NaN), "0");
  assertEquals(groupCountLabel(-4), "0");
  assertEquals(groupCountLabel(Number.POSITIVE_INFINITY), "0");
  assertEquals(groupCountLabel(3.9), "3");
});

Deno.test("a group shows work first, then waiting, open, ready, and closed only when all are", () => {
  assertEquals(groupState(["closed", "open", "working"]), "working");
  assertEquals(groupState(["closed", "waiting", "open"]), "waiting");
  assertEquals(groupState(["closed", "ready", "open"]), "open");
  assertEquals(groupState(["closed", "ready"]), "ready");
  assertEquals(groupState(["closed", "closed"]), "closed");
  assertEquals(groupState([]), "closed");
});

Deno.test("a thread is finished when closed, or committed or reverted with no owner word since", () => {
  assertEquals(concluded(view("dismissed")), true);
  assertEquals(concluded(view("open")), false);
  const committed = line("noted", "dev-loop", "Committed abc123456: Tighten the heading");
  assertEquals(concluded(view("fixed", [committed])), true);
  const reverted = line("noted", "dev-loop", "Reverted: restored 2 file(s) to before the change.");
  assertEquals(concluded(view("fixed", [committed, reverted])), true);
  const again = line("replied", "owner", "Make it bigger");
  assertEquals(concluded(view("reopened", [committed, again])), false);
  assertEquals(concluded(view("fixed", [again, committed])), true);
});

Deno.test("look-alike notes from another author or in another place do not finish a thread", () => {
  assertEquals(concluded(view("fixed", [line("noted", "owner", "Committed abc: fake")])), false);
  assertEquals(concluded(view("fixed", [line("noted", "dev-loop", "Not Committed yet")])), false);
  assertEquals(concluded(view("fixed", [line("said", "dev-loop", "Committed abc: fake")])), false);
});
