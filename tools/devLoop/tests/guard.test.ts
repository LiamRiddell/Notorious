import { assert, assertEquals } from "@std/assert";
import {
  decide,
  guardSettings,
  KIT_DENY_RULES,
  KIT_FENCE_WORDS,
  kitFenceProblem,
} from "../safety.ts";
import { assertFasterThan } from "#test-kit";

const ROOT = "/work/repo";
const bash = (command: unknown) => ({ tool_name: "Bash", tool_input: { command } });
const allowed = (call: unknown, realPath?: (path: string) => string) =>
  decide(ROOT, call, realPath).allowed;

Deno.test("guard: shell redirection and chaining are refused whatever the spacing", () => {
  for (
    const command of [
      "deno check a.ts > ../out.txt",
      "deno check a.ts >../out.txt",
      "echo hi>../x",
      ">/etc/x",
      "git log > /tmp/x",
      "git log >> notes.md",
      "git diff | tee x",
      "deno check a.ts; rm -rf .",
      "deno check a.ts && curl x",
      "deno check a.ts & calc",
      "deno check $(cat .env)",
      "deno check `x`",
      "deno check a.ts\nrm -rf .",
      "git status 2>&1",
      "deno check 'a.ts'",
      'deno check "a.ts"',
      "deno check src/*.ts",
      "deno check ~/a.ts",
    ]
  ) assertEquals(allowed(bash(command)), false, command);
});

Deno.test("guard: interpreters and one-liners are refused, only a few commands run", () => {
  // Each command below is a way past a blocklist; the allowlist refuses all of them.
  for (
    const command of [
      "deno eval Deno.removeSync('x')",
      "deno run -A x.ts",
      "deno test",
      "deno task verify",
      "deno repl",
      "node -e process.exit()",
      "python -c print(1)",
      "python3 x.py",
      "powershell -c x",
      "pwsh -Command x",
      "cmd /c dir",
      "bash -c x",
      "sh x.sh",
      "tee out.txt",
      "cat deno.json",
      "ls",
      "rm a.ts",
      "git",
      "",
      "   ",
      "deno",
      "deno fmt",
      "deno fmt .",
      "deno check ..",
      "deno lint --fix a.ts",
      "deno fmt --config x a.ts",
    ]
  ) assertEquals(allowed(bash(command)), false, command);
});

Deno.test("guard: git is read only, with flags that write or run a program refused", () => {
  // Each command below writes through git or runs a program that git launches.
  for (
    const command of [
      "git push",
      "git commit",
      "git add a.ts",
      "git checkout a.ts",
      "git diff --output=../x",
      "git diff --ext-diff",
      "git log --exec=x",
      "git -c core.pager=x log",
      "git --git-dir=../x log",
      "git show HEAD:../../etc/passwd/.env",
      "git diff ../../etc/passwd",
      "git diff /etc/passwd",
      "git log -- .env",
    ]
  ) assertEquals(allowed(bash(command)), false, command);
  for (
    const command of [
      "git status",
      "git diff --stat",
      "git diff HEAD~1",
      "git log -3",
      "git show HEAD",
      "git blame tools/a.ts",
      "git ls-files",
      "git rev-parse HEAD",
      "deno check tools/a.ts",
      "deno lint tools/a.ts tools/b.ts",
      "deno fmt --check tools/a.ts",
    ]
  ) assertEquals(allowed(bash(command)), command.includes("~") ? false : true, command);
});

Deno.test("guard: reading and searching stay inside the repository", () => {
  const read = (tool_name: string, tool_input: unknown) => ({ tool_name, tool_input });
  for (
    const call of [
      read("Read", { file_path: "/etc/passwd" }),
      read("Read", { file_path: "../other/a.ts" }),
      read("Read", { file_path: ".git/config" }),
      read("Read", { file_path: ".claude/settings.local.json" }),
      read("Read", { file_path: ".env" }),
      read("Read", {}),
      read("Read", { file_path: 5 }),
      read("Grep", { pattern: "x", path: "/home" }),
      read("Grep", { pattern: "x", path: ".git" }),
      read("Glob", { pattern: "**/*.ts", path: "../" }),
      read("Glob", { pattern: "../**/*.ts" }),
      read("Glob", { pattern: "/etc/*" }),
      read("Glob", { pattern: "C:/Users/*" }),
    ]
  ) assertEquals(allowed(call), false, JSON.stringify(call));
  assert(allowed(read("Read", { file_path: "packages/app/src/a.ts" })));
  assert(allowed(read("Grep", { pattern: "x", type: "ts" })));
  assert(allowed(read("Grep", { pattern: "x", path: "packages", glob: "*.ts" })));
  assert(allowed(read("Glob", { pattern: "packages/**/*.ts" })));
});

Deno.test("guard: a link that leads out of the repository is judged by its target", () => {
  // A stand-in for the real path lookup: the folder `linked` leads outside.
  const real = (path: string) =>
    path.replaceAll(String.fromCharCode(92), "/").replace(/^[A-Za-z]:/, "").replace(
      "/work/repo/linked",
      "/elsewhere",
    );
  const edit = { tool_name: "Edit", tool_input: { file_path: "linked/a.ts" } };
  assertEquals(allowed(edit, real), false);
  assertEquals(
    allowed({ tool_name: "Read", tool_input: { file_path: "linked/a.ts" } }, real),
    false,
  );
  assert(allowed({ tool_name: "Edit", tool_input: { file_path: "src/a.ts" } }, real));
});

Deno.test("guard: a tool that is not named is refused, planning tools and code search pass", () => {
  for (
    const name of [
      "WebFetch",
      "WebSearch",
      "PowerShell",
      "mcp__integrated-browser-mcp__browser_eval",
      "mcp__claude-in-chrome__navigate",
      "mcp__codegraph__codegraph_node; x",
      "NotAThing",
      "",
    ]
  ) assertEquals(allowed({ tool_name: name, tool_input: {} }), false, name);
  for (const name of ["TodoWrite", "ToolSearch", "mcp__codegraph__codegraph_search"]) {
    assert(allowed({ tool_name: name, tool_input: {} }), name);
  }
});

Deno.test("guard: Windows spellings of .git and .claude are the same folders and are refused", () => {
  const write = (file_path: string) => ({ tool_name: "Write", tool_input: { file_path } });
  const read = (file_path: string) => ({ tool_name: "Read", tool_input: { file_path } });
  for (
    const path of [
      ".GIT/hooks/pre-commit",
      ".Git/config",
      ".CLAUDE/settings.json",
      ".git./x",
      ".git /x",
      ".git../hooks/x",
      ".git::$INDEX_ALLOCATION/config",
      ".git:hidden",
      "GIT~1/config",
      "sub/.GIT/config",
      ".feedback/devloop.settings.json",
      ".FEEDBACK/items/a.json",
    ]
  ) assertEquals(allowed(write(path)), false, path);
  for (const path of [".GIT/config", ".git./config", "GIT~1/config", ".git::$DATA"]) {
    assertEquals(allowed(read(path)), false, path);
  }
  // A secrets file with a trailing dot or space or another case is still a secrets file.
  for (const path of [".ENV", ".env.", ".env ", "Settings.Local.JSON"]) {
    assertEquals(allowed(write(path)), false, path);
    assertEquals(allowed(read(path)), false, path);
  }
});

Deno.test("guard: the agent cannot edit its own fence or what the checks run", () => {
  const write = (file_path: string) => ({ tool_name: "Edit", tool_input: { file_path } });
  for (
    const path of [
      "tools/devLoop/safety.ts",
      "tools/devLoop/guard.ts",
      "Tools/DevLoop/guard.ts",
      "tools/devloop/tests/guard.test.ts",
      "deno.json",
      "DENO.JSON",
      "deno.jsonc",
      "deno.lock",
      "package.json",
      "packages/app/deno.json",
      ".npmrc",
    ]
  ) assertEquals(allowed(write(path)), false, path);
  assert(allowed(write("packages/app/src/a.ts")));
});

Deno.test("guard: deno names only files of this repository and git reads no secret through a revision", () => {
  const shell = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
  for (
    const command of [
      "deno check https://example.com/a.ts",
      "deno check npm:left-pad",
      "deno check jsr:@std/path",
      "deno lint file:///etc/passwd",
      "deno check C:/Users/a.ts",
      "git show HEAD:.env",
      "git show HEAD:.env.local",
      "git show HEAD:sub/.env",
      "git show HEAD:settings.local.json",
      "git show HEAD:.git/config",
    ]
  ) assertEquals(allowed(shell(command)), false, command);
  assert(allowed(shell("git show HEAD:packages/app/src/a.ts")));
  assert(allowed(shell("deno check packages/app/src/a.ts")));
});

Deno.test("guard: a search must say what kind of file it reads and never reach a secrets file", () => {
  const search = (tool_name: string, tool_input: unknown) => ({ tool_name, tool_input });
  for (
    const call of [
      search("Grep", { pattern: "key" }),
      search("Grep", { pattern: "key", path: "." }),
      search("Grep", { pattern: "key", glob: "*" }),
      search("Grep", { pattern: "key", glob: ".env*" }),
      search("Grep", { pattern: "key", glob: "**/*.pem" }),
      search("Grep", { pattern: "key", glob: 5 }),
      search("Glob", { pattern: "**/*" }),
      search("Glob", { pattern: "**/.env*" }),
      search("Glob", { pattern: "*" }),
    ]
  ) assertEquals(allowed(call), false, JSON.stringify(call));
  assert(allowed(search("Glob", { pattern: "packages/**/*.ts" })));
  assert(allowed(search("Grep", { pattern: "x", glob: "*.css" })));
});

Deno.test("guard: the hook fails closed, a path the file system cannot read or a missing script blocks", async () => {
  const guard = new URL("../guard.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const run = async (input: string): Promise<number> => {
    const child = new Deno.Command(Deno.execPath(), {
      args: ["run", "--allow-read", guard, Deno.cwd()],
      stdin: "piped",
      stdout: "null",
      stderr: "null",
    }).spawn();
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(input));
    await writer.close();
    return (await child.status).code;
  };
  const call = (file_path: string) =>
    JSON.stringify({ tool_name: "Read", tool_input: { file_path } });
  // A name the file system cannot look up makes the lookup throw: that must block. A null
  // character is one on every system; the characters Windows refuses in a name are legal on
  // the others, where no file by that name is there.
  const refusedNames = ["a\u0000b"];
  const windowsNames = ["a<b", "a|b", "a\u0001b", "a?b", "a*b"];
  for (const path of refusedNames) {
    assertEquals(await run(call(path)), 2, JSON.stringify(path));
  }
  for (const path of windowsNames) {
    assertEquals(await run(call(path)), Deno.build.os === "windows" ? 2 : 0, JSON.stringify(path));
  }
  assertEquals(await run("not json"), 2);
  assertEquals(await run(""), 2);
  assertEquals(await run(call("packages/app/src/a.ts")), 0);
  // The command that wires the hook turns any other failure (no deno, a script that will not
  // compile) into a block.
  const command = guardSettingsCommand("D:/does/not/exist");
  const shell = await new Deno.Command("bash", {
    args: ["-c", command],
    stdin: "null",
    stdout: "null",
    stderr: "null",
  })
    .output().catch(() => null);
  if (shell !== null) assertEquals(shell.code, 2, "a hook that cannot run blocks");
});

/**
 * The hook command for `root`, as the settings file wires it.
 */
function guardSettingsCommand(root: string): string {
  return JSON.parse(guardSettings(root)).hooks.PreToolUse[0].hooks[0].command;
}

Deno.test("guard: a git flag with a glued path, or any flag not listed, is refused", () => {
  // The first list is the reviewer's glued-path cases and other unlisted flags; the second is what stays.
  const shell = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
  for (
    const command of [
      "git blame --contents=../outside.txt -- deno.json",
      "git ls-files --exclude-from=../x",
      "git diff --ignore-revs-file=../x",
      "git blame --ignore-revs-file=../x a.ts",
      "git log --output=../x",
      "git diff --no-index a b",
      "git diff --ext-diff",
      "git show --textconv HEAD",
      "git status --ignored",
      "git ls-files --exclude=*",
      "git log --format=%H",
      "git rev-parse --git-dir",
    ]
  ) assertEquals(allowed(shell(command)), false, command);
  for (
    const command of [
      "git status --short",
      "git diff --stat",
      "git diff --cached --name-only",
      "git log --oneline -n5",
      "git show --stat HEAD",
      "git blame -L1,20 packages/app/src/a.ts",
      "git ls-files --others --exclude-standard",
      "git rev-parse --short HEAD",
    ]
  ) assert(allowed(shell(command)), command);
});

Deno.test("guard: a glob or a type that could spell a secrets file is refused, verbatim", () => {
  const search = (tool_name: string, tool_input: unknown) => ({ tool_name, tool_input });
  for (
    const glob of [
      "**/.{env}",
      "**/.en[v].local",
      "*.{env}",
      "**/*.{pem,ts}",
      "{..,x}/*.ts",
      "**/.env*",
      "**/*",
      "*.json",
      "**/?env",
      "../*.ts",
    ]
  ) {
    assertEquals(allowed(search("Grep", { pattern: "API_KEY", glob })), false, glob);
    assertEquals(allowed(search("Glob", { pattern: glob })), false, glob);
  }
  // A search by type reads source and text types only; json and yaml hold settings.
  for (const type of ["json", "yaml", "txt", "any", ""]) {
    assertEquals(allowed(search("Grep", { pattern: "x", type })), false, type);
  }
  assertEquals(allowed(search("Grep", { pattern: "x", type: "ts", path: ".claude" })), false);
  assert(allowed(search("Grep", { pattern: "x", type: "ts", path: "packages" })));
  assert(allowed(search("Glob", { pattern: "packages/**/*.tsx" })));
});

Deno.test("guard: a junction into .git is judged by where it leads, and the wider fence holds", () => {
  const slash = String.fromCharCode(92);
  // A stand-in for the real path lookup: the folder `zz/jx` is a junction to `.git`.
  const real = (path: string) =>
    path.replaceAll(slash, "/").replace(/^[A-Za-z]:/, "").replace(
      "/work/repo/zz/jx",
      "/work/repo/.git",
    );
  const write = (file_path: string) => ({ tool_name: "Write", tool_input: { file_path } });
  assertEquals(decide("/work/repo", write("zz/jx/config"), real).allowed, false);
  for (
    const path of [
      "tools/lint/rules.ts",
      "tools/style/main.ts",
      "tools/verify.ts",
      "tools/uiCheck/main.ts",
      ".github/workflows/ci.yml",
      ".vscode/settings.json",
    ]
  ) assertEquals(allowed(write(path)), false, path);
  assert(allowed(write("tools/other.ts")));
});

Deno.test("guard: deno fmt on a fenced file is a write and is refused", () => {
  const shell = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
  for (
    const command of [
      "deno fmt .claude/settings.json",
      "deno fmt tools/devLoop/guard.ts",
      "deno fmt deno.json",
      "deno lint tools/devLoop/guard.ts",
    ]
  ) assertEquals(allowed(shell(command)), false, command);
  assert(allowed(shell("deno fmt packages/app/src/a.ts")));
});

Deno.test("guard: a very long or very deep path is refused at once, never slowly", () => {
  const started = performance.now();
  const deep = Array.from({ length: 200_000 }, () => "a").join("/");
  const long = "a".repeat(100_000);
  for (const file_path of [deep, long]) {
    assertEquals(allowed({ tool_name: "Read", tool_input: { file_path } }), false);
    assertEquals(allowed({ tool_name: "Write", tool_input: { file_path } }), false);
  }
  assertFasterThan(performance.now() - started, 2_000, "refused quickly");
});

Deno.test("kit fence: a design pick may not write into the vendored kit, by any spelling of its path", () => {
  const write = (tool: string, field: string, path: unknown) => ({
    tool_name: tool,
    tool_input: { [field]: path },
  });
  for (
    const path of [
      "packages/ui/src/kit/bundle.js",
      "packages/ui/src/kit/bundle.css",
      "packages/ui/src/kit/index.d.ts",
      "./packages/ui/src/kit/bundle.js",
      "packages/ui/src/app/../kit/bundle.js",
      "packages\\ui\\src\\kit\\bundle.js",
      "PACKAGES/UI/SRC/KIT/Bundle.JS",
      "packages/ui/src/kit/new/nested/file.ts",
      "/work/repo/packages/ui/src/kit/bundle.js",
    ]
  ) {
    for (const tool of ["Edit", "Write", "MultiEdit"]) {
      const call = write(tool, "file_path", path);
      assertEquals(kitFenceProblem(ROOT, call), KIT_FENCE_WORDS, `${tool} ${path}`);
    }
  }
  // A link inside the repository that leads into the kit is judged by where it leads.
  const linked = (path: string) =>
    path.endsWith("shortcut") ? "/work/repo/packages/ui/src/kit" : path;
  assertEquals(
    kitFenceProblem(ROOT, write("Edit", "file_path", "docs/shortcut"), linked),
    KIT_FENCE_WORDS,
  );
});

Deno.test("kit fence: the rest of the repository, look-alike folders, reads and odd calls are not its business", () => {
  const edit = (file_path: unknown) => ({ tool_name: "Edit", tool_input: { file_path } });
  for (
    const path of [
      "packages/app/src/onboarding.tsx",
      "packages/ui/src/kitchen/bundle.js",
      "packages/ui/src/kit-notes.ts",
      "packages/ui/tokens/tokens.css",
    ]
  ) assertEquals(kitFenceProblem(ROOT, edit(path)), null, path);
  assertEquals(
    kitFenceProblem(ROOT, {
      tool_name: "Read",
      tool_input: { file_path: "packages/ui/src/kit/index.d.ts" },
    }),
    null,
    "reading the kit is how a pick learns its props",
  );
  for (
    const call of [null, {}, { tool_name: 5 }, edit(5), edit(undefined), { tool_name: "Edit" }]
  ) {
    assertEquals(kitFenceProblem(ROOT, call), null);
  }
  // A prototype name is not a tool.
  assertEquals(kitFenceProblem(ROOT, { tool_name: "constructor", tool_input: {} }), null);
});

Deno.test("kit fence: only a design pick's settings carry it, as a deny rule and as the hook's fourth word", () => {
  const plain = JSON.parse(
    guardSettings("/work/repo", { thread: "fb-000001-abcdef", file: "/l.json" }),
  );
  const design = JSON.parse(
    guardSettings("/work/repo", { thread: "fb-000001-abcdef", file: "/l.json", designPick: true }),
  );
  for (const rule of KIT_DENY_RULES) {
    assert(!plain.permissions.deny.includes(rule), "an ordinary thread may still write there");
    assert(design.permissions.deny.includes(rule), rule);
  }
  assert(!plain.hooks.PreToolUse[0].hooks[0].command.includes(" kit ||"));
  assert(design.hooks.PreToolUse[0].hooks[0].command.includes(" kit || exit 2"));
});

Deno.test("kit fence: the real hook blocks a design pick's write into the kit with the plain words, before any lease is asked", async () => {
  const guard = new URL("../guard.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const run = async (file_path: string): Promise<{ code: number; said: string }> => {
    const child = new Deno.Command(Deno.execPath(), {
      // The thread, a lease file that does not exist, and the fourth word of a design pick.
      args: [
        "run",
        "--allow-read",
        guard,
        Deno.cwd(),
        "fb-000001-abcdef",
        "missing-leases.json",
        "kit",
      ],
      stdin: "piped",
      stdout: "null",
      stderr: "piped",
    }).spawn();
    const writer = child.stdin.getWriter();
    await writer.write(
      new TextEncoder().encode(JSON.stringify({ tool_name: "Edit", tool_input: { file_path } })),
    );
    await writer.close();
    const out = await child.output();
    return { code: out.code, said: new TextDecoder().decode(out.stderr) };
  };
  for (const path of ["packages/ui/src/kit/bundle.js", "packages/ui/src/kit/../kit/bundle.css"]) {
    const result = await run(path);
    assertEquals(result.code, 2, path);
    assert(result.said.includes("synced from the design system"), result.said);
  }
});
