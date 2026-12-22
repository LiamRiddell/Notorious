import { assert, assertEquals } from "@std/assert";
import type { FeedbackHistoryEntry, FeedbackView } from "../schema.ts";
import { RUN_ANYWAY_REPLY, UNDO_MESSAGE } from "../schema.ts";
import { inboxCounts } from "../overlay/kit/inboxModel.ts";
import {
  countedThreads,
  FILE_LIST_LIMIT,
  footStatus,
  holdsNoVariations,
  isUndoRequest,
  LAST_LINE_LENGTH,
  shortened,
  splitAnswer,
  summarize,
  threadRows,
  threadTitle,
  TITLE_LENGTH,
  waitsForPick,
} from "../overlay/threadModel.ts";
import { capture } from "./fixtures.ts";

/**
 * A view with the fields the model reads; the tests change only what they need.
 */
function view(number: number, overrides: Partial<FeedbackView> = {}): FeedbackView {
  return {
    id: `fb-00000${number}-abcdef`,
    number,
    status: "open",
    generation: 0,
    receivedAt: `2026-12-06T10:0${number}:00.000Z`,
    kind: "comment",
    text: "Make the heading larger",
    eventCount: 0,
    history: [],
    capture: capture(),
    ...overrides,
  };
}

/**
 * A free message: an item with words and no picked element.
 */
function message(number: number, overrides: Partial<FeedbackView> = {}): FeedbackView {
  return {
    id: `fb-00000${number}-abcdef`,
    number,
    status: "open",
    generation: 0,
    receivedAt: `2026-12-06T10:0${number}:00.000Z`,
    kind: "message",
    text: "A word for the agent",
    eventCount: 0,
    history: [],
    ...overrides,
  };
}

function entry(kind: FeedbackHistoryEntry["kind"], text: string, minute = 5): FeedbackHistoryEntry {
  return {
    kind,
    by: kind === "replied" ? "owner" : "agent",
    text,
    at: `2026-12-06T10:0${minute}:00.000Z`,
  };
}

Deno.test("thread model: an Undo request is a command, not a thread, and counts nowhere", () => {
  const undo = message(2, { text: UNDO_MESSAGE });
  const real = view(1);
  assert(isUndoRequest(undo));
  assert(!isUndoRequest(real));
  assertEquals(countedThreads([real, undo]).length, 1);
  const counts = inboxCounts([real, undo]);
  assertEquals(counts.all, 1);
  assertEquals(threadRows([real, undo]).map((row) => row.id), [real.id]);
  // A comment that merely says the same words is still a comment: only a free message is a command.
  assert(!isUndoRequest(view(3, { text: UNDO_MESSAGE })));
});

Deno.test("thread model: the title is the element name, else the first line, cut to a limit", () => {
  assertEquals(threadTitle(view(1)), "Save");
  const noElement = message(2, { text: "\n\n  First words\nsecond" });
  assertEquals(threadTitle(noElement), "First words");
  const long = message(3, { text: "w".repeat(500) });
  assertEquals(threadTitle(long).length, TITLE_LENGTH);
  assert(threadTitle(long).endsWith("…"));
  assertEquals(
    threadTitle(message(4, { text: "   " })),
    "Thread 4",
  );
});

Deno.test("thread model: a row shows the last spoken line and who said it, ignoring bare status lines", () => {
  const first = summarize(view(1));
  assertEquals(first.last, { side: "you", text: "Make the heading larger" });
  const worked = summarize(view(1, {
    history: [
      entry("claimed", ""),
      entry("progress", "Editing"),
      entry("noted", "Done soon"),
      entry("claimed", ""),
    ],
  }));
  assertEquals(worked.last, { side: "agent", text: "Done soon" });
  const replied = summarize(
    view(1, { history: [entry("noted", "Which one?"), entry("replied", "The big one")] }),
  );
  assertEquals(replied.last, { side: "you", text: "The big one" });
  assertEquals(
    summarize(view(1, { history: [entry("noted", "y".repeat(400))] })).last.text.length,
    LAST_LINE_LENGTH,
  );
});

Deno.test("thread model: rows are the most recently active first and stable on a tie", () => {
  const older = view(1, { history: [entry("noted", "a", 1)] });
  const newer = view(2, { history: [entry("noted", "b", 9)] });
  assertEquals(threadRows([older, newer]).map((row) => row.number), [2, 1]);
  const tieA = view(3, { receivedAt: "2026-12-06T11:00:00.000Z" });
  const tieB = view(4, { receivedAt: "2026-12-06T11:00:00.000Z" });
  assertEquals(threadRows([tieA, tieB]).map((row) => row.number), [4, 3]);
  // A time that does not parse never throws and never reorders at random.
  const broken = view(5, { receivedAt: "not a time" });
  assertEquals(threadRows([broken, tieA]).length, 2);
  assertEquals(threadRows([]), []);
});

Deno.test("thread model: an answer splits into paragraphs and a file list", () => {
  const split = splitAnswer(
    "It now reads Get started.\n\nOnly one rule changed.\n\nFiles touched: src/a.ts, src/b.ts.",
  );
  assertEquals(split.paragraphs, ["It now reads Get started.", "Only one rule changed."]);
  assertEquals(split.files, ["src/a.ts", "src/b.ts"]);
  assertEquals(splitAnswer("Just words"), { paragraphs: ["Just words"], files: [] });
  assertEquals(splitAnswer(""), { paragraphs: [], files: [] });
  assertEquals(splitAnswer("Files touched: "), { paragraphs: [], files: [] });
});

Deno.test("thread model: a hostile answer stays text and cannot flood the list", () => {
  const many = Array.from({ length: 500 }, (_, index) => `f${index}.ts`).join(", ");
  assertEquals(splitAnswer(`Done.\nFiles touched: ${many}`).files.length, FILE_LIST_LIMIT);
  const script = splitAnswer(
    "<script>alert(1)</script>\n\nFiles touched: <img src=x onerror=1>, __proto__, constructor",
  );
  assertEquals(script.paragraphs, ["<script>alert(1)</script>"]);
  assertEquals(script.files, ["<img src=x onerror=1>", "__proto__", "constructor"]);
  // Look-alike and control characters pass through as text; nothing is interpreted.
  assertEquals(splitAnswer("Fi​les touched: a").paragraphs.length, 1);
  assertEquals(shortened("a\n\t b", 10), "a b");
});

Deno.test("thread model: the foot says waiting, not working, while only Run anyway is awaited", () => {
  const waiting = view(1, {
    status: "claimed",
    history: [
      entry("claimed", ""),
      entry(
        "noted",
        `The checkout has 3 uncommitted file(s). Reply "${RUN_ANYWAY_REPLY}" to run on top of them.`,
      ),
    ],
  });
  assertEquals(footStatus([waiting])?.kind, "waiting");
  assert(summarize(waiting).waitingForYou);
  const answered = view(1, {
    ...waiting,
    history: [...waiting.history, entry("replied", RUN_ANYWAY_REPLY)],
  });
  assertEquals(footStatus([answered])?.kind, "working");
  assertEquals(
    footStatus([view(2, { status: "claimed", history: [entry("progress", "Editing")] })]),
    {
      kind: "working",
      words: "Editing",
    },
  );
  assertEquals(footStatus([view(3, { status: "fixed" })]), null);
  assertEquals(footStatus([]), null);
  // An Undo request that is claimed is not shown as work on a thread.
  const undo = message(4, { text: UNDO_MESSAGE, status: "claimed" });
  assertEquals(footStatus([undo]), null);
});

Deno.test("threadRows: the owner's Stop note is the owner's words, not Claude's", () => {
  const stopped = view(1, {
    history: [{
      kind: "noted",
      by: "owner",
      text: "Stop this run",
      at: "2026-12-10T10:00:00.000Z",
    }],
  });
  assertEquals(threadRows([stopped])[0]?.last.side, "you");
});

Deno.test("threadModel: a design thread the loop handed back waits for a pick, one the owner reopened does not", () => {
  const made = capture("Design mode: propose 3 variation(s) of this element.", "button");
  const designed = { ...made, design: { count: 3 } };
  const reopened = (by: string): FeedbackView =>
    view(1, {
      status: "reopened",
      capture: designed,
      history: [{ kind: "reopened", by, text: "", at: "2026-12-14T10:00:00.000Z" }],
    });
  assertEquals(waitsForPick(reopened("dev loop")), true);
  assertEquals(summarize(reopened("dev loop")).waitingForPick, true);
  assertEquals(waitsForPick(reopened("owner")), false);
  // An ordinary comment, a settled one and a design thread still working are not waiting.
  assertEquals(waitsForPick(view(2, { status: "reopened", capture: made })), false);
  assertEquals(waitsForPick(view(3, { status: "claimed", capture: designed })), false);
  assertEquals(waitsForPick(view(4, { status: "reopened", capture: designed })), false);
});

Deno.test("threadModel: a design thread handed back after a round with nothing reads No variations, never Pick a variation", () => {
  const made = capture("Design mode: propose 3 variation(s) of this element.", "button");
  const designed = { ...made, design: { count: 3 } };
  const handedBack = (progress: string, by = "dev loop"): FeedbackView =>
    view(1, {
      status: "reopened",
      capture: designed,
      history: [
        { kind: "progress", by: "dev loop", text: progress, at: "2026-12-14T10:00:00.000Z" },
        { kind: "reopened", by, text: "", at: "2026-12-14T10:00:01.000Z" },
      ],
    });
  const none = handedBack("No variations");
  assertEquals(holdsNoVariations(none), true);
  assertEquals(waitsForPick(none), false);
  assertEquals(summarize(none).noVariations, true);
  assertEquals(summarize(none).waitingForPick, false);
  // A ready round, and a revise that held nothing new (the earlier rounds stay), still wait for a pick.
  for (const words of ["Variations ready", "No new variations"]) {
    assertEquals(holdsNoVariations(handedBack(words)), false, words);
    assertEquals(waitsForPick(handedBack(words)), true, words);
  }
  // The owner's own words, in the same text, change nothing: only the loop's line counts.
  const spoofed = view(2, {
    status: "reopened",
    capture: designed,
    history: [
      { kind: "progress", by: "owner", text: "No variations", at: "2026-12-14T10:00:00.000Z" },
      { kind: "reopened", by: "dev loop", text: "", at: "2026-12-14T10:00:01.000Z" },
    ],
  });
  assertEquals(holdsNoVariations(spoofed), false);
  // A thread the owner reopened, or one that is not a design thread, never reads it.
  assertEquals(holdsNoVariations(handedBack("No variations", "owner")), false);
  assertEquals(
    holdsNoVariations(view(3, { status: "reopened", history: none.history, capture: made })),
    false,
  );
});
