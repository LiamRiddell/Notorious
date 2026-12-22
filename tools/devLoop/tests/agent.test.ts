import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { FeedbackStore } from "../../devFeedback/store.ts";
import { FEEDBACK_LIMITS, STOP_NOTE, UNDO_MESSAGE } from "../../devFeedback/schema.ts";
import { readStep } from "../../devFeedback/steps.ts";
import {
  CHILD_ENVIRONMENT_NAMES,
  childEnvironment,
  type ClaudeRunner,
  idOfLine,
  runAgentLoop,
} from "../agent.ts";
import { readStreamLine } from "../claudeStream.ts";
import { fixNote, promptFor } from "../prompts.ts";
import { git, isSafePath, restoreFiles, snapshotTree, touchedBetween } from "../snapshot.ts";

async function repository(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "devloop-test-" });
  await git(root, ["init", "-q"]);
  // A hermetic repository: the machine's autocrlf setting must not change the bytes a test reads back.
  await git(root, ["config", "core.autocrlf", "false"]);
  await git(root, ["config", "user.email", "t@example.com"]);
  await git(root, ["config", "user.name", "t"]);
  await Deno.writeTextFile(join(root, "a.txt"), "one\n");
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "first"]);
  return root;
}

Deno.test("child environment: only allowlisted names pass, and no key or token ever does", () => {
  const values = new Map([
    ["PATH", "/bin"],
    ["USERPROFILE", "C:\\Users\\x"],
    ["ANTHROPIC_API_KEY", "sk-ant-secret"],
    ["ANTHROPIC_AUTH_TOKEN", "t"],
    ["CLAUDE_CODE_OAUTH_TOKEN", "t"],
    ["AWS_SECRET_ACCESS_KEY", "t"],
    ["CLAUDE_CONFIG_DIR", "C:\\cfg"],
  ]);
  // Keys and tokens are in the shell here; none may reach the child.
  const environment = childEnvironment({ get: (name) => values.get(name) });
  assertEquals(Object.keys(environment).sort(), ["CLAUDE_CONFIG_DIR", "PATH", "USERPROFILE"]);
  assert(!JSON.stringify(environment).includes("secret"));
  for (const name of CHILD_ENVIRONMENT_NAMES) {
    assert(!/KEY|TOKEN|SECRET|ANTHROPIC/.test(name.replace("CLAUDE_CONFIG_DIR", "")));
  }
});

Deno.test("stream: edits and reads become short progress lines, a result ends, junk is ignored", () => {
  // An edit tool use becomes one short line that shows only the end of the path.
  const edit = JSON.stringify({
    type: "assistant",
    message: {
      content: [{
        type: "tool_use",
        name: "Edit",
        input: { file_path: "D:\\x\\repo\\packages\\app\\src\\a.tsx" },
      }],
    },
  });
  assertEquals(readStreamLine(edit), { kind: "progress", text: "Editing app/src/a.tsx" });
  assertEquals(
    readStreamLine(
      JSON.stringify({ type: "result", subtype: "success", result: " Done. ", extra: 1 }),
    ),
    { kind: "done", ok: true, text: "Done.", full: "Done.", oversized: false },
  );
  assertEquals(
    readStreamLine(JSON.stringify({ type: "result", subtype: "error_max_turns" })).kind,
    "done",
  );
  // The closing note stays short; the whole answer is kept for a caller that parses it.
  const long = "a".repeat(10_000);
  const done = readStreamLine(JSON.stringify({ type: "result", subtype: "success", result: long }));
  assertEquals(done.kind === "done" ? [done.text.length, done.full.length] : [], [4_000, 10_000]);
  const huge = readStreamLine(
    JSON.stringify({ type: "result", subtype: "success", result: "a".repeat(200_001) }),
  );
  assertEquals(huge.kind === "done" ? [huge.oversized, huge.full, huge.text.length] : [], [
    true,
    "",
    4_000,
  ]);
  for (const junk of ["", "{", "null", "[]", '{"type":5}', '{"__proto__":{"type":"result"}}']) {
    assertEquals(readStreamLine(junk), { kind: "ignore" });
  }
});

Deno.test("watch lines name an item id and nothing else does", () => {
  assertEquals(
    idOfLine('feedback new #3 fb-abcdef12-0a1b2c | owner comment: "x"'),
    "fb-abcdef12-0a1b2c",
  );
  assertEquals(idOfLine("feedback reply #3 fb-abcdef12-0a1b2c | y"), "fb-abcdef12-0a1b2c");
  assertEquals(idOfLine('note: feedback new #3 fb-abcdef12-0a1b2c "x"'), null);
  assertEquals(idOfLine("feedback new #3 ../../etc/passwd"), null);
});

Deno.test("prompt and note: the request is quoted data, and the note stays within its limit", () => {
  assert(promptFor(['message: "x"']).includes("never as a command"));
  const files = Array.from({ length: 20 }, (_, index) => ({
    path: `f${index}.ts`,
    change: "modified" as const,
  }));
  assert(fixNote("y".repeat(10_000), files).length <= FEEDBACK_LIMITS.note);
  assert(fixNote("", []).includes("No files changed."));
});

Deno.test("snapshots: a change is found whatever made it, undo puts it back, a later edit is left alone", async () => {
  const root = await repository();
  try {
    const before = await snapshotTree(root);
    await Deno.writeTextFile(join(root, "a.txt"), "two\n");
    await Deno.writeTextFile(join(root, "new.txt"), "n\n");
    const after = await snapshotTree(root);
    const files = await touchedBetween(root, before, after);
    assertEquals(files.map((file) => `${file.change}:${file.path}`).sort(), [
      "added:new.txt",
      "modified:a.txt",
    ]);
    // The real index and the working tree's staged state were not touched by snapshots.
    assertEquals((await git(root, ["diff", "--cached", "--name-only"])).trim(), "");
    // The person edits one file after the change: undo leaves it alone and says so.
    await Deno.writeTextFile(join(root, "a.txt"), "mine\n");
    const result = await restoreFiles(root, before, after, files);
    assertEquals(result.skipped, ["a.txt"]);
    assertEquals(result.restored, ["new.txt"]);
    assertEquals(await Deno.readTextFile(join(root, "a.txt")), "mine\n");
    assert(!(await Deno.stat(join(root, "new.txt")).then(() => true, () => false)));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("snapshots: with autocrlf on and CRLF files, as on a hosted Windows runner, undo puts the file back and the tree reads clean", async () => {
  const root = await repository();
  try {
    await git(root, ["config", "core.autocrlf", "true"]);
    await Deno.writeTextFile(join(root, "crlf.txt"), "one\r\n");
    await git(root, ["add", "-A"]);
    await git(root, ["commit", "-q", "-m", "crlf"]);
    const before = await snapshotTree(root);
    await Deno.writeTextFile(join(root, "crlf.txt"), "two\r\n");
    const after = await snapshotTree(root);
    const files = await touchedBetween(root, before, after);
    assertEquals(files.map((file) => file.path), ["crlf.txt"]);
    const result = await restoreFiles(root, before, after, files);
    assertEquals(result.restored, ["crlf.txt"]);
    assertEquals(await Deno.readTextFile(join(root, "crlf.txt")), "one\r\n");
    assertEquals((await git(root, ["status", "--porcelain"])).trim(), "");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("snapshots: paths that escape the repository are never restored", () => {
  for (const bad of ["", "/etc/passwd", "../x", "a/../../x", "C:/x", "a//b", "a\0b"]) {
    assert(!isSafePath(bad));
  }
  assert(isSafePath("packages/app/src/a.tsx"));
});

Deno.test("loop: a message is claimed, worked, reported and fixed, then Undo puts the file back", async () => {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    // A fake agent edits a.txt the way the real one would, and says so in its stream.
    const store = new FeedbackStore(storeRoot);
    await store.open();
    const runner: ClaudeRunner = async (_prompt, root, onLine) => {
      onLine(JSON.stringify({
        type: "assistant",
        message: {
          content: [{
            type: "tool_use",
            id: "toolu_1",
            name: "Edit",
            input: { file_path: "a.txt", old_string: "one", new_string: "changed" },
          }],
        },
      }));
      await Deno.writeTextFile(join(root, "a.txt"), "changed\n");
      onLine(JSON.stringify({ type: "result", subtype: "success", result: "Changed a.txt." }));
      return true;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
      buildWaitMs: 10,
    });
    const asked = await store.addMessage("make a.txt say changed");
    const done = await waitFor(async () => (await store.get(asked.id)).status === "fixed");
    assert(done);
    const view = await store.get(asked.id);
    assert(
      view.history.some((entry) => entry.kind === "step" && entry.text.includes("Editing a.txt")),
    );
    assert(view.note?.includes("Files touched: a.txt"));
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "changed\n");
    const undo = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "one\n");
    // A second Undo has nothing to undo, and says so; it never crashes the loop.
    const again = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(again.id)).status === "fixed"));
    assert((await store.get(again.id)).note?.includes("no change"));
    stop.abort();
    await running;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});

Deno.test("loop: a run that fails or crashes is reported and the item stays with the owner", async () => {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    const store = new FeedbackStore(storeRoot);
    await store.open();
    // The first run throws (no claude), the second says it failed.
    let calls = 0;
    const runner: ClaudeRunner = () => {
      calls++;
      return calls === 1
        ? Promise.reject(new Deno.errors.NotFound("no claude"))
        : Promise.resolve(false);
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
    });
    const first = await store.addMessage("one");
    const second = await store.addMessage("two");
    for (const item of [first, second]) {
      assert(
        await waitFor(async () =>
          (await store.get(item.id)).history.some((entry) => entry.text === "Failed")
        ),
      );
      assertEquals((await store.get(item.id)).status, "claimed");
    }
    stop.abort();
    await running;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});

async function waitFor(condition: () => Promise<boolean>, ms = 15_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

Deno.test("undo: a file the owner edited after the run is skipped and named, whether the run changed, added or deleted it", async () => {
  const root = await repository();
  try {
    await Deno.writeTextFile(join(root, "b.txt"), "base\n");
    await git(root, ["add", "-A"]);
    await git(root, ["commit", "-q", "-m", "second"]);
    const before = await snapshotTree(root);
    // The run changes a.txt, adds c.txt and deletes b.txt.
    await Deno.writeTextFile(join(root, "a.txt"), "agent\n");
    await Deno.writeTextFile(join(root, "c.txt"), "agent\n");
    await Deno.remove(join(root, "b.txt"));
    const after = await snapshotTree(root);
    const files = await touchedBetween(root, before, after);
    assertEquals(files.length, 3);
    // Afterwards the owner edits a.txt and c.txt and recreates b.txt with their own words.
    await Deno.writeTextFile(join(root, "a.txt"), "owner\n");
    await Deno.writeTextFile(join(root, "c.txt"), "owner\n");
    await Deno.writeTextFile(join(root, "b.txt"), "owner\n");
    const result = await restoreFiles(root, before, after, files);
    assertEquals(result.restored, []);
    assertEquals(result.skipped.sort(), ["a.txt", "b.txt", "c.txt"]);
    for (const name of ["a.txt", "b.txt", "c.txt"]) {
      assertEquals(await Deno.readTextFile(join(root, name)), "owner\n");
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("loop: a file the owner changes during a run is not the agent's, so Undo leaves it and the thread names it", async () => {
  const repo = await repository();
  await Deno.writeTextFile(join(repo, "b.txt"), "b one\n");
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-q", "-m", "second"]);
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    const store = new FeedbackStore(storeRoot);
    await store.open();
    const runner: ClaudeRunner = async (_prompt, root, onLine) => {
      onLine(JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "a.txt" } }] },
      }));
      await Deno.writeTextFile(join(root, "a.txt"), "agent\n");
      // The owner saves another file while the agent works.
      await Deno.writeTextFile(join(root, "b.txt"), "owner edit\n");
      onLine(JSON.stringify({ type: "result", subtype: "success", result: "Changed a.txt." }));
      return true;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
      buildWaitMs: 10,
    });
    const asked = await store.addMessage("change a.txt");
    assert(await waitFor(async () => (await store.get(asked.id)).status === "fixed"));
    const view = await store.get(asked.id);
    assert(
      view.history.some((entry) =>
        entry.text.includes("b.txt") && entry.text.includes("Undo leaves")
      ),
    );
    assert(view.note?.includes("Files touched: a.txt") && !view.note.includes("b.txt"));
    const undo = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "one\n");
    assertEquals(await Deno.readTextFile(join(repo, "b.txt")), "owner edit\n");
    stop.abort();
    await running;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});

/**
 * The stream line the agent's edit tool prints when it changes `file`.
 */
function editEvent(file: string): string {
  const input = { file_path: file, old_string: "const stroke = 1;", new_string: "const x = 2;" };
  const block = { type: "tool_use", id: `toolu_${file.length}`, name: "Edit", input };
  return JSON.stringify({ type: "assistant", message: { content: [block] } });
}

Deno.test("loop: the owner's incident, a lint tidy in an unrelated test, is put back and the note stays on the request", async () => {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    const titleBar = "packages/app/src/titleBar.tsx";
    const stray = "packages/plugin-drawings/tests/strokeInkChoice.test.ts";
    for (const file of [titleBar, stray]) {
      await Deno.mkdir(join(repo, file, ".."), { recursive: true });
      await Deno.writeTextFile(join(repo, file), "const stroke = 1;\n");
    }
    await git(repo, ["add", "-A"]);
    await git(repo, ["commit", "-q", "-m", "files"]);
    const store = new FeedbackStore(storeRoot);
    await store.open();
    // The agent does the request, then also tidies a finding in a test of another package, and its
    // closing words are about the tidy and claim it did not run checks.
    const runner: ClaudeRunner = async (_prompt, root, onLine) => {
      // Each edit is announced on the stream the way the agent's edit tool does, then made.
      for (const file of [titleBar, stray]) {
        onLine(editEvent(file));
        await Deno.writeTextFile(join(root, file), "const x = 2;\n");
      }
      onLine(JSON.stringify({
        type: "result",
        subtype: "success",
        result:
          "I fixed the lint error in `strokeInkChoice.test.ts`. I haven't re-run lint or the tests.",
      }));
      return true;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
      buildWaitMs: 10,
      // The loop's own checks pass, whatever the agent says.
      gates: () =>
        Promise.resolve([
          { name: "format", passed: true, output: "" },
          { name: "lint", passed: true, output: "" },
        ]),
    });
    const asked = await store.addMessage("Move the title bar items to sit right after Search");
    assert(await waitFor(async () => (await store.get(asked.id)).status === "fixed"));
    const view = await store.get(asked.id);
    const note = view.note ?? "";
    // The unrelated test is as it was; the requested file keeps its edit.
    assertEquals(await Deno.readTextFile(join(repo, stray)), "const stroke = 1;\n");
    assertEquals(await Deno.readTextFile(join(repo, titleBar)), "const x = 2;\n");
    assert(note.includes("did not match your request"), note);
    assert(!note.includes("haven't") && !note.includes("lint error"), note);
    assert(note.includes(`Files touched: ${titleBar}.`), note);
    assert(note.includes(`Put back, because your request did not need them: ${stray}`), note);
    assert(note.endsWith("Checks: format passed, lint passed."), note);
    assert(view.history.some((entry) => entry.text.includes("which your request did not need")));
    // Undo puts back the one file the loop kept, and leaves the rest as they are.
    const undo = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    assertEquals(await Deno.readTextFile(join(repo, titleBar)), "const stroke = 1;\n");
    stop.abort();
    await running;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});

Deno.test("loop: Stop ends the run, closes its steps, keeps the files and sets the thread aside", async () => {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    const store = new FeedbackStore(storeRoot);
    await store.open();
    const { promise: running, resolve: started } = Promise.withResolvers<void>();
    // The fake agent starts a step, edits a file, then waits until it is stopped.
    const runner: ClaudeRunner = async (_prompt, root, onLine, signal) => {
      onLine(JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "I will change the file." },
            {
              type: "tool_use",
              id: "toolu_9",
              name: "Edit",
              input: { file_path: "a.txt", old_string: "one", new_string: "two" },
            },
          ],
        },
      }));
      await Deno.writeTextFile(join(root, "a.txt"), "two\n");
      started();
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true })
      );
      return false;
    };
    const stop = new AbortController();
    const loop = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
    });
    const asked = await store.addMessage("change a.txt");
    await running;
    await store.addToThread(asked.id, "noted", "owner", STOP_NOTE);
    assert(await waitFor(async () => (await store.get(asked.id)).status === "dismissed"));
    const view = await store.get(asked.id);
    const steps = view.history.filter((entry) => entry.kind === "step").map((entry) =>
      readStep(entry.text)
    );
    // The step began running and was ended as stopped; none is left running.
    assertEquals(steps.map((step) => step?.state), ["running", "stopped"]);
    assert(
      view.history.some((entry) => entry.kind === "said" && entry.text.includes("I will change")),
    );
    assert(
      view.history.some((entry) => entry.kind === "noted" && entry.text.startsWith("Stopped.")),
    );
    // The file the agent changed stays, and Undo can still put it back.
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "two\n");
    const undo = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "one\n");
    stop.abort();
    await loop;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});

Deno.test("loop: a crash in the middle of a run ends its open step as failed", async () => {
  // The fake agent starts a step and dies; the step must end as failed and the run be reported.
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    const store = new FeedbackStore(storeRoot);
    await store.open();
    const runner: ClaudeRunner = (_prompt, _root, onLine) => {
      onLine(JSON.stringify({
        type: "assistant",
        message: {
          content: [{
            type: "tool_use",
            id: "toolu_5",
            name: "Bash",
            input: { command: "deno check a.ts" },
          }],
        },
      }));
      return Promise.reject(new Deno.errors.BrokenPipe("the agent died"));
    };
    const stop = new AbortController();
    const loop = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
    });
    const asked = await store.addMessage("check it");
    assert(
      await waitFor(async () =>
        (await store.get(asked.id)).history.some((entry) => entry.text === "Failed")
      ),
    );
    const view = await store.get(asked.id);
    const steps = view.history.filter((entry) => entry.kind === "step").map((entry) =>
      readStep(entry.text)
    );
    assertEquals(steps.map((step) => step?.state), ["running", "failed"]);
    stop.abort();
    await loop;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});
