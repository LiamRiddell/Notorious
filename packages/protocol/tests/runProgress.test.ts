/**
 * @module
 * Run progress (runProgress.ts, agent chat step 8, ADR-0538): the topic `run/<id>`, whose ids are the
 * page's random strings, and its versioned events, each read whole as input from another thread.
 * Hostile paths: ids that are paths, prototype names or too long, words past the limit, a step
 * outcome or note nobody sent, a count that is negative or fractional, and events named for another
 * topic.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CORE_EVENTS, parseTopic, readCoreServerMessage, topicName } from "../module.ts";
import {
  MAX_RUN_TEXT,
  MAX_STEP_IDS,
  RUN_APPROVAL,
  RUN_END,
  RUN_ID_PATTERN,
  RUN_NOTE,
  RUN_PROGRESS_VERSION,
  RUN_SNAPSHOT,
  RUN_STEP_END,
  RUN_STEP_START,
  RUN_STEP_TOUCH,
  RUN_TEXT,
} from "../src/runProgress.ts";
import { check } from "@notorious/validation";

const RUN = "3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab";
const HEAD = { run: RUN, version: RUN_PROGRESS_VERSION };

Deno.test("run topic: an id is the page's own string of letters, digits, dashes and underscores", () => {
  for (const id of [RUN, "abcdefgh", "A_b-c_d-E1", "x".repeat(64)]) {
    const parsed = parseTopic(`run/${id}`);
    assert(parsed !== null, id);
    assertEquals(topicName(parsed), `run/${id}`);
    assert(RUN_ID_PATTERN.test(id), id);
  }
});

Deno.test("run topic: hostile: ids that are short, long, paths or prototype names are refused", () => {
  const refused = [
    "run",
    "run/",
    "run/short",
    `run/${"x".repeat(65)}`,
    `run/${RUN}/extra`,
    "run/../../etc/passwd",
    "run/abc def ghi",
    "run/abcdefgh\n",
    "run/abcdefgh%00",
    "run/аbcdefgh",
  ];
  for (const topic of refused) assertEquals(parseTopic(topic), null, topic);
  // A prototype word that fits the pattern is an id like any other, read as text and nothing more.
  for (const word of PROTOTYPE_WORDS) {
    const parsed = parseTopic(`run/${word}`);
    assertEquals(parsed === null ? null : parsed.id, RUN_ID_PATTERN.test(word) ? word : null, word);
  }
});

Deno.test("run events: each reads whole at its limits and carries the version and its number", () => {
  assert(check(RUN_SNAPSHOT, { ...HEAD, at: 0 }).ok);
  assert(check(RUN_TEXT, { ...HEAD, at: 1, text: "x".repeat(MAX_RUN_TEXT) }).ok);
  assert(
    check(RUN_STEP_START, { ...HEAD, at: 2, step: "call_1", name: "board.block.add", count: 1 }).ok,
  );
  for (const outcome of ["done", "refused", "failed", "closed"]) {
    assert(
      check(RUN_STEP_END, { ...HEAD, at: 3, step: "call_1", outcome, sentence: "" }).ok,
      outcome,
    );
  }
  assert(
    check(RUN_APPROVAL, { ...HEAD, at: 4, request: "r1", status: "waiting", steps: ["call_0"] }).ok,
  );
  for (const note of ["waiting", "no-tools", "no-streaming-usage", "no-streaming"]) {
    assert(check(RUN_NOTE, { ...HEAD, at: 5, note }).ok, note);
  }
  for (const outcome of ["answered", "stopped", "step-limit", "failed"]) {
    assert(check(RUN_END, { ...HEAD, at: 6, outcome, code: null }).ok, outcome);
  }
});

Deno.test("run events: hostile: words past the limit, unknown outcomes, bad numbers and extra fields are refused", () => {
  const text = { ...HEAD, at: 1, text: "x" };
  assertFalse(check(RUN_TEXT, { ...text, text: "x".repeat(MAX_RUN_TEXT + 1) }).ok);
  assertFalse(check(RUN_TEXT, { ...text, at: 0 }).ok);
  assertFalse(check(RUN_TEXT, { ...text, at: 1.5 }).ok);
  assertFalse(check(RUN_TEXT, { ...text, at: -1 }).ok);
  assertFalse(check(RUN_TEXT, { ...text, run: "../etc" }).ok);
  assertFalse(check(RUN_TEXT, { ...text, extra: true }).ok);
  assertFalse(check(RUN_TEXT, { ...text, version: 1.5 }).ok);
  assertFalse(
    check(RUN_STEP_END, { ...HEAD, at: 3, step: "a", outcome: "__proto__", sentence: "" }).ok,
  );
  assertFalse(check(RUN_STEP_START, { ...HEAD, at: 2, step: "", name: "x", count: 1 }).ok);
  assertFalse(check(RUN_STEP_START, { ...HEAD, at: 2, step: "a", name: "x", count: -1 }).ok);
  assertFalse(check(RUN_NOTE, { ...HEAD, at: 5, note: "constructor" }).ok);
  assertFalse(check(RUN_END, { ...HEAD, at: 6, outcome: "maybe", code: null }).ok);
  assertFalse(check(RUN_TEXT, null).ok);
  assertFalse(check(RUN_TEXT, "run.text").ok);
});

Deno.test("run events: a version the build does not know still reads, so the page can refuse it by name", () => {
  assert(check(RUN_TEXT, { run: RUN, version: 2, at: 1, text: "x" }).ok);
});

Deno.test("run events: the core's events are read on the run topic only", () => {
  for (
    const name of [
      "run.text",
      "run.step.start",
      "run.step.touch",
      "run.step.end",
      "run.approval",
      "run.note",
      "run.end",
      "run.snapshot",
    ]
  ) {
    assertEquals(CORE_EVENTS.get(name)?.topic, "run", name);
  }
  const read = readCoreServerMessage({
    type: "event",
    topic: `run/${RUN}`,
    seq: 2,
    name: "run.text",
    data: { ...HEAD, at: 1, text: "Hello" },
  });
  assert(read.ok);
  // The same event on another topic is refused, and so is data that does not read.
  assertFalse(
    readCoreServerMessage({
      type: "event",
      topic: "app",
      seq: 1,
      name: "run.text",
      data: { ...HEAD, at: 1, text: "x" },
    }).ok,
  );
  assertFalse(
    readCoreServerMessage({
      type: "event",
      topic: `run/${RUN}`,
      seq: 1,
      name: "run.text",
      data: { ...HEAD, at: 1, text: 5 },
    }).ok,
  );
});

const TOUCH = {
  ...HEAD,
  at: 3,
  step: "call_1",
  tool: "board_block_move",
  title: "Move a block",
  ids: ["b1", "b2"],
  total: 2,
  label: "",
  kind: "",
};

Deno.test("run.step.touch: a step's tool, ids and label read; the ids are capped", () => {
  assert(check(RUN_STEP_TOUCH, TOUCH).ok);
  assert(check(RUN_STEP_TOUCH, { ...TOUCH, ids: [], total: 0 }).ok);
  assert(
    check(RUN_STEP_TOUCH, {
      ...TOUCH,
      ids: Array.from({ length: MAX_STEP_IDS }, (_, i) => `b${i}`),
    }).ok,
  );
});

Deno.test("run.step.touch: hostile: too many ids, empty ids, a negative or fractional total, long words and a missing step are refused", () => {
  const many = Array.from({ length: MAX_STEP_IDS + 1 }, (_, i) => `b${i}`);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, ids: many }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, ids: [""] }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, ids: ["x".repeat(65)] }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, total: -1 }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, total: 1.5 }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, label: "x".repeat(41) }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, kind: "x".repeat(25) }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, step: "" }).ok);
  assertFalse(check(RUN_STEP_TOUCH, { ...TOUCH, ids: "b1" }).ok);
});
