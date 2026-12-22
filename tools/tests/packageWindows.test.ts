/**
 * @module
 * The Windows download (tools/packageWindows.ts): the zip holds exactly the launcher, the
 * runtime library, the icon, the license and the notices; a WebView2 profile in the build
 * folder is never packed; an unknown file, a missing launcher, a version that does not match and
 * the unreleased 0.0.0 are each refused with nothing written; and the checksum beside the zip
 * is the zip's own.
 */
import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { FEEDBACK_MARKER } from "../devFeedback/marker.ts";
import {
  BUILD_FOLDER,
  buildFolderProblems,
  checksumText,
  desktopVersion,
  PACKAGE_FILES,
  packageName,
  packageWindows,
  parseOptions,
} from "../packageWindows.ts";

/**
 * Makes a repository with a desktop version, the license files and a finished build.
 */
async function fakeRepository(version = "0.7.0"): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "notorious-package-" });
  await Deno.mkdir(join(root, "apps", "desktop"), { recursive: true });
  await Deno.writeTextFile(
    join(root, "apps", "desktop", "deno.json"),
    JSON.stringify({ name: "@notorious/desktop", version }),
  );
  await Deno.writeTextFile(join(root, "LICENSE"), "GNU AFFERO GENERAL PUBLIC LICENSE\n");
  await Deno.writeTextFile(join(root, "THIRD_PARTY_NOTICES.md"), "# Third-party notices\n");
  await Deno.mkdir(join(root, BUILD_FOLDER), { recursive: true });
  for (const name of ["notorious.exe", "notorious.dll", "AppIcon.ico"]) {
    await Deno.writeTextFile(join(root, BUILD_FOLDER, name), `${name} `.repeat(200));
  }
  return root;
}

/**
 * The names of the files in a folder, sorted.
 */
async function namesIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) names.push(entry.name);
  return names.sort();
}

/**
 * The entry names an archive's central directory lists, in order.
 */
function zipNames(archive: Uint8Array): string[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = archive.length - 22;
  let at = view.getUint32(end + 16, true);
  const names: string[] = [];
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const length = view.getUint16(at + 28, true);
    names.push(new TextDecoder().decode(archive.subarray(at + 46, at + 46 + length)));
    at += 46 + length;
  }
  return names;
}

Deno.test("packageWindows: the zip holds exactly the packed files, with its checksum beside it", async () => {
  const root = await fakeRepository();
  try {
    const result = await packageWindows(root);
    assertEquals(result.zip, join(root, "dist", "notorious-0.7.0-windows-x64.zip"));
    const archive = await Deno.readFile(result.zip);
    assertEquals(zipNames(archive), [
      "notorious.exe",
      "notorious.dll",
      "AppIcon.ico",
      "LICENSE",
      "THIRD_PARTY_NOTICES.md",
    ]);
    assertEquals(result.size, archive.length);
    const checksum = await Deno.readTextFile(result.checksum);
    assertEquals(checksum, await checksumText(archive, "notorious-0.7.0-windows-x64.zip"));
    assertMatch(checksum, /^[0-9a-f]{64} {2}notorious-0\.7\.0-windows-x64\.zip\n$/);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: WebView2 profiles and the build's markers are never packed", async () => {
  const root = await fakeRepository();
  try {
    await Deno.mkdir(join(root, BUILD_FOLDER, "notorious.exe.WebView2", "EBWebView"), {
      recursive: true,
    });
    await Deno.writeTextFile(
      join(root, BUILD_FOLDER, "notorious.exe.WebView2", "EBWebView", "Local State"),
      "a run's page storage",
    );
    await Deno.mkdir(join(root, BUILD_FOLDER, "laufey_webview.exe.WebView2"));
    await Deno.writeTextFile(join(root, BUILD_FOLDER, ".deno-desktop-app"), "");
    await Deno.writeTextFile(join(root, BUILD_FOLDER, ".downloaded"), "v0.7.0");
    const result = await packageWindows(root);
    const names = zipNames(await Deno.readFile(result.zip));
    assertEquals(names.length, PACKAGE_FILES.length, "only the listed files are packed");
    assert(!names.some((name) => /webview2|EBWebView|Local State|^\./i.test(name)));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: an unknown file in the build is refused and nothing is written", async () => {
  const root = await fakeRepository();
  try {
    await Deno.writeTextFile(join(root, BUILD_FOLDER, "runtime.pak"), "a file a newer build adds");
    await Deno.writeTextFile(
      join(root, BUILD_FOLDER, "trick.exe.WebView2"),
      "a file, not a profile",
    );
    const error = await assertRejects(() => packageWindows(root), Error, "cannot be packed");
    assert(error.message.includes("runtime.pak in"), "the unknown file is named");
    assert(error.message.includes("trick.exe.WebView2 in"), "a file named like a profile is named");
    assertEquals(await namesIn(join(root, "dist")), ["notorious"], "no zip or checksum");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: a missing launcher or the license missing is refused", async () => {
  const root = await fakeRepository();
  try {
    await Deno.remove(join(root, BUILD_FOLDER, "notorious.exe"));
    await assertRejects(() => packageWindows(root), Error, "notorious.exe is missing");
    await Deno.writeTextFile(join(root, BUILD_FOLDER, "notorious.exe"), "back");
    await Deno.remove(join(root, "LICENSE"));
    await assertRejects(
      () => packageWindows(root),
      Error,
      "LICENSE is missing from the repository",
    );
    assertEquals(await namesIn(join(root, "dist")), ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: no build folder at all names every file the build should have made", async () => {
  const root = await fakeRepository();
  try {
    await Deno.remove(join(root, BUILD_FOLDER), { recursive: true });
    const error = await assertRejects(() => packageWindows(root), Error, "cannot be packed");
    for (const name of ["notorious.exe", "notorious.dll", "AppIcon.ico"]) {
      assert(error.message.includes(`${name} is missing`), `${name} is named`);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: a version that does not match, or 0.0.0, is refused", async () => {
  const root = await fakeRepository();
  try {
    await assertRejects(
      () => packageWindows(root, "0.8.0"),
      Error,
      "apps/desktop/deno.json has 0.7.0",
    );
    assertEquals(await desktopVersion(root, "0.7.0"), "0.7.0");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
  const unreleased = await fakeRepository("0.0.0");
  try {
    await assertRejects(() => packageWindows(unreleased), Error, "names no release");
  } finally {
    await Deno.remove(unreleased, { recursive: true });
  }
  const malformed = await fakeRepository("0.7.0-beta");
  try {
    await assertRejects(() => packageWindows(malformed), Error, "not a version");
  } finally {
    await Deno.remove(malformed, { recursive: true });
  }
});

Deno.test("packageName: names the release and refuses what is not one", () => {
  assertEquals(packageName("0.7.0"), "notorious-0.7.0-windows-x64.zip");
  assertEquals(packageName("10.0.12"), "notorious-10.0.12-windows-x64.zip");
  assertThrows(() => packageName("0.0.0"), Error, "names no release");
  for (
    const bad of ["", "v0.7.0", "0.7", "../0.7.0", "0.7.0/../../x", "0.7.0\u0000", "__proto__"]
  ) {
    assertThrows(() => packageName(bad), Error, "not a version");
  }
});

Deno.test("buildFolderProblems: the license and notices copied beside the exe are expected", () => {
  const built = [
    { name: "notorious.exe", isFile: true },
    { name: "notorious.dll", isFile: true },
    { name: "AppIcon.ico", isFile: true },
  ];
  const copies = [
    { name: "LICENSE", isFile: true },
    { name: "THIRD_PARTY_NOTICES.md", isFile: true },
  ];
  assertEquals(buildFolderProblems([...built, ...copies]), []);
  // A folder under the license's name, or a look-alike of it, is still unknown.
  assertEquals(buildFolderProblems([...built, { name: "LICENSE", isFile: false }]).length, 1);
  assertEquals(buildFolderProblems([...built, { name: "LICENSE​", isFile: true }]).length, 1);
});

Deno.test("buildFolderProblems: the build's three files pass; anything else is named", () => {
  const built = [
    { name: "notorious.exe", isFile: true },
    { name: "notorious.dll", isFile: true },
    { name: "AppIcon.ico", isFile: true },
  ];
  assertEquals(buildFolderProblems(built), []);

  // An unknown file is named; the build's own leftovers are passed over; a look-alike is not.
  assertEquals(
    buildFolderProblems([...built, { name: "notes.txt", isFile: true }]),
    [`notes.txt in ${BUILD_FOLDER} is not in PACKAGE_FILES; add it there or remove it`],
  );
  const leftovers = [
    { name: "x.exe.webview2", isFile: false },
    { name: "laufey_webview.exe.WebView2", isFile: false },
    { name: ".deno-desktop-app", isFile: true },
    { name: ".downloaded", isFile: true },
  ];
  assertEquals(buildFolderProblems([...built, ...leftovers]), [], "passed over, never packed");
  const lookAlike = buildFolderProblems([...built, { name: ".downloaded​", isFile: true }]);
  assertEquals(lookAlike.length, 1, "a look-alike of a marker is not one");
  assert(present(lookAlike[0]).includes("not in PACKAGE_FILES"));
  const folder = buildFolderProblems([
    { name: "notorious.exe", isFile: false },
    ...built.slice(1),
  ]);
  assertEquals(folder, [`notorious.exe in ${BUILD_FOLDER} is not a file`]);
  assertEquals(
    buildFolderProblems(built.map((entry) => ({ ...entry, name: entry.name.toUpperCase() })))
      .length,
    6,
  );
});

Deno.test("buildFolderProblems: prototype names in the build folder are refused, not looked up", () => {
  const entries = PROTOTYPE_WORDS.map((name) => ({ name, isFile: true }));
  assertEquals(buildFolderProblems(entries).length, PROTOTYPE_WORDS.length + 3);
});

Deno.test("PACKAGE_FILES: the build's files and the repository's license files, once each", () => {
  const names = PACKAGE_FILES.map((file) => file.name.toLowerCase());
  assertEquals(new Set(names).size, names.length);
  assert(PACKAGE_FILES.some((file) => file.name === "LICENSE" && file.source === "repository"));
  assert(
    PACKAGE_FILES.some((file) =>
      file.name === "THIRD_PARTY_NOTICES.md" && file.source === "repository"
    ),
  );
  assert(!PACKAGE_FILES.some((file) => /webview2/i.test(file.name)));
});

Deno.test("parseOptions: reads --version and --skip-build, and refuses anything else", () => {
  assertEquals(parseOptions([]), { skipBuild: false });
  assertEquals(parseOptions(["--version", "0.7.0", "--skip-build"]), {
    version: "0.7.0",
    skipBuild: true,
  });
  assertThrows(() => parseOptions(["--version"]), Error, "needs a version");
  assertThrows(() => parseOptions(["--verison", "0.7.0"]), Error, "unknown argument");
  assertThrows(() => parseOptions(["--skip-bulid"]), Error, "unknown argument");
  assertThrows(() => parseOptions(["__proto__"]), Error, "unknown argument");
});

Deno.test("checksumText: the SHA-256 of the bytes, in sha256sum's form", async () => {
  assertEquals(
    await checksumText(new TextEncoder().encode("abc"), "a.zip"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  a.zip\n",
  );
});

Deno.test("packageWindows: hostile: a build that holds the dev feedback marker is refused, nothing written", async () => {
  const root = await fakeRepository();
  try {
    await Deno.writeTextFile(
      join(root, BUILD_FOLDER, "notorious.exe"),
      `${"x".repeat(100_000)}<script data-${FEEDBACK_MARKER}="on"></script>`,
    );
    await assertRejects(() => packageWindows(root), Error, "dev feedback marker");
    assertEquals(await namesIn(join(root, "dist")), ["notorious"], "no zip or checksum");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
