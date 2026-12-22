/**
 * @module
 * Tests for the plan of the chat stream run (#3178): what the stand-in says, how the two readings
 * are summarized and held to `canvas.keystroke` and `canvas.pan-zoom.fps`, and every way a run can
 * read nothing and must not pass. Nothing here starts an app.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { DESKTOP_INCLUDES } from "../../desktopApp.ts";
import { readBudgetsFile } from "../../../benchmarks/budgetCheck.ts";
import {
  chatStreamProblems,
  type ChatStreamReading,
  FIRST_WORDS,
  KEY_GAP_MS,
  MIN_FRAMES,
  MIN_KEYS,
  PIECE_DELAY_MS,
  REPLY_PIECES,
  replyPieces,
  replyText,
  reportOf,
  summarize,
  TYPED_KEYS,
} from "../../smoke/chatStreamPlan.ts";

const BUDGETS = await readBudgetsFile();

/**
 * Frame times at `hertz` for `seconds`.
 */
function frames(hertz: number, seconds: number): number[] {
  return Array.from(
    { length: Math.round(hertz * seconds) + 1 },
    (_, index) => 1_000 * index / hertz,
  );
}

/**
 * A reading that passes everything, with `over` changed.
 */
function reading(over: Partial<ChatStreamReading> = {}): ChatStreamReading {
  return {
    keyMs: Array.from({ length: 14 }, () => 6),
    frames: frames(120, 3),
    panMoved: true,
    streamingAfterKeys: true,
    streamingAfterPan: true,
    wordsWhileStreaming: true,
    wholeReply: true,
    renderedAfterKeys: true,
    renderedAfterPan: true,
    turns: 1,
    asked: true,
    ...over,
  };
}

Deno.test("the reply is many pieces, starts with the words the run waits for, and is long enough", () => {
  assertEquals(replyPieces().length, REPLY_PIECES);
  assert(replyText().startsWith(FIRST_WORDS));
  assertEquals(replyText(), replyPieces().join(""));
  // The stream outlasts the keys and the pan together, with room for the clicks between.
  const keys = TYPED_KEYS.length * KEY_GAP_MS;
  assert(REPLY_PIECES * PIECE_DELAY_MS > 3 * (keys + 3_000));
  assert(TYPED_KEYS.length >= MIN_KEYS);
  assert(/^[a-z0-9]+$/.test(TYPED_KEYS));
});

Deno.test("a good reading passes both budgets", () => {
  assertEquals(chatStreamProblems(BUDGETS, reading()), []);
});

Deno.test("summarize reads the 95th percentile of the keys and the frame rate of the pan", () => {
  const summary = summarize(
    reading({ keyMs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 100], frames: frames(60, 2) }),
  );
  assertEquals(summary.keystrokes, 10);
  assertEquals(summary.keystrokeP95Ms, 100);
  assertEquals(summary.keystrokeLongestMs, 100);
  assertEquals(summary.refreshHz, 60);
  assert(summary.lowestFps >= 59 && summary.lowestFps <= 61);
});

Deno.test("one slow key among fast ones misses the budget: the slowest key is held, not the 95th percentile", () => {
  const keys = [...Array.from({ length: 13 }, () => 6), 40];
  assertEquals(summarize(reading({ keyMs: keys })).keystrokeP95Ms, 40);
  const quiet = [...Array.from({ length: 29 }, () => 6), 40];
  // With 30 keys the 95th percentile is a fast key, and only the slowest shows the miss.
  assert(summarize(reading({ keyMs: quiet })).keystrokeP95Ms < 16);
  const problems = chatStreamProblems(BUDGETS, reading({ keyMs: quiet }));
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", "canvas.keystroke: 40 ms");
});

Deno.test("a slow key or a slow pan misses its budget by name", () => {
  const slowKeys = chatStreamProblems(
    BUDGETS,
    reading({ keyMs: Array.from({ length: 14 }, () => 30) }),
  );
  assertEquals(slowKeys.length, 1);
  assertStringIncludes(slowKeys[0] ?? "", "canvas.keystroke");
  const slowPan = chatStreamProblems(BUDGETS, reading({ frames: frames(30, 3) }));
  assertEquals(slowPan.length, 1);
  assertStringIncludes(slowPan[0] ?? "", "canvas.pan-zoom.fps");
});

Deno.test("a run that read nothing never passes", () => {
  const problems = chatStreamProblems(BUDGETS, reading({ keyMs: [], frames: [] }));
  assert(problems.some((problem) => problem.includes("canvas.keystroke: no key was measured")));
  assert(problems.some((problem) => problem.includes("canvas.pan-zoom.fps: no frame")));
  assert(problems.some((problem) => problem.includes(`fewer than ${MIN_KEYS}`)));
  assert(problems.some((problem) => problem.includes(`fewer than ${MIN_FRAMES}`)));
});

Deno.test("hostile key and frame times are left out, not read as fast", () => {
  const hostile = [Number.NaN, -5, Number.POSITIVE_INFINITY, 1e9];
  const summary = summarize(reading({ keyMs: hostile, frames: [Number.NaN, 5, 5, 1, -1] }));
  assertEquals(summary.keystrokes, 0);
  assert(Number.isNaN(summary.keystrokeP95Ms));
  assertEquals(summary.frames, 0);
  assert(chatStreamProblems(BUDGETS, reading({ keyMs: hostile })).length > 0);
});

Deno.test("every way the turn can fail to be the one asked for is a problem", () => {
  const says = (over: Partial<ChatStreamReading>, words: string) =>
    assert(
      chatStreamProblems(BUDGETS, reading(over)).some((problem) => problem.includes(words)),
      words,
    );
  says({ turns: 0 }, "not one");
  says({ turns: 2 }, "not one");
  says({ asked: false }, "stream worker");
  says({ wordsWhileStreaming: false }, "first words");
  says({ wholeReply: false }, "whole reply");
  says({ renderedAfterKeys: false }, "during the keys");
  says({ renderedAfterPan: false }, "during the pan");
  says({ streamingAfterKeys: false }, "before the keys");
  says({ streamingAfterPan: false }, "before the pan");
  says({ panMoved: false }, "did not move the camera");
});

Deno.test("an unreadable budgets file is a problem, never a pass", () => {
  for (const file of [null, {}, { budgets: [] }, "text", { budgets: "no" }]) {
    assert(chatStreamProblems(file, reading()).length > 0);
  }
});

Deno.test("the report keeps no raw times", () => {
  const report = reportOf(reading());
  assertEquals(Object.hasOwn(report, "keyMs"), false);
  assertEquals(Object.hasOwn(report, "frames"), true);
  assertEquals(report["turns"], 1);
});

Deno.test("a control that misses both budgets is reported and never fails the run", async () => {
  const slowControl = { keyMs: Array.from({ length: 14 }, () => 40), frames: frames(120, 30) };
  const withControl = reading({ control: slowControl });
  assertEquals(await chatStreamProblems(await readBudgetsFile(), withControl), []);
  const report = reportOf(withControl);
  const control = report["control"];
  assert(typeof control === "object" && control !== null);
  assertEquals(Reflect.get(control, "keystrokeLongestMs"), 40);
  assertEquals(Reflect.get(report, "keystrokeLongestMs"), 6);
});

Deno.test("a reading without a control reports none, and a slow stream still fails beside a fast control", async () => {
  assertEquals(reportOf(reading())["control"], null);
  const fastControl = { keyMs: Array.from({ length: 14 }, () => 5), frames: frames(120, 3) };
  const slowStream = reading({ control: fastControl, keyMs: Array.from({ length: 14 }, () => 30) });
  const problems = await chatStreamProblems(await readBudgetsFile(), slowStream);
  assert(problems.some((problem) => problem.includes("canvas.keystroke")));
});

Deno.test("the build carries the stream worker the run goes through", () => {
  assert(DESKTOP_INCLUDES.includes("packages/ai-providers/src/streamWorker.ts"));
});
