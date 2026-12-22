import { assertEquals } from "@std/assert";
import {
  conversationOf,
  elapsedClock,
  inlinePieces,
  nowLineOf,
  parseFixNote,
  stepTally,
  SUMMARY_FILE_LIMIT,
} from "../overlay/kit/conversation.ts";
import { popoverStateFor } from "../overlay/kit/popoverPlace.ts";
import { RUN_ANYWAY_REPLY } from "../schema.ts";
import type { FeedbackHistoryEntry, FeedbackView } from "../schema.ts";
import { encodeStep, type StepLine } from "../steps.ts";

const START = "2026-12-06T10:00:00.000Z";

function entry(
  kind: FeedbackHistoryEntry["kind"],
  text: string,
  at = START,
  by = kind === "replied" ? "owner" : "agent",
): FeedbackHistoryEntry {
  return { kind, by, text, at };
}

function step(state: StepLine["state"], id = "s1", extra: Partial<StepLine> = {}): string {
  return encodeStep({ id, tool: "Edit", label: "Editing the title bar", state, ...extra });
}

function thread(
  history: FeedbackHistoryEntry[],
  status: FeedbackView["status"] = "claimed",
): FeedbackView {
  return {
    id: "fb-000001-abcdef",
    number: 1,
    status,
    generation: 0,
    receivedAt: START,
    kind: "message",
    text: "Make the title bar taller",
    history,
    eventCount: history.length,
  };
}

Deno.test("fix note: the answer, the files and the checks are split, a missing line is absent", () => {
  const note = parseFixNote(
    "The bar is taller now.\n\nIt keeps its padding.\nFiles touched: a.ts, b.ts and 3 more.\nChecks: format passed, lint passed.",
  );
  assertEquals(note.paragraphs, ["The bar is taller now.", "It keeps its padding."]);
  assertEquals(note.files, ["a.ts", "b.ts"]);
  assertEquals(note.moreFiles, 3);
  assertEquals(note.checks, "format passed, lint passed");
  assertEquals(note.noChange, false);
  assertEquals(parseFixNote("Done."), {
    paragraphs: ["Done."],
    files: [],
    checks: null,
    noChange: false,
    moreFiles: 0,
  });
  assertEquals(parseFixNote("Nothing to do.\nNo files changed.").noChange, true);
  assertEquals(parseFixNote("").paragraphs, []);
});

Deno.test("fix note: a hostile note is capped, read as text and never throws", () => {
  const many = Array.from({ length: 500 }, (_unused, index) => `f${index}.ts`).join(", ");
  assertEquals(parseFixNote(`Files touched: ${many}.`).files.length, SUMMARY_FILE_LIMIT);
  assertEquals(parseFixNote("Files touched: __proto__, constructor.").files, [
    "__proto__",
    "constructor",
  ]);
  assertEquals(parseFixNote("Files touched: a.ts and 99999999999 more.").moreFiles, 0);
  assertEquals(parseFixNote("Checks:   .").checks, null);
  const script = "<script>alert(1)</script>\r\n\r\nsecond";
  assertEquals(parseFixNote(script).paragraphs, ["<script>alert(1)</script>", "second"]);
  assertEquals(parseFixNote("x".repeat(100_000)).paragraphs.length, 1);
});

Deno.test("conversation: words and steps of a run gather under one Claude message in order", () => {
  // One run: words, a step written running then done, a status line, the owner's reply, more words and the fix.
  const blocks = conversationOf(
    thread([
      entry("claimed", ""),
      entry("said", "Reading the title bar."),
      entry("step", step("running")),
      entry("step", step("done", "s1", { ms: 900 })),
      entry("progress", "Almost there"),
      entry("replied", "Also the logo"),
      entry("said", "Sure."),
      entry("fixed", "Taller.\nNo files changed."),
    ]),
  );
  assertEquals(blocks.map((block) => block.type), [
    "you",
    "system",
    "claude",
    "you",
    "claude",
    "summary",
  ]);
  const first = blocks[2];
  assertEquals(
    first?.type === "claude" && first.parts.map((part) => part.type),
    ["said", "step", "status"],
  );
  const last = blocks[5];
  assertEquals(last?.type === "summary" && last.noChange, true);
  assertEquals(new Set(blocks.map((block) => block.key)).size, blocks.length);
});

Deno.test("conversation: a fix with no words is a system line, and the Run anyway wait is a warning", () => {
  const fixed = conversationOf(thread([entry("fixed", "  ")], "fixed"));
  assertEquals(fixed.at(-1)?.type, "system");
  const asked = conversationOf(
    thread([
      entry("claimed", ""),
      entry("noted", `2 uncommitted file(s). Reply "${RUN_ANYWAY_REPLY}" to run anyway.`),
    ]),
  );
  const claimed = asked.find((block) => block.type === "system");
  assertEquals(claimed?.type === "system" && claimed.tone, "warning");
});

Deno.test("now line: names the running step, else Thinking, and is null when no run goes", () => {
  const running = thread([
    entry("claimed", "", "2026-12-06T10:00:00.000Z"),
    entry("step", step("running"), "2026-12-06T10:00:05.000Z"),
  ]);
  assertEquals(nowLineOf(running), {
    label: "Editing the title bar",
    since: Date.parse("2026-12-06T10:00:05.000Z"),
    runSince: Date.parse(START),
    kind: "step",
  });
  const between = thread([
    entry("claimed", ""),
    entry("step", step("done", "s1", { ms: 5 }), "2026-12-06T10:00:09.000Z"),
  ]);
  const line = nowLineOf(between);
  assertEquals(line?.kind, "thinking");
  assertEquals(line?.label, "Thinking");
  assertEquals(line?.since, Date.parse("2026-12-06T10:00:09.000Z"));
  assertEquals(nowLineOf(thread([entry("fixed", "Done.")], "fixed")), null);
  assertEquals(nowLineOf({ ...running, status: "open" }), null);
  assertEquals(nowLineOf(thread([entry("claimed", "", "not a time")]))?.since, 0);
});

Deno.test("elapsed clock: seconds under a minute, then minutes with two digits of seconds", () => {
  assertEquals(elapsedClock(0), "0 s");
  assertEquals(elapsedClock(59_999), "59 s");
  assertEquals(elapsedClock(60_000), "1 m 00 s");
  assertEquals(elapsedClock(125_000), "2 m 05 s");
  assertEquals(elapsedClock(-5_000), "0 s");
  assertEquals(elapsedClock(Number.NaN), "0 s");
});

Deno.test("step tally: counts steps by what they came to and skips words", () => {
  const blocks = conversationOf(
    thread([
      entry("said", "Go"),
      entry("step", step("done", "a")),
      entry("step", step("failed", "b")),
      entry("step", step("running", "c")),
    ]),
  );
  const claude = blocks.find((block) => block.type === "claude");
  assertEquals(claude?.type === "claude" && stepTally(claude.parts), {
    total: 3,
    failed: 1,
    running: 1,
  });
  assertEquals(stepTally([]), { total: 0, failed: 0, running: 0 });
});

Deno.test("inline pieces: marks become pieces, unmatched marks and markup stay text", () => {
  assertEquals(inlinePieces("Use `Nui.Button` and **bold** and *soft* now"), [
    { kind: "text", text: "Use " },
    { kind: "code", text: "Nui.Button" },
    { kind: "text", text: " and " },
    { kind: "bold", text: "bold" },
    { kind: "text", text: " and " },
    { kind: "italic", text: "soft" },
    { kind: "text", text: " now" },
  ]);
  assertEquals(inlinePieces("a ` b ** c"), [{ kind: "text", text: "a ` b ** c" }]);
  const script = "<img src=x onerror=y> [a](javascript:x)";
  assertEquals(inlinePieces(script), [{ kind: "text", text: script }]);
  assertEquals(inlinePieces(""), []);
});

Deno.test("popover: the card sits beside the pin and the caret stays inside its corner", () => {
  const window = { width: 1_400, height: 850 };
  const beside = popoverStateFor("a", { x: 100, y: 200, width: 24, height: 24 }, window, false);
  assertEquals(beside.side, "end");
  assertEquals(beside.caret >= 16, true);
  const edge = popoverStateFor("a", { x: 1_390, y: 5, width: 24, height: 24 }, window, true);
  assertEquals(edge.side, "start");
  assertEquals(edge.missing, true);
  const bad = popoverStateFor(
    "a",
    { x: Number.NaN, y: Number.POSITIVE_INFINITY, width: -4, height: Number.NaN },
    window,
    false,
  );
  assertEquals(
    Number.isFinite(bad.left) && Number.isFinite(bad.top) && Number.isFinite(bad.caret),
    true,
  );
});

Deno.test("conversation: the owner's Stop note is drawn as the owner's, not Claude's", () => {
  const blocks = conversationOf(
    thread([
      entry("claimed", ""),
      entry("said", "Working on it."),
      { kind: "noted", by: "owner", text: "Stopped by you.", at: START },
    ]),
  );
  assertEquals(blocks.map((block) => block.type), ["you", "system", "claude", "you"]);
});
