import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { FeedbackStore } from "../../devFeedback/store.ts";
import { RUN_ANYWAY_REPLY, UNDO_MESSAGE } from "../../devFeedback/schema.ts";
import { type ClaudeRunner, runAgentLoop } from "../agent.ts";
import {
  decide,
  DENY_RULES,
  guardSettings,
  SEARCH_EXAMPLES,
  SEARCH_EXTENSION_LIST,
  SEARCH_TYPES,
  searchGuidance,
} from "../safety.ts";
import { dirtyFiles, git } from "../snapshot.ts";

const ROOT = Deno.build.os === "windows" ? "C:\\work\\repo" : "/work/repo";
const tool = (tool_name: string, tool_input: unknown) => ({ tool_name, tool_input });

Deno.test("guard: edits inside the repository pass, anything outside or secret is refused", () => {
  assert(decide(ROOT, tool("Edit", { file_path: join(ROOT, "packages", "app", "a.tsx") })).allowed);
  assert(decide(ROOT, tool("Write", { file_path: "packages/app/new.ts" })).allowed);
  for (
    const path of [
      join(ROOT, "..", "other", "a.ts"),
      "../x.ts",
      "..\\x.ts",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      ".git/config",
      ".claude/settings.json",
      ".env",
      "apps/.env.local",
      "keys/server.pem",
      "a\0b.ts",
    ]
  ) {
    assertEquals(decide(ROOT, tool("Write", { file_path: path })).allowed, false, path);
  }
  assertEquals(decide(ROOT, tool("Edit", {})).allowed, false);
  assertEquals(decide(ROOT, tool("Read", { file_path: ".env" })).allowed, false);
  assert(decide(ROOT, tool("Read", { file_path: "deno.json" })).allowed);
});

Deno.test("guard: shell commands cannot push, rewrite history, delete, send or leave the repository", () => {
  // Each of these must be refused, then the read only ones must pass.
  for (
    const command of [
      "git push origin main",
      "git -C . reset --hard",
      "git clean -fdx",
      "git checkout -- .",
      "git stash",
      "git commit -am x",
      "rm -rf packages",
      "del /s x",
      "Remove-Item -Recurse x",
      "curl https://example.com",
      "deno fmt ../other",
      "deno check C:\\Windows\\x.ts",
      "deno check ~/x.ts",
      "cat .env",
      "deno check a.ts; rm a.ts",
      "powershell -c x",
    ]
  ) {
    assertEquals(decide(ROOT, tool("Bash", { command })).allowed, false, command);
  }
  for (const command of ["deno check tools/a.ts", "git status", "git diff --stat", "git log -3"]) {
    assert(decide(ROOT, tool("Bash", { command })).allowed, command);
  }
});

Deno.test("guard: a call that is not a tool call, or has hostile fields, is refused", () => {
  for (
    const call of [null, 5, "x", [], {}, { tool_name: 5 }, {
      tool_name: "Bash",
      tool_input: { command: 5 },
    }]
  ) {
    assertEquals(decide(ROOT, call).allowed, false);
  }
  // Inherited names do not count as tools or fields, and an unknown tool is refused.
  assertEquals(decide(ROOT, tool("constructor", {})).allowed, false);
  assertEquals(
    decide(ROOT, { tool_name: "Edit", tool_input: JSON.parse('{"__proto__":{"file_path":"x"}}') })
      .allowed,
    false,
  );
});

Deno.test("settings: the deny list and the hook that runs the guard are in the file", () => {
  const settings = JSON.parse(guardSettings(ROOT));
  assertEquals(settings.permissions.deny, [...DENY_RULES]);
  assert(DENY_RULES.includes("Bash(git push:*)"));
  const hook = settings.hooks.PreToolUse[0];
  assertEquals(hook.matcher, "*");
  assert(hook.hooks[0].command.includes("guard.ts"));
});

async function repository(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "devloop-safe-" });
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

async function waitFor(condition: () => Promise<boolean>, ms = 15_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

Deno.test("loop: a dirty checkout is not touched until the owner replies Run anyway; a failed run still undoes", async () => {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    await Deno.writeTextFile(join(repo, "mine.txt"), "uncommitted\n");
    assertEquals(await dirtyFiles(repo), ["mine.txt"]);
    const store = new FeedbackStore(storeRoot);
    await store.open();
    let runs = 0;
    let settings: string | undefined;
    // The run edits a file and then fails, as a crashed agent would.
    const runner: ClaudeRunner = async (_prompt, root, onLine, _signal, settingsPath) => {
      runs++;
      settings = settingsPath;
      onLine(JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "a.txt" } }] },
      }));
      await Deno.writeTextFile(join(root, "a.txt"), "half done\n");
      return false;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
    });
    const asked = await store.addMessage("change a");
    assert(
      await waitFor(async () =>
        (await store.get(asked.id)).history.some((entry) =>
          entry.text.includes("uncommitted file(s): mine.txt")
        )
      ),
    );
    assertEquals(runs, 0);
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "one\n");
    // Any other reply does not start it; the exact confirmation does.
    await store.addToThread(asked.id, "replied", "owner", "sure, why not");
    await new Promise((done) => setTimeout(done, 400));
    assertEquals(runs, 0);
    await store.addToThread(asked.id, "replied", "owner", RUN_ANYWAY_REPLY);
    assert(await waitFor(() => Promise.resolve(runs === 1)));
    assert(settings?.includes("devloop.") && settings.endsWith(".settings.json"));
    assert(
      await waitFor(async () =>
        (await store.get(asked.id)).history.some((entry) => entry.text === "Failed")
      ),
    );
    // The failed run's edit is undone, and the owner's own uncommitted file is untouched.
    const undo = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "one\n");
    assertEquals(await Deno.readTextFile(join(repo, "mine.txt")), "uncommitted\n");
    stop.abort();
    await running;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});

/**
 * A store whose reads are slow, so two replies written a moment apart are read together and reach
 * the loop as two lines from one pass.
 */
class SlowReadStore extends FeedbackStore {
  override async list() {
    await new Promise((done) => setTimeout(done, 900));
    return await super.list();
  }
}

Deno.test("loop: a reply that is not the confirmation is not mistaken for it when both are read together, and the run starts once", async () => {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    await Deno.writeTextFile(join(repo, "mine.txt"), "uncommitted\n");
    const store = new SlowReadStore(storeRoot);
    await store.open();
    let runs = 0;
    const runner: ClaudeRunner = () => {
      runs++;
      return Promise.resolve(true);
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      run: runner,
      statusPath: join(storeRoot, "missing.json"),
    });
    const asked = await store.addMessage("change a");
    assert(
      await waitFor(async () =>
        (await store.get(asked.id)).history.some((entry) =>
          entry.text.includes("uncommitted file(s): mine.txt")
        )
      ),
    );
    // Both replies land inside one slow read, so the loop gets two reply lines at once.
    await store.addToThread(asked.id, "replied", "owner", "sure, why not");
    await store.addToThread(asked.id, "replied", "owner", RUN_ANYWAY_REPLY);
    assert(await waitFor(() => Promise.resolve(runs >= 1)));
    // A second run would start once the first has ended; give it the time it needs to show itself.
    await new Promise((done) => setTimeout(done, 3000));
    assertEquals(runs, 1);
    stop.abort();
    await running;
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(storeRoot, { recursive: true });
  }
});

Deno.test("settings: the hook command has no backslash and no trailing slash, whatever the root looks like", () => {
  const slash = String.fromCharCode(92);
  const windows = ["D:", "tmp", "repo", ""].join(slash);
  for (const root of [windows, "D:/tmp/repo/", "D:/tmp/repo//", "/work/repo/"]) {
    const command: string = JSON.parse(guardSettings(root)).hooks.PreToolUse[0].hooks[0].command;
    assert(!command.includes(slash), command);
    assert(command.endsWith('repo" || exit 2'), command);
    assert(!command.includes('/"'), command);
  }
});

Deno.test("guard: third review inputs are refused (subagents, dot words, folders to fmt, more secret names)", () => {
  // Each call below must be refused; the three at the end must pass.
  for (
    const call of [
      tool("Agent", { prompt: "x", isolation: "remote" }),
      tool("Agent", { prompt: "x", isolation: "worktree" }),
      tool("Task", { prompt: "x" }),
      tool("Skill", { skill: "anything" }),
      tool("Bash", { command: "git diff .. .." }),
      tool("Bash", { command: "git diff ..." }),
      tool("Bash", { command: "git diff . .." }),
      tool("Bash", { command: "deno fmt tools" }),
      tool("Bash", { command: "deno fmt packages" }),
      tool("Bash", { command: "deno lint benchmarks" }),
      tool("Bash", { command: "deno check tools/" }),
      ...[
        "prod.env",
        "config/staging.env",
        ".envrc",
        "secrets.json",
        "secret",
        ".aws/config",
        "home/.aws/credentials",
        ".git-credentials",
        "release.keystore",
        "upload.jks",
        ".htpasswd",
        "AuthKey_ABC.p8",
        "id_dsa",
        "vault.kdbx",
        "PROD.ENV",
        ".SSH/known_hosts",
      ].map((file_path) => tool("Read", { file_path })),
    ]
  ) {
    assertEquals(decide(ROOT, call).allowed, false, JSON.stringify(call));
  }
  for (const command of ["git status -sb", "deno fmt --check tools/a.ts", "deno lint a/b.tsx"]) {
    assert(decide(ROOT, tool("Bash", { command })).allowed, command);
  }
});

Deno.test("guard: every search the design prompt teaches is one the guard allows, and the lists cannot drift", () => {
  const text = searchGuidance().join("\n");
  // The types and extensions in the prompt are exactly the guard's own lists.
  const typeLine = /one of: ([^.]*)\./.exec(text)?.[1] ?? "";
  assertEquals(typeLine.split(", ").sort(), [...SEARCH_TYPES].sort());
  const extensionLine = /ending in one of\s+([^.]*(?:\.[a-z]+)(?:, \.[a-z]+)*)/.exec(text)?.[1] ??
    "";
  assertEquals(
    extensionLine.split(", ").map((each) => each.replace(/^\./, "")).sort(),
    [...SEARCH_EXTENSION_LIST].sort(),
  );
  // Every type and every extension it names passes the guard.
  for (const type of SEARCH_TYPES) {
    assert(decide(ROOT, tool("Grep", { pattern: "x", type })).allowed, type);
  }
  for (const extension of SEARCH_EXTENSION_LIST) {
    for (
      const glob of [`**/*.${extension}`, `packages/ui/src/*.${extension}`, `a/b/name.${extension}`]
    ) {
      assert(decide(ROOT, tool("Grep", { pattern: "x", glob })).allowed, glob);
      assert(decide(ROOT, tool("Glob", { pattern: glob })).allowed, glob);
    }
  }
  // Each worked example in the prompt is run through the guard as the agent would send it.
  for (const example of SEARCH_EXAMPLES) {
    assert(text.includes(JSON.stringify(example.input)), "the prompt shows the example");
    assert(decide(ROOT, tool(example.tool, example.input)).allowed, JSON.stringify(example));
  }
});

Deno.test("guard: the searches that failed in the live run stay refused, and the allowlist did not widen", () => {
  // The first search of the live run: no type and no glob.
  assertEquals(decide(ROOT, tool("Grep", { pattern: "Button" })).allowed, false);
  // The second: a brace glob.
  assertEquals(
    decide(ROOT, tool("Grep", { pattern: "variant", glob: "app/src/**/*.{ts,tsx}" })).allowed,
    false,
  );
  // The guard's lists are the ones it had: source and text only, never data that holds secrets.
  assertEquals([...SEARCH_TYPES].sort(), ["css", "html", "js", "md", "rust", "ts"]);
  assertEquals(
    [...SEARCH_EXTENSION_LIST].sort(),
    ["css", "html", "js", "jsx", "md", "mjs", "rs", "ts", "tsx"],
  );
  for (const hostile of ["json", "yaml", "toml", "env", "__proto__", "ts,json", ""]) {
    assertEquals(
      decide(ROOT, tool("Grep", { pattern: "x", type: hostile })).allowed,
      false,
      hostile,
    );
  }
  for (
    const glob of [
      "**/.env",
      "**/*.json",
      "**/*.{ts,json}",
      "../*.ts",
      "**/*.ts?",
      "C:/x/*.ts",
      "**/.claude/*.ts",
    ]
  ) {
    assertEquals(decide(ROOT, tool("Grep", { pattern: "x", glob })).allowed, false, glob);
  }
  // None of the refused forms is taught.
  const taught = searchGuidance().join("\n");
  assertEquals(/json|yaml|\{ts|\.env/.test(taught), false);
});

Deno.test("guard: a Read may open the pictures of the thread it works for, and nothing else in the tool's data", () => {
  const thread = "fb-mxx7z69w-d314d9";
  const picture = `.feedback/images/${thread}/img-mxx7z6a0-8547f4.png`;
  // The picture the prompt names, as a relative path and as an absolute one.
  assert(decide(ROOT, tool("Read", { file_path: picture }), undefined, thread).allowed);
  assert(decide(ROOT, tool("Read", { file_path: join(ROOT, picture) }), undefined, thread).allowed);
  for (
    const path of [
      // Another thread's picture, the session token, the items and events, a picture's folder.
      ".feedback/images/fb-other-aaaaaa/img-1.png",
      ".feedback/session.json",
      `.feedback/items/${thread}.json`,
      `.feedback/events/${thread}/x.json`,
      `.feedback/images/${thread}`,
      `.feedback/images/${thread}/`,
      // Climbing out of the folder, a wrong extension, a double extension, a hidden name.
      `.feedback/images/${thread}/../../session.json`,
      `.feedback/images/${thread}/../fb-other-aaaaaa/img-1.png`,
      `.feedback/images/${thread}/img-1.json`,
      `.feedback/images/${thread}/img-1.png.json`,
      `.feedback/images/${thread}/.env.png`,
      `.feedback/images/${thread}/sub/img-1.png`,
      `.feedback/images/${thread}/img\u0000.png`,
      // Look-alike separators and a path outside the repository.
      `.feedback\\images\\fb-other-aaaaaa\\img-1.png`,
      join(ROOT, "..", "elsewhere", picture),
    ]
  ) {
    assertEquals(
      decide(ROOT, tool("Read", { file_path: path }), undefined, thread).allowed,
      false,
      path,
    );
  }
  // No thread, a hostile thread name, and every other tool stay refused.
  assertEquals(decide(ROOT, tool("Read", { file_path: picture })).allowed, false);
  for (const hostile of ["", "..", "fb/../x", "fb-a\\b", "x".repeat(200)]) {
    assertEquals(
      decide(
        ROOT,
        tool("Read", { file_path: `.feedback/images/${hostile}/a.png` }),
        undefined,
        hostile,
      )
        .allowed,
      false,
      hostile,
    );
  }
  assertEquals(
    decide(
      ROOT,
      tool("Grep", { pattern: "x", path: `.feedback/images/${thread}`, type: "ts" }),
      undefined,
      thread,
    ).allowed,
    false,
  );
  assertEquals(
    decide(ROOT, tool("Write", { file_path: picture }), undefined, thread).allowed,
    false,
  );
  // A link inside the folder that leads out of the repository is refused by the real path.
  const linked = (path: string) => (path.includes("images") ? "C:/outside/secret.png" : path);
  assertEquals(
    decide(ROOT, tool("Read", { file_path: picture }), linked, thread).allowed,
    false,
  );
});

Deno.test("guard: the kit's CSS bundle is not read or searched, and the index is", () => {
  const refused = (call: unknown) => assertEquals(decide(ROOT, call).allowed, false);
  refused(tool("Read", { file_path: join(ROOT, "packages", "ui", "src", "kit", "bundle.css") }));
  refused(tool("Read", { file_path: "packages/ui/src/kit/bundle.css" }));
  refused(tool("Read", { file_path: "packages\\ui\\src\\kit\\..\\kit\\BUNDLE.css" }));
  refused(tool("Grep", { pattern: "x", path: "packages/ui/src/kit/bundle.css", type: "css" }));
  refused(tool("Grep", { pattern: "x", glob: "packages/ui/src/kit/bundle.css" }));
  refused(tool("Grep", { pattern: "x", glob: "packages/ui/src/kit/*.css" }));
  refused(tool("Glob", { pattern: "packages/ui/src/kit/*.css" }));
  const answer = decide(ROOT, tool("Read", { file_path: "packages/ui/src/kit/bundle.css" }));
  assert(!answer.allowed && answer.reason.includes("kitIndex.md"), "the refusal names the index");
  // Other kit files and the index stay readable, and a regex that mentions the bundle is only text.
  assert(decide(ROOT, tool("Read", { file_path: "packages/ui/src/kit/index.d.ts" })).allowed);
  assert(decide(ROOT, tool("Read", { file_path: "tools/devLoop/kitIndex.md" })).allowed);
  assert(decide(ROOT, tool("Grep", { pattern: "bundle.css", type: "ts" })).allowed);
  assert(decide(ROOT, tool("Grep", { pattern: "x", glob: "tools/devLoop/*.md" })).allowed);
});
