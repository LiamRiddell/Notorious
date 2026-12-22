import { assertEquals } from "@std/assert";
import { fieldIntent } from "../overlay/fieldKeys.ts";
import { MARKDOWN_LIMIT, parseBlocks } from "../overlay/markdown.ts";
import { isRunning, lastOwnerWords } from "../overlay/threadModel.ts";
import { elapsedWords, readStep, threadParts } from "../steps.ts";
import type { FeedbackView } from "../schema.ts";

Deno.test("markdown: paragraphs, headings, lists and fenced code split into blocks", () => {
  const blocks = parseBlocks(
    "# Title\n\nFirst line\nsecond line.\n\n- one\n- two\n\n1. a\n2. b\n\n```ts\nconst x = 1;\n\nconst y = 2;\n```\nafter",
  );
  assertEquals(blocks.map((block) => block.type), [
    "heading",
    "paragraph",
    "list",
    "list",
    "code",
    "paragraph",
  ]);
  assertEquals(blocks[1], { type: "paragraph", text: "First line second line." });
  assertEquals(blocks[4], { type: "code", text: "const x = 1;\n\nconst y = 2;", language: "ts" });
});

Deno.test("markdown: hostile text stays text, an open fence runs to the end, size is capped", () => {
  const script = "<script>alert(1)</script> [x](javascript:alert(1)) ![i](x) <img src=x onerror=y>";
  assertEquals(parseBlocks(script), [{ type: "paragraph", text: script }]);
  assertEquals(parseBlocks("```\nnever closed\nstill code").at(0), {
    type: "code",
    text: "never closed\nstill code",
    language: "",
  });
  const long = parseBlocks("a".repeat(MARKDOWN_LIMIT * 3));
  assertEquals(long.length, 1);
  assertEquals(long[0]?.type === "paragraph" && long[0].text.length, MARKDOWN_LIMIT);
  assertEquals(parseBlocks(""), []);
  assertEquals(parseBlocks("```<script>\nx\n```").at(0)?.type, "paragraph");
});

Deno.test("fields: Enter sends, Shift+Enter does not, Escape only leaves the field and never stops a run, Up edits the last message", () => {
  const key = (name: string, shiftKey = false, isComposing = false) => ({
    key: name,
    shiftKey,
    isComposing,
  });
  assertEquals(fieldIntent(key("Enter"), false), "send");
  assertEquals(fieldIntent(key("Enter", true), false), null);
  assertEquals(fieldIntent(key("Enter", false, true), false), null);
  // One Escape only leaves the field, empty or not: it never stops a run (#3612).
  assertEquals(fieldIntent(key("Escape"), true), "leave");
  assertEquals(fieldIntent(key("Escape"), false), "leave");
  assertEquals(fieldIntent(key("Escape", false, true), true), null);
  assertEquals(fieldIntent(key("ArrowUp"), true), "edit-last");
  assertEquals(fieldIntent(key("ArrowUp"), false), null);
  assertEquals(fieldIntent(key("ArrowUp", true), true), null);
  assertEquals(fieldIntent(key("a"), true), null);
});

const entry = (
  kind: FeedbackView["history"][number]["kind"],
  text: string,
  at = "2026-12-06T10:00:00.000Z",
) => ({
  kind,
  by: kind === "replied" ? "owner" : "agent",
  text,
  at,
});

Deno.test("steps in a thread: one line for each step in place, damaged lines are skipped, time reads plainly", () => {
  // A step is written running, then done: the thread keeps one line, in the first one's place.
  const running = JSON.stringify({
    id: "s1",
    tool: "Edit",
    label: "Editing a.ts",
    state: "running",
  });
  const done = JSON.stringify({
    id: "s1",
    tool: "Edit",
    label: "Editing a.ts",
    state: "done",
    ms: 1_250,
    diff: "- a\n+ b",
  });
  const parts = threadParts([
    entry("said", "Starting"),
    entry("step", running),
    entry("step", "not json"),
    entry("step", '{"id":"../x","tool":"t","label":"l","state":"done"}'),
    entry("step", done),
    entry("noted", "end"),
  ]);
  assertEquals(parts.map((part) => part.type), ["entry", "step", "entry"]);
  const step = parts[1];
  assertEquals(step?.type === "step" && step.step.state, "done");
  assertEquals(step?.index, 1);
  assertEquals(readStep("{"), null);
  assertEquals(readStep('{"id":"a","tool":"t","label":"l","state":"exploding"}'), null);
  assertEquals([elapsedWords(0), elapsedWords(999), elapsedWords(1_250)], [
    "0 ms",
    "999 ms",
    "1.3 s",
  ]);
});

Deno.test("thread model: the last owner words and whether a run is going", () => {
  const view: FeedbackView = {
    id: "fb-000001-abcdef",
    number: 1,
    status: "claimed",
    generation: 0,
    receivedAt: "2026-12-06T10:00:00.000Z",
    kind: "comment",
    text: "Make it bigger",
    history: [entry("replied", "Bolder too"), entry("noted", "ok")],
    eventCount: 2,
  };
  assertEquals(lastOwnerWords(view), "Bolder too");
  assertEquals(lastOwnerWords({ ...view, history: [] }), "Make it bigger");
  assertEquals(isRunning(view), true);
  assertEquals(isRunning({ ...view, status: "fixed" }), false);
});
