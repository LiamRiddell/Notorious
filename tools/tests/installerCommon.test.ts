/**
 * @module
 * What the installer tools share (tools/installerCommon.ts, ADR-0654): a version is three numbers
 * and never `0.0.0`, whatever shell character is put in it; a staging plan refuses an unsafe,
 * repeated or orphaned path before a byte is written; the tree is written with its files; a
 * program that is missing or exits non-zero is a typed error; and the checksum file is the
 * installer's own.
 */
import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  NotFoundError,
} from "@notorious/validation/errors";
import {
  flagValue,
  installerVersion,
  runChecked,
  runTool,
  type StagedEntry,
  stagedPathProblem,
  stagingPlanProblems,
  writeInstallerChecksum,
  writeStagingTree,
} from "../installerCommon.ts";

Deno.test("installerVersion: three numbers pass, and everything else is an ArgumentError", () => {
  // Each hostile version below would break a file name, a script or a control file.
  assertEquals(installerVersion("0.35.3"), "0.35.3");
  assertEquals(installerVersion("10.0.1234"), "10.0.1234");
  const hostile = [
    "",
    "1.2",
    "1.2.3.4",
    "v1.2.3",
    "1.2.3-beta",
    "1.2.3; rm -rf /",
    "1.2.3 && calc",
    "$(whoami).1.1",
    "`id`.1.1",
    '1.2.3"',
    "1.2.3\n",
    "1.2.3\0",
    "..\\1.2.3",
    "1.2.3/../../x",
    "１.２.３",
    "1.2.99999",
    ...PROTOTYPE_WORDS,
  ];
  for (const version of hostile) {
    assertThrows(
      () => installerVersion(version),
      ArgumentError,
      undefined,
      JSON.stringify(version),
    );
  }
});

Deno.test("installerVersion: 0.0.0 names no release", () => {
  assertThrows(() => installerVersion("0.0.0"), InvalidOperationError);
});

Deno.test("stagedPathProblem: relative forward-slash paths pass; escapes and odd characters do not", () => {
  for (const path of ["opt/notorious/notorious", "AppRun", ".DirIcon", "usr/share/a b/c"]) {
    assertEquals(stagedPathProblem(path), undefined, path);
  }
  const refused = [
    "",
    "/etc/passwd",
    "../outside",
    "a/../../outside",
    "a//b",
    "a/./b",
    "a\\b",
    "a/b\0",
    "a/b\n",
    "a/",
    "x".repeat(201),
  ];
  for (const path of refused) {
    assert(stagedPathProblem(path) !== undefined, JSON.stringify(path));
  }
});

Deno.test("stagingPlanProblems: a repeated path and a file before its folder are reported", () => {
  const folder: StagedEntry = { kind: "directory", path: "a", mode: 0o755 };
  const file: StagedEntry = { kind: "text", path: "a/b", mode: 0o644, text: "x" };
  const good: StagedEntry[] = [folder, file];
  assertEquals(stagingPlanProblems(good), []);
  assertEquals(stagingPlanProblems([...good, file]).length, 1);
  assertEquals(stagingPlanProblems([file, folder]).length, 1);
  assertEquals(
    stagingPlanProblems([{ kind: "text", path: "../x", mode: 0o644, text: "" }]).length,
    1,
  );
});

Deno.test("writeStagingTree: writes folders, copied files and text, and replaces an earlier tree", async () => {
  // A tree is written over an earlier one, with a stand-in for the link maker.
  const folder = await Deno.makeTempDir({ prefix: "notorious-staging-" });
  try {
    const source = join(folder, "source.bin");
    await Deno.writeFile(source, new Uint8Array([1, 2, 3]));
    const destination = join(folder, "tree with spaces");
    await Deno.mkdir(destination);
    await Deno.writeTextFile(join(destination, "stale"), "left over");
    const links: string[] = [];
    await writeStagingTree(destination, [
      { kind: "directory", path: "usr", mode: 0o755 },
      { kind: "file", path: "usr/program", mode: 0o755, source },
      { kind: "text", path: "usr/note", mode: 0o644, text: "hello\n" },
      { kind: "symlink", path: "usr/link", target: "program" },
    ], (target, path) => {
      links.push(`${target}>${path.split(/[\\/]/).at(-1)}`);
      return Promise.resolve();
    });
    assertEquals([...await Deno.readFile(join(destination, "usr", "program"))], [1, 2, 3]);
    assertEquals(await Deno.readTextFile(join(destination, "usr", "note")), "hello\n");
    assertEquals(links, ["program>link"]);
    await assertRejects(() => Deno.stat(join(destination, "stale")), Deno.errors.NotFound);
    if (Deno.build.os !== "windows") {
      assertEquals((await Deno.stat(join(destination, "usr", "program"))).mode, 0o100755);
    }
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("writeStagingTree: a hostile plan writes nothing, and a missing source names the file", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-staging-" });
  try {
    const destination = join(folder, "tree");
    await assertRejects(
      () =>
        writeStagingTree(destination, [{ kind: "text", path: "../escape", mode: 0o644, text: "" }]),
      ArgumentError,
    );
    await assertRejects(() => Deno.stat(destination), Deno.errors.NotFound);
    await assertRejects(
      () =>
        writeStagingTree(destination, [
          { kind: "file", path: "gone", mode: 0o644, source: join(folder, "missing") },
        ]),
      NotFoundError,
      "missing",
    );
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("runTool and runChecked: a missing program is a NotFoundError, a failure an IOError", async () => {
  await assertRejects(
    () => runTool("notorious-no-such-program-xyz", []),
    NotFoundError,
    "notorious-no-such-program-xyz was not found",
  );
  await runChecked(() => Promise.resolve(0), "tool", []);
  await assertRejects(
    () => runChecked(() => Promise.resolve(3), "C:\\Program Files\\x\\tool.exe", []),
    IOError,
    "tool.exe failed with exit code 3",
  );
});

Deno.test("writeInstallerChecksum: the hash is the file's own, in sha256sum's form, and a missing or empty file is refused", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-checksum-" });
  try {
    const installer = join(folder, "setup.exe");
    await Deno.writeTextFile(installer, "abc");
    const result = await writeInstallerChecksum(installer, "setup.exe");
    assertEquals(result.size, 3);
    assertEquals(
      await Deno.readTextFile(result.checksum),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  setup.exe\n",
    );
    await assertRejects(() => writeInstallerChecksum(join(folder, "none"), "none"), NotFoundError);
    await Deno.writeFile(installer, new Uint8Array());
    await assertRejects(() => writeInstallerChecksum(installer, "setup.exe"), IOError);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("flagValue: the next argument, or an ArgumentError when there is none", () => {
  assertEquals(flagValue(["--version", "1.2.3"], 0), "1.2.3");
  assertThrows(() => flagValue(["--version"], 0), ArgumentError, "--version needs a value");
  assertMatch(String(flagValue(["--a", "b"], 0)), /b/);
});
