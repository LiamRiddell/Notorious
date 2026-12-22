import { assert, assertEquals } from "@std/assert";
import { DIFF_LIMIT, encodeStep, readStep } from "../../devFeedback/steps.ts";
import {
  changeLines,
  diffOfToolUse,
  hideSecrets,
  labelOfToolUse,
  outputOfResult,
  RUN_LIMITS,
  StepTracker,
  targetOfToolUse,
} from "../steps.ts";
import { assertFasterThan } from "#test-kit";

const toolUse = (id: unknown, name: unknown, input: unknown) =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
const toolResult = (id: string, isError = false) =>
  JSON.stringify({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError }] },
  });

/**
 * A tracker whose writes are collected, with a clock that moves 250 ms for each reading.
 */
function collected() {
  const lines: [string, string][] = [];
  let clock = 1_000;
  const tracker = new StepTracker((kind, text) => {
    lines.push([kind, text]);
    return Promise.resolve();
  }, () => (clock += 250));
  return { lines, tracker };
}

Deno.test("steps: a tool use writes a running step, its result ends it with the time it took", async () => {
  const { lines, tracker } = collected();
  tracker.feed(toolUse("toolu_1", "Read", { file_path: "D:\\x\\repo\\a.ts" }));
  tracker.feed(toolResult("toolu_1"));
  tracker.feed(toolUse("toolu_2", "Bash", { command: "deno check a.ts" }));
  tracker.feed(toolResult("toolu_2", true));
  await tracker.close("stopped");
  const steps = lines.map(([, text]) => readStep(text));
  assertEquals(steps.map((step) => `${step?.id}:${step?.state}`), [
    "toolu_1:running",
    "toolu_1:done",
    "toolu_2:running",
    "toolu_2:failed",
  ]);
  assertEquals(steps[1]?.ms, 250);
  assertEquals(steps[0]?.label, "Reading x/repo/a.ts");
});

Deno.test("steps: an edit carries its change, the agent's words become lines, open steps close", async () => {
  const { lines, tracker } = collected();
  tracker.feed(JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "text", text: "  Making the heading larger.  " }] },
  }));
  tracker.feed(toolUse("toolu_3", "Edit", {
    file_path: "a.ts",
    old_string: "const a = 1;\nconst b = 2;\nconst c = 3;",
    new_string: "const a = 1;\nconst b = 20;\nconst c = 3;",
  }));
  await tracker.close("failed");
  assertEquals(lines[0], ["said", "Making the heading larger."]);
  const edit = readStep(lines[1]?.[1] ?? "");
  assertEquals(edit?.diff, "- const b = 2;\n+ const b = 20;");
  // The step was never ended by a result, so closing the run ends it as failed.
  assertEquals(readStep(lines[2]?.[1] ?? "")?.state, "failed");
  // The ending line leaves the change to the first line, so the output has room in the event.
  assertEquals(readStep(lines[2]?.[1] ?? "")?.diff, undefined);
});

Deno.test("steps: hostile stream lines write nothing or stay text", async () => {
  const { lines, tracker } = collected();
  for (
    const raw of [
      "",
      "{",
      "null",
      '{"type":"assistant","message":{"content":"x"}}',
      '{"__proto__":{"type":"assistant"}}',
      toolUse("../../etc/passwd", "Read", {}),
      toolUse("a b", "Read", {}),
      toolUse(5, "Read", {}),
      toolUse("toolu_4", 7, {}),
      toolResult("never-started"),
    ]
  ) tracker.feed(raw);
  await tracker.close("stopped");
  assertEquals(lines, []);
  // Script-shaped words and escape sequences stay text, with control characters taken out.
  tracker.feed(
    toolUse("toolu_6", "Bash", { command: "echo <img src=x onerror=alert(1)>\u001b[31m" }),
  );
  await tracker.close("stopped");
  const step = readStep(lines[0]?.[1] ?? "");
  assert(step?.label.includes("<img src=x onerror=alert(1)>"));
  assert(!step?.label.includes("\u001b"));
});

Deno.test("steps: a run is capped in steps and spoken lines, and a change in size", async () => {
  const { lines, tracker } = collected();
  const said = (count: number) =>
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "text", text: `line ${count}` }] },
    });
  for (let count = 0; count < RUN_LIMITS.steps + 20; count++) {
    tracker.feed(toolUse(`toolu_${count}`, "Read", {}));
  }
  for (let count = 0; count < RUN_LIMITS.said + 20; count++) tracker.feed(said(count));
  await tracker.close("stopped");
  assertEquals(lines.filter(([kind]) => kind === "said").length, RUN_LIMITS.said);
  assertEquals(
    lines.filter(([kind, text]) => kind === "step" && readStep(text)?.state === "running").length,
    RUN_LIMITS.steps,
  );
  const huge = diffOfToolUse("Write", { content: "line\n".repeat(5_000) });
  assert(huge !== undefined && huge.length <= DIFF_LIMIT);
  assert(huge.includes("lines in all"));
  assertEquals(diffOfToolUse("Read", { content: "x" }), undefined);
  assertEquals(diffOfToolUse("Edit", { old_string: 5, new_string: {} }), undefined);
  assertEquals(changeLines("a\nb", "a\nb"), []);
});

Deno.test("steps: a tool's response is carried as text, cut, with secrets and control characters out", async () => {
  const { lines, tracker } = collected();
  const result = (id: string, content: unknown, isError = false) =>
    JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content }] },
    });
  tracker.feed(toolUse("toolu_a", "Bash", { command: "deno check a.ts" }));
  tracker.feed(
    result("toolu_a", [{
      type: "text",
      text: "\u001b[31mTS2304\u001b[0m <img src=x onerror=1>\nAPI_KEY=abc123 more\n" +
        "x".repeat(2_000),
    }], true),
  );
  tracker.feed(toolUse("toolu_b", "Read", { file_path: "C:\\repo\\.env" }));
  tracker.feed(result("toolu_b", "SECRET=1\nOTHER=2"));
  tracker.feed(toolUse("toolu_c", "Grep", { pattern: "titleBar" }));
  tracker.feed(result("toolu_c", "a.ts:1:x\nb.ts:2:y"));
  await tracker.close("stopped");
  const ended = lines.map(([, text]) => readStep(text)).filter((step) => step?.state !== "running");
  const bash = ended[0];
  assertEquals(bash?.state, "failed");
  assertEquals(bash?.target, "deno check a.ts");
  assert(bash?.output?.includes("TS2304 <img src=x onerror=1>"));
  assert(!bash?.output?.includes("\u001b"));
  assert(bash?.output?.includes("API_KEY=[hidden]") && !bash.output.includes("abc123"));
  assertEquals(bash?.output?.length, 700);
  assert((bash?.cut ?? 0) > 1_000);
  assertEquals(ended[1]?.output, "[hidden: the file may hold a secret]");
  assertEquals(ended[2]?.output, "a.ts:1:x\nb.ts:2:y");
  assertEquals(
    hideSecrets("token: sk-abcdefghijklmnopqrstuv and Bearer abcdefghijklmnopqrstuv"),
    "token: [hidden] and Bearer [hidden]",
  );
  // Every step line fits a thread event, with its change and its output.
  for (const [, text] of lines) assert(text.length <= 2_000, `${text.length}`);
});

Deno.test("steps: secrets are hidden in a command and a change too, and a huge response is cut fast", () => {
  const command = { command: "GH_TOKEN=ghp_abcdefghijklmnopqrstuvwx gh pr list" };
  assert(!labelOfToolUse("Bash", command).includes("ghp_abc"));
  assert(!targetOfToolUse("Bash", command)?.includes("ghp_abc"));
  const edit = { old_string: "a", new_string: "API_KEY=abc123secret" };
  assert(!diffOfToolUse("Edit", edit)?.includes("abc123secret"));
  const started = performance.now();
  const huge = outputOfResult("x-".repeat(2_000_000), undefined);
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
  assertEquals(huge?.output.length, 700);
  assert((huge?.cut ?? 0) > 3_000_000);
});

Deno.test("steps: a cut through an emoji or a line made long by escaping still reads back", () => {
  const split = "a".repeat(699) + "\u{1F600}";
  const first = outputOfResult(split, undefined);
  const line = encodeStep({
    id: "toolu_a",
    tool: "Bash",
    label: "Running a",
    state: "done",
    output: first?.output,
    cut: 5_000_000,
  });
  assertEquals(readStep(line)?.state, "done");
  const quotes = encodeStep({
    id: "toolu_b",
    tool: "Bash",
    label: "Running a",
    state: "done",
    output: '"'.repeat(700),
    diff: '"'.repeat(900),
  });
  assert(quotes.length <= 2_000);
  assertEquals(readStep(quotes)?.state, "done");
});

Deno.test("StepTracker: with quiet words the agent's text is never written, its tools still are", async () => {
  const lines: [string, string][] = [];
  const tracker = new StepTracker(
    (kind, text) => {
      lines.push([kind, text]);
      return Promise.resolve();
    },
    Date.now,
    true,
  );
  tracker.feed(JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "text", text: '{"variations":[]}' }] },
  }));
  tracker.feed(toolUse("toolu_q", "Read", { file_path: "a.ts" }));
  await tracker.close("failed");
  assertEquals(lines.filter(([kind]) => kind === "said").length, 0);
  assert(lines.some(([kind]) => kind === "step"));
});
