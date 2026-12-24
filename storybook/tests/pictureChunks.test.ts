/**
 * @module
 * The chunks of the picture compare (pictureChunks.ts) and the build stamp (buildStamp.ts,
 * ADR-0560): a chunk text is read or refused, every story lands in exactly one chunk whatever the
 * count, the same story always lands in the same one (golden values), and the stamp follows the
 * files, a new file, a stale build and a corrupt stamp. Hostile: oversized counts, zero, negative,
 * look-alike digits, prototype names, non-ASCII ids, empty lists.
 */
import { assert, assertEquals, assertNotEquals, assertRejects, assertThrows } from "@std/assert";
import { chunkOf, inChunk, MAX_CHUNKS, parseChunk } from "../scripts/pictureChunks.ts";
import {
  beginStamp,
  BUILD_INPUTS,
  finishStamp,
  hashFiles,
  requireFreshBuild,
  STAMP_FILE,
  treeHash,
} from "../scripts/buildStamp.ts";

import { removeWithRetry } from "#test-kit";
Deno.test("picture chunks: a chunk text is read, and anything else is refused with words", () => {
  assertEquals(parseChunk("1/1"), { index: 1, count: 1 });
  assertEquals(parseChunk("3/8"), { index: 3, count: 8 });
  assertEquals(parseChunk(`${MAX_CHUNKS}/${MAX_CHUNKS}`), { index: MAX_CHUNKS, count: MAX_CHUNKS });
  for (
    const bad of [
      "",
      "0/4",
      "5/4",
      "1/0",
      "1/201",
      "-1/4",
      "1.5/4",
      "a/b",
      "1/4/2",
      " 1/4",
      "１/４",
      "__proto__",
      "1/".repeat(5000),
    ]
  ) {
    assertEquals(typeof parseChunk(bad), "string", bad.slice(0, 20));
  }
});

Deno.test("picture chunks: every story falls in exactly one chunk, whatever the count", () => {
  const ids = Array.from({ length: 500 }, (_, number) => `kit-parts--story-${number}`);
  for (const count of [1, 2, 7, 13, 200]) {
    const seen = new Set<string>();
    for (let index = 1; index <= count; index++) {
      for (const id of inChunk(ids, { index, count })) {
        assert(!seen.has(id), `${id} twice at ${count}`);
        seen.add(id);
      }
    }
    assertEquals(seen.size, ids.length, `count ${count}`);
  }
  assertEquals(inChunk([], { index: 1, count: 3 }), []);
  assertEquals(inChunk(ids, { index: 1, count: 1 }), ids);
});

Deno.test("picture chunks: the chunk of a story never changes (golden values, a non-ASCII id)", () => {
  // FNV-1a of "a" is 0xe40c292c, a published value; the others were computed once and are fixed.
  assertEquals(chunkOf("a", 1), 1);
  assertEquals(chunkOf("a", 10), 3826002220 % 10 + 1);
  assertEquals(chunkOf("kit-parts--button", 8), 3678796498 % 8 + 1);
  assertEquals(chunkOf("app-screens--settings-about", 200), 562824087 % 200 + 1);
  assertEquals(chunkOf("café--ünï", 7), 3709053073 % 7 + 1);
  assertEquals(chunkOf("", 5), 0x811c9dc5 % 5 + 1);
});

Deno.test("picture chunks: a count that is not 1 to 200 is refused by chunkOf too", () => {
  for (const count of [0, -1, 1.5, Number.NaN, 201, Infinity]) {
    assertThrows(() => chunkOf("a", count));
  }
});

Deno.test("build stamp: the hash follows the names and the contents, not the listing order", async () => {
  const files: Record<string, string> = { "a.ts": "one", "b.ts": "two" };
  const read = (path: string) => Promise.resolve(new TextEncoder().encode(files[path] ?? ""));
  const base = await hashFiles(["a.ts", "b.ts"], read);
  assertEquals(base.length, 64);
  assertEquals(await hashFiles(["b.ts", "a.ts"], read), base);
  assertNotEquals(await hashFiles(["a.ts"], read), base);
  assertNotEquals(await hashFiles(["a.ts", "b.ts", "c.ts"], read), base);
  files["b.ts"] = "twp";
  assertNotEquals(await hashFiles(["a.ts", "b.ts"], read), base);
  assertEquals((await hashFiles([], read)).length, 64);
});

Deno.test("build stamp: the inputs name every file the page style sheet is made from", async () => {
  // Ask Deno which modules the page style script imports, then keep the ones inside this repository.
  const output = await new Deno.Command("deno", {
    args: ["info", "--json", "storybook/scripts/pageStyles.ts"],
    cwd: new URL("../../", import.meta.url),
    stdout: "piped",
    stderr: "piped",
  }).output();
  assert(output.success, "deno info failed");
  const details: unknown = JSON.parse(new TextDecoder().decode(output.stdout));
  const modules: unknown = typeof details === "object" && details !== null
    ? Reflect.get(details, "modules")
    : undefined;
  assert(Array.isArray(modules));
  // Module specifiers are file URLs; the repository-relative path is what the inputs name.
  const root = new URL("../../", import.meta.url).href;
  const local: string[] = [];
  for (const entry of modules) {
    const specifier: unknown = typeof entry === "object" && entry !== null
      ? Reflect.get(entry, "specifier")
      : undefined;
    if (
      typeof specifier === "string" && specifier.startsWith(root) &&
      !specifier.includes("/node_modules/")
    ) {
      local.push(specifier.slice(root.length));
    }
  }
  // The files the review found missing stay named here, so dropping one from the inputs fails.
  for (
    const named of [
      "apps/desktop/ui/appPage.ts",
      "tools/kitStyles.ts",
      "tools/kitPatches.ts",
      "tools/kitSegmentedPatches.ts",
      "tools/kitFlyoutNamePatches.ts",
      "tools/tailwindPage.ts",
      "tools/printing.ts",
    ]
  ) assert(local.includes(named), `${named} is no longer read by pageStyles.ts`);
  // A path is covered when it is an input itself or lies under an input folder.
  const covered = (path: string) =>
    BUILD_INPUTS.some((input) =>
      !input.startsWith(":") && (path === input || path.startsWith(`${input}/`))
    );
  const uncovered = local.filter((path) => !covered(path));
  assertEquals(uncovered, [], "files the page styles read that the build stamp does not hash");
});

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

Deno.test("build stamp: a changed, a new and a deleted file change the hash, and a baseline does not", async () => {
  const root = await repository();
  try {
    const start = await treeHash(root);
    await Deno.writeTextFile(new URL("packages/a/new.ts", root), "untracked");
    const withNew = await treeHash(root);
    assertNotEquals(withNew, start);
    await Deno.writeTextFile(new URL("packages/a/x.ts", root), "two");
    assertNotEquals(await treeHash(root), withNew);
    await Deno.remove(new URL("packages/a/new.ts", root));
    await Deno.writeTextFile(new URL("packages/a/x.ts", root), "one");
    assertEquals(await treeHash(root), start);
    await Deno.mkdir(new URL("storybook/baselines", root), { recursive: true });
    await Deno.writeTextFile(new URL("storybook/baselines/a.light.png", root), "p");
    assertEquals(await treeHash(root), start);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("build stamp: a missing, stale, corrupt or foreign stamp is refused by name, a fresh one passes", async () => {
  const root = await repository();
  const build = new URL("dist/static/", root);
  const pending = new URL("dist/began.json", root);
  try {
    await assertRejects(() => requireFreshBuild(root, build), Error, "no stamp");
    await beginStamp(root, pending);
    // An edit made while the build ran is not stamped as built.
    await Deno.writeTextFile(new URL("packages/a/x.ts", root), "edited mid-build");
    await finishStamp(pending, build);
    await assertRejects(() => requireFreshBuild(root, build), Error, "not of this tree");
    await beginStamp(root, pending);
    await finishStamp(pending, build);
    await requireFreshBuild(root, build);
    for (const bad of ["not json", "{}", '{"hash":"short"}', "[]", '{"hash":5}']) {
      await Deno.writeTextFile(new URL(STAMP_FILE, build), bad);
      await assertRejects(() => requireFreshBuild(root, build), Error, "not readable");
    }
    await assertRejects(() => finishStamp(pending, build), Error, "no record");
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("build stamp: the script runs under the storybook folder's own configuration, as the build task runs it", async () => {
  // Storybook's folder has its own package.json, so a bare `@notorious/...` import resolves there
  // differently than under the root; a script that fails to load never reaches its own refusals.
  const output = await new Deno.Command("deno", {
    args: ["run", "-A", "scripts/buildStamp.ts", "check"],
    cwd: new URL("../", import.meta.url),
    stdout: "piped",
    stderr: "piped",
  }).output();
  const said = new TextDecoder().decode(output.stderr);
  assert(!said.includes("not a dependency"), said.slice(0, 300));
  assert(output.success || said.includes("stamp") || said.includes("tree"), said.slice(0, 300));
});
