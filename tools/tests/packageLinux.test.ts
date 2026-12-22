/**
 * @module
 * The Linux download (tools/packageLinux.ts, #1578): the archive unpacks into one `notorious/`
 * folder holding exactly the launcher and the runtime library (executable), the menu entry, its
 * installer, the icon, the license and the notices; the markers and menu entry `deno desktop`
 * writes are passed over; a Windows build left in the folder, a missing launcher, a version that
 * does not match and the unreleased 0.0.0 are each refused with nothing written; and the checksum
 * beside the archive is the archive's own.
 */
import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FEEDBACK_MARKER } from "../devFeedback/marker.ts";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { BUILD_FOLDER, BUILD_MARKERS } from "../packageWindows.ts";
import {
  DENO_DESKTOP_ENTRY,
  LINUX_PACKAGE_FILES,
  linuxBuildFolderProblems,
  linuxPackageName,
  packageLinux,
  parseLinuxOptions,
} from "../packageLinux.ts";

const ROOT = new URL("../../", import.meta.url);

/**
 * Makes a repository with a desktop version, the files the archive takes from the repository and
 * a finished Linux build.
 */
async function fakeRepository(version = "0.15.0"): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "notorious-linux-package-" });
  await Deno.mkdir(join(root, "apps", "desktop", "linux"), { recursive: true });
  await Deno.mkdir(join(root, "packages", "ui", "brand", "png", "app-icon"), { recursive: true });
  await Deno.writeTextFile(
    join(root, "apps", "desktop", "deno.json"),
    JSON.stringify({ name: "@notorious/desktop", version }),
  );
  for (const file of LINUX_PACKAGE_FILES.filter((file) => file.source === "repository")) {
    await Deno.writeTextFile(join(root, file.from ?? file.name), `${file.name}\n`);
  }
  await Deno.mkdir(join(root, BUILD_FOLDER), { recursive: true });
  for (const name of ["notorious", "notorious.so", DENO_DESKTOP_ENTRY, ...BUILD_MARKERS]) {
    await Deno.writeTextFile(join(root, BUILD_FOLDER, name), `${name} `.repeat(300));
  }
  return root;
}

/**
 * Each entry of a gzipped tar: its name, mode and bytes.
 */
async function tarEntries(
  path: string,
): Promise<Array<{ name: string; mode: number; text: string }>> {
  const stream = (await Deno.open(path)).readable.pipeThrough(new DecompressionStream("gzip"));
  const tar = new Uint8Array(await new Response(stream).arrayBuffer());
  const decoder = new TextDecoder();
  const text = (at: number, width: number) =>
    decoder.decode(tar.subarray(at, at + width)).split("\u0000")[0] ?? "";
  const entries: Array<{ name: string; mode: number; text: string }> = [];
  let at = 0;
  while (tar[at] !== 0) {
    const size = parseInt(text(at + 124, 12), 8);
    entries.push({
      name: text(at, 100),
      mode: parseInt(text(at + 100, 8), 8),
      text: decoder.decode(tar.subarray(at + 512, at + 512 + size)),
    });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

Deno.test("packageLinux: one folder of exactly the packed files, modes set, checksum beside it", async () => {
  const root = await fakeRepository();
  try {
    const result = await packageLinux(root);
    assertEquals(result.archive, join(root, "dist", "notorious-0.15.0-linux-x64.tar.gz"));
    const entries = await tarEntries(result.archive);
    assertEquals(entries.map((entry) => [entry.name, entry.mode.toString(8)]), [
      ["notorious/", "755"],
      ["notorious/lib/", "755"],
      ["notorious/notorious", "755"],
      ["notorious/lib/notorious", "755"],
      ["notorious/lib/notorious.so", "755"],
      ["notorious/notorious.desktop", "644"],
      ["notorious/install.sh", "755"],
      ["notorious/notorious.png", "644"],
      ["notorious/LICENSE", "644"],
      ["notorious/THIRD_PARTY_NOTICES.md", "644"],
    ]);
    // The launcher is the repository's; the program in lib is the build's; the menu entry is the
    // repository's, not deno desktop's.
    assertEquals(entries[2]?.text, "notorious\n");
    assert(entries[3]?.text.startsWith("notorious notorious "));
    assertEquals(entries[5]?.text, "notorious.desktop\n");
    const bytes = await Deno.readFile(result.archive);
    assertEquals(result.size, bytes.length);
    const checksum = await Deno.readTextFile(result.checksum);
    assertMatch(checksum, /^[0-9a-f]{64} {2}notorious-0\.15\.0-linux-x64\.tar\.gz\n$/);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageLinux refuses a Windows build or a missing launcher, writing nothing", async () => {
  const root = await fakeRepository();
  try {
    await Deno.writeTextFile(join(root, BUILD_FOLDER, "notorious.exe"), "MZ");
    await assertRejects(() => packageLinux(root), InvalidOperationError, "notorious.exe");
    await Deno.remove(join(root, BUILD_FOLDER, "notorious.exe"));
    await Deno.remove(join(root, BUILD_FOLDER, "notorious"));
    await assertRejects(() => packageLinux(root), InvalidOperationError, "notorious is missing");
    const written: string[] = [];
    for await (const entry of Deno.readDir(join(root, "dist"))) written.push(entry.name);
    assertEquals(written, ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageLinux refuses a repository file that is missing, and a wrong or unreleased version", async () => {
  const root = await fakeRepository();
  try {
    await Deno.remove(join(root, "apps", "desktop", "linux", "install.sh"));
    await assertRejects(() => packageLinux(root), NotFoundError, "install.sh");
    await assertRejects(() => packageLinux(root, "0.14.0"), ArgumentError);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
  const unreleased = await fakeRepository("0.0.0");
  try {
    await assertRejects(() => packageLinux(unreleased), InvalidOperationError, "0.0.0");
  } finally {
    await Deno.remove(unreleased, { recursive: true });
  }
});

Deno.test("linuxBuildFolderProblems: known entries pass, anything else is named", () => {
  const file = (name: string) => ({ name, isFile: true });
  const known = ["notorious", "notorious.so", DENO_DESKTOP_ENTRY, ...BUILD_MARKERS].map(file);
  assertEquals(linuxBuildFolderProblems(known), []);
  assertEquals(linuxBuildFolderProblems([]).length, 2);
  assertEquals(
    linuxBuildFolderProblems([...known, { name: "notorious.exe.WebView2", isFile: false }]).length,
    1,
  );
  assertEquals(
    linuxBuildFolderProblems([{ name: "notorious", isFile: false }, file("notorious.so")]),
    [`notorious in ${BUILD_FOLDER} is not a file`],
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(linuxBuildFolderProblems([...known, file(word)]).length, 1, word);
  }
});

Deno.test("linuxPackageName and parseLinuxOptions: ordinary, boundary and hostile input", () => {
  assertEquals(linuxPackageName("0.15.0"), "notorious-0.15.0-linux-x64.tar.gz");
  assertThrows(() => linuxPackageName("0.0.0"), InvalidOperationError);
  assertThrows(() => linuxPackageName("../1.0.0"));
  assertThrows(() => linuxPackageName("1.0"));
  assertEquals(parseLinuxOptions([]), {});
  assertEquals(parseLinuxOptions(["--version", "0.15.0"]), { version: "0.15.0" });
  for (const args of [["--version"], ["--verison", "1.0.0"], ["--skip-build"], ["a", "b", "c"]]) {
    assertThrows(() => parseLinuxOptions(args), ArgumentError, undefined, args.join(" "));
  }
});

Deno.test("every repository file the archive takes is in the repository", async () => {
  for (const file of LINUX_PACKAGE_FILES.filter((file) => file.source === "repository")) {
    await Deno.stat(new URL(file.from ?? file.name, ROOT));
  }
  // The installer is a POSIX script, and the menu entry names the icon the archive carries.
  const install = await Deno.readTextFile(new URL("apps/desktop/linux/install.sh", ROOT));
  assert(install.startsWith("#!/bin/sh\n"));
  assertEquals(install.includes("\r"), false);
  const entry = await Deno.readTextFile(new URL("apps/desktop/linux/notorious.desktop", ROOT));
  assertMatch(entry, /^\[Desktop Entry\]\n/);
  assertMatch(entry, /^Icon=notorious$/m);
  assertMatch(entry, /^Exec=notorious$/m);
  assertMatch(entry, /^StartupWMClass=com\.deno\.desktop\.notorious$/m);
});

Deno.test("packageLinux: hostile: a build that holds the dev feedback marker is refused, nothing written", async () => {
  const root = await fakeRepository();
  try {
    await Deno.writeTextFile(
      join(root, BUILD_FOLDER, "notorious.so"),
      `${"y".repeat(70_000)}data-${FEEDBACK_MARKER}`,
    );
    await assertRejects(() => packageLinux(root), InvalidOperationError, "dev feedback marker");
    const written: string[] = [];
    for await (const entry of Deno.readDir(join(root, "dist"))) written.push(entry.name);
    assertEquals(written, ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
