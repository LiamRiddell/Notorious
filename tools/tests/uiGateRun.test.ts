/**
 * @module
 * The UI gate's runner (ADR-0570): the names a change touches are read whole, a base that
 * cannot be found fails closed, a baseline that grew fails before anything can skip the run, and
 * the skip variable skips loudly. Each test works in a throwaway git repository.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { baselineText } from "../uiGate.ts";
import {
  baseCommit,
  changedFiles,
  main,
  namesFrom,
  readIndexText,
  SKIP_VARIABLE,
  skipNotice,
} from "../uiGateRun.ts";
import { NOTE_PREFIX, notesOf, resultLine } from "../verify.ts";

async function git(root: string, ...args: string[]): Promise<void> {
  const result = await new Deno.Command("git", {
    args: ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args],
    cwd: root,
    stdout: "null",
    stderr: "null",
  }).output();
  assert(result.success, `git ${args.join(" ")} failed`);
}

/**
 * A repository whose `develop` holds the files given, with a branch `feature` checked out.
 */
async function repository(
  files: Record<string, string>,
  baseBranch = "develop",
): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "uigate-" });
  await git(root, "init", "-q", "-b", baseBranch);
  await Deno.writeTextFile(join(root, "README.md"), "x");
  for (const [name, text] of Object.entries(files)) {
    await Deno.mkdir(join(root, name, ".."), { recursive: true });
    await Deno.writeTextFile(join(root, name), text);
  }
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "base");
  await git(root, "checkout", "-q", "-b", "feature");
  return root;
}

async function withSkipVariable<T>(value: string | null, body: () => Promise<T>): Promise<T> {
  const before = Deno.env.get(SKIP_VARIABLE);
  if (value === null) Deno.env.delete(SKIP_VARIABLE);
  else Deno.env.set(SKIP_VARIABLE, value);
  try {
    return await body();
  } finally {
    if (before === undefined) Deno.env.delete(SKIP_VARIABLE);
    else Deno.env.set(SKIP_VARIABLE, before);
  }
}

Deno.test("namesFrom splits on NUL only, so a name with spaces and quotes arrives whole", () => {
  assertEquals(namesFrom("a b.tsx\0it's.tsx\0\0"), ["a b.tsx", "it's.tsx"]);
  assertEquals(namesFrom(""), []);
  assertEquals(namesFrom("a\nb.tsx\0"), ["a\nb.tsx"]);
});

Deno.test("changedFiles lists committed, edited and new files, once each, names with spaces whole", async () => {
  const root = await repository({ "packages/app/src/My File.tsx": "a" });
  try {
    const base = await baseCommit(root);
    assert(base !== null);
    await Deno.writeTextFile(join(root, "packages/app/src/My File.tsx"), "b");
    await git(root, "commit", "-q", "-am", "edit");
    await Deno.writeTextFile(join(root, "packages/app/src/it's.tsx"), "c");
    await Deno.writeTextFile(join(root, "README.md"), "y");
    const changed = (await changedFiles(root, base)).sort();
    assertEquals(changed, [
      "README.md",
      "packages/app/src/My File.tsx",
      "packages/app/src/it's.tsx",
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("a base that cannot be found is null, and the gate fails closed", async () => {
  // A branch named neither develop nor main is no base the gate knows.
  const root = await repository({}, "trunk");
  try {
    assertEquals(await baseCommit(root), null);
    assertEquals(await withSkipVariable(null, () => main([], root)), 1);
    // Even the skip variable does not turn a missing base into a pass.
    assertEquals(await withSkipVariable("1", () => main([], root)), 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("a branch from main, as in the public repository, finds its base", async () => {
  const root = await repository({}, "main");
  try {
    assert((await baseCommit(root)) !== null);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("a change with no UI file does not run the check, and the skip variable skips with a loud notice", async () => {
  const root = await repository({});
  try {
    await Deno.writeTextFile(join(root, "README.md"), "changed");
    assertEquals(await withSkipVariable(null, () => main(["--no-build"], root)), 0);
    assertEquals(await withSkipVariable("1", () => main(["--no-build"], root)), 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("a baseline that grew fails before the no UI file return and before the skip variable", async () => {
  const empty = baselineText({ complete: false, seeded: ["app-a--one"], violations: {} });
  const root = await repository({ "tools/uiBaseline.json": empty });
  try {
    const grown = baselineText({
      complete: false,
      seeded: ["app-a--one"],
      violations: { "app-a--one": ["native-disabled|div > button"] },
    });
    await Deno.writeTextFile(join(root, "tools/uiBaseline.json"), grown);
    assertEquals(await withSkipVariable(null, () => main(["--no-build"], root)), 1);
    assertEquals(await withSkipVariable("1", () => main(["--no-build"], root)), 1);
    // A baseline that shrank (or did not change) passes this check.
    await Deno.writeTextFile(join(root, "tools/uiBaseline.json"), empty);
    assertEquals(await withSkipVariable(null, () => main(["--no-build"], root)), 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("an unreadable baseline file is an error, not an empty baseline", async () => {
  const root = await repository({});
  try {
    await Deno.mkdir(join(root, "tools"), { recursive: true });
    await Deno.writeTextFile(join(root, "tools/uiBaseline.json"), "[]");
    let thrown = false;
    try {
      await withSkipVariable(null, () => main([], root));
    } catch (error) {
      thrown = error instanceof Error;
    }
    assert(thrown);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("verify shows the skip notice and says skipped, and shows the report count on a pass", () => {
  const notice = skipNotice();
  assert(notice.every((line) => line.startsWith(NOTE_PREFIX)));
  const output = notice.join("\n");
  const skipped = { name: "ui check", ok: true, output, ms: 5 };
  assertEquals(notesOf(skipped).length, notice.length);
  assert(resultLine(skipped).startsWith("skipped  ui check"));
  const passed = {
    name: "ui check",
    ok: true,
    output:
      `noise\n${NOTE_PREFIX}40 stories, 0 known violations, 0 blocking, 10 findings to answer\n`,
    ms: 7,
  };
  assertEquals(
    resultLine(passed),
    "pass  ui check (7 ms): 40 stories, 0 known violations, 0 blocking, 10 findings to answer",
  );
  assertEquals(resultLine({ name: "x", ok: true, output: "", ms: 1 }), "pass  x (1 ms)");
  assert(
    resultLine({ name: "x", ok: false, output: `${NOTE_PREFIX}skipped`, ms: 1 }).startsWith("FAIL"),
  );
});

Deno.test("readIndexText takes each entry's importPath from a real shaped index, and refuses what is not one", () => {
  const entry = {
    id: "app-a--one",
    title: "App/A",
    name: "One",
    importPath: "../packages/app/stories/a.stories.tsx",
    tags: ["play"],
    type: "story",
  };
  const index = readIndexText(JSON.stringify({ v: 5, entries: { "app-a--one": entry } }));
  assertEquals(index.entries["app-a--one"]?.importPath, "../packages/app/stories/a.stories.tsx");
  assertThrows(() => readIndexText("{}"));
  assertThrows(() => readIndexText('{"entries":{"a":{}}}'));
  assertThrows(() => readIndexText('{"entries":{"a":{"importPath":5}}}'));
  assertThrows(() => readIndexText("[]"));
  // A story id that is a prototype name is refused, never read onto the prototype.
  assertThrows(() => readIndexText('{"entries":{"__proto__":{"importPath":"x"}}}'));
});
