/**
 * @module
 * The progress line of a Code Mode run in the chat (codeRunLine.tsx, messageLog.tsx, #3561),
 * rendered on the server: the line while a run is running, its count and last line, the part that is
 * never announced, the line gone when the run ends or leaves the feed, and hostile text from a
 * script (markup, prototype words, a very long line, a thousand runs).
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  CodeRunLine,
  type CodeRunView,
  MAX_CODE_RUN_LINES,
  runningRuns,
} from "../src/codeRunLine.tsx";
import { ChatStore } from "../src/chatStore.ts";
import { rowsOf } from "../src/messageLog.tsx";

const run = (id: number, over: Partial<CodeRunView> = {}): CodeRunView => ({
  id,
  agent: "Rae",
  phase: "running",
  lines: 3,
  lastLine: "moved 12 blocks",
  ...over,
});

Deno.test("running runs: only runs still running, the newest three, oldest first", () => {
  const runs = [1, 2, 3, 4, 5].map((id) => run(id));
  assertEquals(runningRuns(runs).map((one) => one.id), [3, 4, 5]);
  assertEquals(runningRuns(runs).length, MAX_CODE_RUN_LINES);
  assertEquals(runningRuns([run(1, { phase: "done" }), run(2, { phase: "failed" })]), []);
  assertEquals(runningRuns([run(1, { phase: "preview" })]), []);
  assertEquals(runningRuns(undefined), []);
});

Deno.test("running runs: a feed of a thousand runs costs the log three rows (hostile)", () => {
  const many = Array.from({ length: 1000 }, (_, id) => run(id + 1));
  assertEquals(runningRuns(many).length, 3);
});

Deno.test("the line names the agent, counts the output and shows the last line", () => {
  const markup = renderToStaticMarkup(<CodeRunLine run={run(1)} />);
  assertStringIncludes(markup, "Rae is running a script");
  assertStringIncludes(markup, "3 lines of output");
  assertStringIncludes(markup, "moved 12 blocks");
  assertStringIncludes(markup, 'role="status"');
});

Deno.test("the count and the last line are in a part that is never announced", () => {
  const markup = renderToStaticMarkup(<CodeRunLine run={run(1)} />);
  const quiet = markup.indexOf('aria-live="off"');
  assert(quiet > markup.indexOf("Rae is running a script"));
  assert(markup.indexOf("3 lines of output") > quiet);
  assert(markup.indexOf("moved 12 blocks") > quiet);
});

Deno.test("no output yet says so, and no last line draws none; one line is singular", () => {
  const none = renderToStaticMarkup(<CodeRunLine run={run(1, { lines: 0, lastLine: "" })} />);
  assertStringIncludes(none, "No output yet");
  assertFalse(none.includes("data-code-run-last"));
  assertStringIncludes(
    renderToStaticMarkup(<CodeRunLine run={run(1, { lines: 1 })} />),
    "1 line of output",
  );
});

Deno.test("text from a script is drawn as text, never as markup (hostile)", () => {
  const attack = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const markup = renderToStaticMarkup(
    <CodeRunLine run={run(1, { lastLine: attack, agent: attack })} />,
  );
  assertFalse(markup.includes("<script>"));
  assertFalse(markup.includes("<img"));
  assertStringIncludes(markup, "&lt;script&gt;");
  for (const word of PROTOTYPE_WORDS) {
    const named = renderToStaticMarkup(
      <CodeRunLine run={run(1, { lastLine: word, agent: word })} />,
    );
    assertStringIncludes(named, "is running a script");
  }
  const long = renderToStaticMarkup(<CodeRunLine run={run(1, { lastLine: "x".repeat(200) })} />);
  assertStringIncludes(long, "line-clamp-2");
});

Deno.test("the log adds a row for a running run, and the row goes when the run leaves the feed", () => {
  const chat = new ChatStore();
  const session = chat.snapshot().session;
  assertEquals(rowsOf(session, [run(1)]).map((row) => row.kind), ["codeRun"]);
  assertEquals(rowsOf(session, [run(1, { phase: "done" })]), []);
  assertEquals(rowsOf(session, []), []);
  assertEquals(rowsOf(session), []);
  chat.beginTurn("Go", [], "Sam");
  const turn = chat.snapshot().session;
  assertEquals(rowsOf(turn, [run(7)]).map((row) => row.kind), ["person", "thinking", "codeRun"]);
});
