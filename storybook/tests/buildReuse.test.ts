/**
 * @module
 * Whether a finished Storybook build is reused (ADR-0633): `staleReason` answers undefined only for
 * a build that is whole, stamped and of this tree, and by name for every other case; the stamp of
 * a build made with the dev feedback overlay is its own; `ui:check` reads its build through the
 * same refusal. Hostile: a missing file of the build, a corrupt or foreign stamp, an edit after the
 * build, an overlay build taken for a plain one, the `current` command's exit code.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import {
  beginStamp,
  BUILD_FILES,
  BUILD_INPUTS,
  BUILD_LIFETIME_MILLISECONDS,
  BUILD_SWITCHES,
  finishStamp,
  freshBuildRefusal,
  guardedBuild,
  staleReason,
  STAMP_FILE,
  stampHash,
  treeHash,
  unlockBuild,
} from "../scripts/buildStamp.ts";
import { closureOf } from "../scripts/affectedGraph.ts";
import { loadContext } from "../scripts/affectedRun.ts";
import { readByBuild } from "../scripts/affectedStories.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * A git repository with a package file, a root config and an empty build folder.
 */
async function repository(): Promise<URL> {
  const folder = await Deno.makeTempDir();
  const root = new URL(`file:///${folder.replaceAll("\\", "/")}/`);
  const run = (...args: string[]) =>
    new Deno.Command("git", { args, cwd: folder, stdout: "null", stderr: "null" }).output();
  await run("init", "-q");
  await Deno.mkdir(new URL("packages/a", root), { recursive: true });
  await Deno.writeTextFile(new URL("packages/a/x.ts", root), "one");
  await Deno.writeTextFile(new URL("deno.json", root), "{}");
  await Deno.mkdir(new URL("dist/static", root), { recursive: true });
  return root;
}

/**
 * Makes the build in `dist/static` as the build task does: the files a build holds, then the stamp.
 */
async function build(root: URL): Promise<URL> {
  const output = new URL("dist/static/", root);
  const pending = new URL("dist/began.json", root);
  await beginStamp(root, pending);
  await Deno.writeTextFile(new URL("index.json", output), '{"entries":{}}');
  await Deno.writeTextFile(new URL("iframe.html", output), "<html></html>");
  await finishStamp(pending, output);
  return output;
}

Deno.test("build reuse: a whole, stamped build of this tree is reused", async () => {
  const root = await repository();
  try {
    const output = await build(root);
    assertEquals(await staleReason(root, output), undefined);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("build reuse: an edit, a new file or a missing build file makes it stale, by name", async () => {
  const root = await repository();
  try {
    const output = await build(root);
    await Deno.writeTextFile(new URL("packages/a/x.ts", root), "edited after the build");
    assert((await staleReason(root, output))?.includes("not of this tree"));
    await Deno.writeTextFile(new URL("packages/a/x.ts", root), "one");
    assertEquals(await staleReason(root, output), undefined);
    await Deno.writeTextFile(new URL("packages/a/new.ts", root), "untracked");
    assert((await staleReason(root, output))?.includes("not of this tree"));
    await Deno.remove(new URL("packages/a/new.ts", root));
    // Each file a finished build holds, gone, is named.
    for (const file of BUILD_FILES) {
      const kept = await Deno.readTextFile(new URL(file, output));
      await Deno.remove(new URL(file, output));
      assert((await staleReason(root, output))?.includes(file), file);
      await Deno.writeTextFile(new URL(file, output), kept);
    }
    assertEquals(await staleReason(root, output), undefined);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("build reuse: a corrupt, foreign or empty stamp and an empty folder are stale, never an error", async () => {
  const root = await repository();
  try {
    const output = new URL("dist/static/", root);
    assert((await staleReason(root, output))?.includes("index.json"));
    await build(root);
    for (const bad of ["", "not json", "{}", '{"hash":"short"}', "[]", '{"hash":5}', "null"]) {
      await Deno.writeTextFile(new URL(STAMP_FILE, output), bad);
      const reason = await staleReason(root, output);
      assert(reason !== undefined && reason.includes("stamp"), JSON.stringify(bad));
    }
    await Deno.writeTextFile(new URL(STAMP_FILE, output), JSON.stringify({ hash: "0".repeat(64) }));
    assert((await staleReason(root, output))?.includes("not of this tree"));
    // A folder that is not there at all is stale too.
    assert((await staleReason(root, new URL("dist/nothing/", root))) !== undefined);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("build reuse: a build made with a switch on is never taken for a plain one", async () => {
  const root = await repository();
  try {
    const plain = await stampHash(root, () => undefined);
    assertEquals(plain, await treeHash(root));
    // Each switch that changes the build has a stamp of its own, and the two together another.
    const seen = new Set([plain]);
    for (const each of BUILD_SWITCHES) {
      const hash = await stampHash(
        root,
        (name) => name === each.name ? each.value : undefined,
        () => Promise.resolve(""),
      );
      assertEquals(hash.length, 64);
      assert(!seen.has(hash), each.name);
      seen.add(hash);
      // Any other value of the variable is not the switch.
      for (const other of ["off", "ON", "0", "", ` ${each.value}`, `${each.value} `]) {
        assertEquals(
          await stampHash(root, (name) => name === each.name ? other : undefined),
          plain,
          `${each.name}=${JSON.stringify(other)}`,
        );
      }
    }
    const both = await stampHash(
      root,
      (name) => BUILD_SWITCHES.find((each) => each.name === name)?.value,
      () => Promise.resolve(""),
    );
    assert(!seen.has(both));
    // The overlay's session file is part of an overlay build.
    const overlay = (session: string) =>
      stampHash(
        root,
        (name) => name === "NOTORIOUS_DEV_FEEDBACK" ? "on" : undefined,
        () => Promise.resolve(session),
      );
    assertNotEquals(await overlay("port 1"), await overlay("port 2"));
    // A build of the process's own environment is stamped and checked the same way.
    const output = await build(root);
    const name = "STORYBOOK_READABLE_BUILD";
    const previous = Deno.env.get(name);
    Deno.env.set(name, "1");
    try {
      assert((await staleReason(root, output))?.includes("not of this tree"));
    } finally {
      if (previous === undefined) Deno.env.delete(name);
      else Deno.env.set(name, previous);
    }
    assertEquals(await staleReason(root, output), undefined);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("build reuse: every environment switch the configuration reads is part of the stamp", async () => {
  // A switch read by the Storybook configuration that is not in BUILD_SWITCHES would make a build
  // that the stamp cannot tell from another.
  const folder = new URL("../configuration/", import.meta.url);
  const read = new Set<string>();
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.isFile || !/\.tsx?$/.test(entry.name)) continue;
    const source = await Deno.readTextFile(new URL(entry.name, folder));
    for (const match of source.matchAll(/Deno\.env\.get\(\s*"([^"]+)"/g)) read.add(match[1] ?? "");
  }
  assert(read.size > 0);
  assertEquals([...read].sort(), BUILD_SWITCHES.map((each) => each.name).sort());
});

Deno.test("build reuse: every file the stories and the preview import is under an input of the stamp", async () => {
  // Reads the real tree. The closure is the story files and the files Storybook's configuration loads;
  // a file in it that git knows and no input covers could change without making a build stale.
  const root = new URL("../../", import.meta.url);
  const context = await loadContext(root, "HEAD", []);
  const closure = closureOf(context.graph, [
    ...context.storyFiles,
    "storybook/configuration/main.ts",
    "storybook/configuration/preview.tsx",
    "storybook/scripts/pageStyles.ts",
  ]);
  const listed = await new Deno.Command("git", {
    args: ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    cwd: root,
    stdout: "piped",
  }).output();
  const known = new Set(new TextDecoder().decode(listed.stdout).split("\0"));
  const uncovered = [...closure].filter((path) => known.has(path) && !readByBuild(path)).sort();
  assertEquals(
    uncovered,
    [],
    `files the build reads that BUILD_INPUTS misses: ${BUILD_INPUTS.length} inputs`,
  );
});

Deno.test("build reuse: a build that began and did not finish is not reused, and a second build is refused", async () => {
  const root = await repository();
  try {
    const output = await build(root);
    const pending = new URL("dist/began.json", root);
    assertEquals(await staleReason(root, output, pending), undefined);
    // A new build begins: the old stamp is gone at once, so what it half writes is never reused.
    await beginStamp(root, pending, output);
    assert((await staleReason(root, output, pending))?.includes("has not finished"));
    assert((await staleReason(root, output))?.includes("stamp"));
    // A second build now is refused by name, whatever the tree is.
    await assertRejects(
      () => beginStamp(root, pending, output),
      InvalidOperationError,
      "a build is running here",
    );
    // A record older than the lifetime is a build that was cut short: it is replaced.
    await beginStamp(root, pending, output, () => Date.now() + BUILD_LIFETIME_MILLISECONDS + 1000);
    // Unlocking removes the record, twice is fine, and a build may begin.
    await unlockBuild(pending);
    await unlockBuild(pending);
    await beginStamp(root, pending, output);
    await unlockBuild(pending);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("build reuse: the guarded build stamps on success and leaves no stamp and no record on failure", async () => {
  const root = await repository();
  try {
    const output = new URL("dist/static/", root);
    const pending = new URL("dist/began.json", root);
    const write = (code: number) => [
      Deno.execPath(),
      "eval",
      `await Deno.writeTextFile("dist/static/index.json", "{}"); await Deno.writeTextFile("dist/static/iframe.html", "x"); Deno.exit(${code});`,
    ];
    assertEquals(await guardedBuild(root, output, pending, write(3)), 3);
    assert((await staleReason(root, output, pending)) !== undefined);
    // The failed build left no record: the next one begins at once and succeeds.
    assertEquals(await guardedBuild(root, output, pending, write(0)), 0);
    assertEquals(await staleReason(root, output, pending), undefined);
    // A step that cannot start is a failure too, with no stamp.
    await assertRejects(() => guardedBuild(root, output, pending, ["no-such-command-here"]));
    assert((await staleReason(root, output)) !== undefined);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("build reuse: the refusal of a build of another tree is a message, not an error", async () => {
  const root = await repository();
  try {
    const output = await build(root);
    assertEquals(await freshBuildRefusal(root, output), undefined);
    await Deno.writeTextFile(new URL("packages/a/x.ts", root), "edited");
    const refusal = await freshBuildRefusal(root, output);
    assert(refusal?.includes("run `deno task storybook:build` again"));
    assert((await freshBuildRefusal(root, new URL("dist/nothing/", root)))?.includes("no stamp"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("build reuse: the current command exits 0 for a build of this tree and 1, with the reason, for any other", async () => {
  // Run in the repository itself: there is no build of the tree in a fresh clone, so it exits 1 and
  // says why; a build made by the test for a throwaway tree is covered through staleReason above.
  const output = await new Deno.Command("deno", {
    args: ["run", "-A", "scripts/buildStamp.ts", "current"],
    cwd: new URL("../", import.meta.url),
    stdout: "piped",
    stderr: "piped",
  }).output();
  const said = new TextDecoder().decode(output.stdout) + new TextDecoder().decode(output.stderr);
  assert(!said.includes("not a dependency"), said.slice(0, 300));
  if (output.success) assert(said.includes("nothing to build"), said.slice(0, 300));
  else assert(said.includes("building, since"), said.slice(0, 300));
});

Deno.test("build reuse: ui:check refuses a build of another tree in words, before it reads the build", async () => {
  // The refusal is printed and exits 1, with no stack; and it comes before the build's stories are read.
  const source = await Deno.readTextFile(new URL("../../tools/uiCheck/main.ts", import.meta.url));
  const refusal = source.indexOf("await freshBuildRefusal(");
  const reading = source.indexOf("await checkStories(options)");
  assert(
    refusal > 0 && reading > refusal,
    "main.ts must call freshBuildRefusal before checkStories",
  );
  // The workbench draws its own page and needs no build.
  assert(source.includes("options.workbench === null"));
  assert(!source.includes("await requireFreshBuild("));
});
