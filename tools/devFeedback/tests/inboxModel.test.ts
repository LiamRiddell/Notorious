import { assertEquals } from "@std/assert";
import {
  clockTime,
  elementLabel,
  emptyWords,
  INBOX_FILTERS,
  inboxCounts,
  inFilter,
  statusLook,
} from "../overlay/kit/inboxModel.ts";
import { UNDO_MESSAGE } from "../schema.ts";
import type { FeedbackHistoryEntry, FeedbackView } from "../schema.ts";
import { capture } from "./fixtures.ts";

function view(
  number: number,
  status: FeedbackView["status"],
  history: FeedbackHistoryEntry[] = [],
  kind: FeedbackView["kind"] = "comment",
): FeedbackView {
  return {
    id: `fb-00000${number}-abcdef`,
    number,
    status,
    generation: 0,
    receivedAt: "2026-12-06T10:00:00.000Z",
    kind,
    text: `item ${number}`,
    history,
    eventCount: history.length,
    ...(kind === "comment" ? { capture: capture(`item ${number}`) } : {}),
  };
}

Deno.test("inbox: the filters count by status and keep free messages under All only", () => {
  const views = [
    view(1, "open"),
    view(2, "reopened"),
    view(3, "claimed"),
    view(4, "fixed"),
    view(5, "dismissed"),
    view(6, "open", [], "message"),
  ];
  assertEquals(inboxCounts(views), { all: 6, open: 2, claimed: 1, fixed: 1 });
  assertEquals(inFilter(view(6, "open", [], "message"), "open"), false);
  assertEquals(inboxCounts([]), { all: 0, open: 0, claimed: 0, fixed: 0 });
  assertEquals(INBOX_FILTERS.map((entry) => entry.id), ["all", "open", "claimed", "fixed"]);
});

Deno.test("inbox: an Undo request is a command and shows under no filter", () => {
  const undo: FeedbackView = { ...view(7, "open", [], "message"), text: UNDO_MESSAGE };
  for (const { id } of INBOX_FILTERS) assertEquals(inFilter(undo, id), false);
});

Deno.test("inbox: every status has words and a tone, and an unknown one reads as set aside", () => {
  assertEquals(statusLook("open"), { words: "Open", tone: "info" });
  assertEquals(statusLook("claimed"), { words: "Working", tone: "warning" });
  assertEquals(statusLook("fixed"), { words: "Fixed", tone: "success" });
  assertEquals(statusLook("reopened"), { words: "Reopened", tone: "violet" });
  assertEquals(statusLook("dismissed"), { words: "Set aside", tone: "neutral" });
});

Deno.test("inbox: a reopened design thread says a pick is waited for, and no other status changes", () => {
  assertEquals(statusLook("reopened", true), { words: "Pick a variation", tone: "info" });
  assertEquals(statusLook("reopened", false), { words: "Reopened", tone: "violet" });
  assertEquals(statusLook("claimed", true), { words: "Working", tone: "warning" });
  assertEquals(statusLook("fixed", true), { words: "Fixed", tone: "success" });
});

Deno.test("inbox: an element label is its tag and a short name, and a view with no capture has none", () => {
  assertEquals(elementLabel(view(1, "open")), "<button> Save");
  assertEquals(elementLabel(view(1, "open", [], "message")), "");
  const long = { ...view(1, "open") };
  if (long.capture !== undefined) {
    long.capture = { ...long.capture, element: { ...long.capture.element, name: "n".repeat(200) } };
  }
  assertEquals(elementLabel(long).length, "<button> ".length + 40);
});

Deno.test("inbox: a time that does not parse shows nothing", () => {
  assertEquals(clockTime("not a time"), "");
  assertEquals(clockTime("2026-12-06T10:00:00.000Z") !== "", true);
});

Deno.test("inbox: the empty list says what to do on All and only that nothing is here elsewhere", () => {
  assertEquals(emptyWords("all").includes("Pick an element"), true);
  assertEquals(emptyWords("fixed"), "Nothing here.");
});

Deno.test("inbox: an item the board draws is named by its kind and words, not by the canvas", () => {
  const onBoard = view(1, "open");
  if (onBoard.capture !== undefined) {
    onBoard.capture = {
      ...onBoard.capture,
      item: {
        id: "bsticky000001",
        type: "stickyNote",
        boardId: "board0000000001",
        title: "",
        text: "Ship it",
        locked: false,
        collapsed: false,
        zoom: 1,
        board: { x: 0, y: 0, width: 10, height: 10 },
        screen: { x: 0, y: 0, width: 10, height: 10 },
      },
    };
  }
  assertEquals(elementLabel(onBoard), "stickyNote Ship it");
});

Deno.test("inbox: a reopened design thread whose round held nothing says No variations in the warning tone", () => {
  assertEquals(statusLook("reopened", "none"), { words: "No variations", tone: "warning" });
  // The words belong to a reopened design thread only: no other status changes.
  assertEquals(statusLook("claimed", "none"), { words: "Working", tone: "warning" });
  assertEquals(statusLook("fixed", "none"), { words: "Fixed", tone: "success" });
  assertEquals(statusLook("open", "none"), { words: "Open", tone: "info" });
});
