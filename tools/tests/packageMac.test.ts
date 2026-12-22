/**
 * @module
 * The macOS download (tools/packageMac.ts, ADR-0651): the zip unpacks into one `notorious.app`
 * holding every file `deno desktop` wrote, the launcher and the runtime library executable, the
 * version stamped into `Info.plist`, and `LICENSE` and `THIRD_PARTY_NOTICES.md` beside it; a
 * bundle with a link, a file outside `Contents/`, no launcher, a Windows build left in the folder,
 * the dev feedback marker, a wrong version or the unreleased 0.0.0 is refused with nothing
 * written; the ad-hoc signature is asked for on a Mac only and a failed one stops the package; and
 * the checksum beside the zip is the zip's own. The bundle is a fixture shaped like the one
 * `deno desktop --target aarch64-apple-darwin` writes on Windows, since a Mac is not here.
 */
import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  ArgumentError,
  FormatError,
  InvalidOperationError,
  IOError,
  NotFoundError,
} from "@notorious/validation/errors";
import { FEEDBACK_MARKER } from "../devFeedback/marker.ts";
import {
  bundleExecutable,
  MAC_APP_NAME,
  MAC_BUILD_FOLDER,
  MAC_MAXIMUM_FILES,
  MAC_REPOSITORY_FILES,
  macBuildArguments,
  macBundleProblems,
  macFileMode,
  macPackageName,
  packageMac,
  parseMacOptions,
  signAdHoc,
  stampBundleVersion,
  stampMinimumSystem,
  walkBundle,
} from "../packageMac.ts";
import { readZip } from "../zipReader.ts";
import { build, thin, universal } from "./machOFixtures.ts";

/**
 * The `Info.plist` `deno desktop` writes for a macOS app, cut to the keys the package reads.
 */
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>laufey_webview</string>
  <key>CFBundleName</key>
  <string>notorious</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>LSMinimumSystemVersion</key>
  <string>10.15</string>
</dict>
</plist>
`;

const LIMITS = { maxEntries: 100, maxEntryBytes: 1 << 24, maxTotalBytes: 1 << 26 };

/**
 * Makes a repository with a desktop version, the license and the notices, and a finished macOS
 * bundle shaped like the one `deno desktop` writes.
 */
async function fakeRepository(version = "0.15.0"): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "notorious-mac-package-" });
  await Deno.mkdir(join(root, "apps", "desktop"), { recursive: true });
  await Deno.writeTextFile(
    join(root, "apps", "desktop", "deno.json"),
    JSON.stringify({ name: "@notorious/desktop", version }),
  );
  for (const name of MAC_REPOSITORY_FILES) await Deno.writeTextFile(join(root, name), `${name}\n`);
  const bundle = join(root, MAC_BUILD_FOLDER);
  await Deno.mkdir(join(bundle, "Contents", "MacOS"), { recursive: true });
  await Deno.mkdir(join(bundle, "Contents", "Resources"), { recursive: true });
  await Deno.writeTextFile(join(bundle, "Contents", "Info.plist"), PLIST);
  await Deno.writeTextFile(join(bundle, "Contents", "MacOS", "laufey_webview"), "launcher ");
  // The runtime library says the lowest macOS it runs on, as the real one does (12.0), above the
  // 10.15 that `deno desktop` writes in the plist; the launcher is not a program with a header.
  await Deno.writeFile(join(bundle, "Contents", "MacOS", "libruntime.dylib"), thin([build(1, 12)]));
  await Deno.writeTextFile(join(bundle, "Contents", "Resources", ".deno-desktop-app"), "");
  return root;
}

/**
 * Each central directory record's name and Unix mode, read as `unzip` reads them.
 */
function readModes(archive: Uint8Array<ArrayBuffer>): Array<{ name: string; mode: string }> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = archive.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const modes: Array<{ name: string; mode: string }> = [];
  for (let index = 0; index < count; index++) {
    assertEquals(view.getUint16(at + 4, true) >> 8, 3, "every entry is made on Unix");
    const nameLength = view.getUint16(at + 28, true);
    modes.push({
      name: new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength)),
      mode: (view.getUint32(at + 38, true) >>> 16).toString(8),
    });
    at += 46 + nameLength;
  }
  return modes;
}

/**
 * The names in a folder, for checking that a refused package wrote nothing.
 */
async function names(folder: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) found.push(entry.name);
  return found.sort();
}

Deno.test("packageMac: one notorious.app with every file and its mode, the notices beside it, a checksum", async () => {
  const root = await fakeRepository();
  try {
    const result = await packageMac(root, { architecture: "arm64", adHocSign: false });
    assertEquals(result.archive, join(root, "dist", "notorious-0.15.0-macos-arm64.zip"));
    assertEquals(result.adHocSigned, false);
    const bytes = await Deno.readFile(result.archive);
    assertEquals(result.size, bytes.length);
    assertEquals(readModes(bytes), [
      { name: "notorious.app/Contents/Info.plist", mode: "100644" },
      { name: "notorious.app/Contents/MacOS/laufey_webview", mode: "100755" },
      { name: "notorious.app/Contents/MacOS/libruntime.dylib", mode: "100755" },
      { name: "notorious.app/Contents/Resources/.deno-desktop-app", mode: "100644" },
      { name: "LICENSE", mode: "100644" },
      { name: "THIRD_PARTY_NOTICES.md", mode: "100644" },
    ]);
    const entries = await readZip(bytes, LIMITS);
    const text = (name: string) => {
      const entry = entries.find((candidate) => candidate.name === name);
      return new TextDecoder().decode(entry?.content);
    };
    assertEquals(text("notorious.app/Contents/MacOS/laufey_webview"), "launcher ");
    assertEquals(text("LICENSE"), "LICENSE\n");
    // The bundle names the release, not deno desktop's 1.0, and keeps everything else.
    const plist = text("notorious.app/Contents/Info.plist");
    assertMatch(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>0\.15\.0<\/string>/);
    assertMatch(plist, /<key>CFBundleVersion<\/key>\s*<string>0\.15\.0<\/string>/);
    assertMatch(plist, /<string>laufey_webview<\/string>/);
    const checksum = await Deno.readTextFile(result.checksum);
    assertMatch(checksum, /^[0-9a-f]{64} {2}notorious-0\.15\.0-macos-arm64\.zip\n$/);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    assertEquals(
      checksum.slice(0, 64),
      [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageMac: the same bundle makes the same bytes, and Intel and Apple silicon are named apart", async () => {
  const root = await fakeRepository();
  try {
    const first = await packageMac(root, { architecture: "x64", adHocSign: false });
    const second = await packageMac(root, { architecture: "x64", adHocSign: false });
    assertEquals(first.archive, join(root, "dist", "notorious-0.15.0-macos-x64.zip"));
    assertEquals(await Deno.readFile(first.archive), await Deno.readFile(second.archive));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageMac: the ad-hoc signature is made and verified before the zip, and what it adds is packed", async () => {
  const root = await fakeRepository();
  try {
    const calls: string[][] = [];
    const result = await packageMac(root, {
      architecture: "arm64",
      adHocSign: true,
      run: async (program, args) => {
        calls.push([program, ...args]);
        // codesign writes its seal into the bundle.
        const sealed = join(root, MAC_BUILD_FOLDER, "Contents", "_CodeSignature");
        await Deno.mkdir(sealed, { recursive: true });
        await Deno.writeTextFile(join(sealed, "CodeResources"), "seal");
        return 0;
      },
    });
    const bundle = join(root, MAC_BUILD_FOLDER);
    assertEquals(calls, [
      ["codesign", "--force", "--deep", "--sign", "-", bundle],
      ["codesign", "--verify", "--deep", "--strict", bundle],
    ]);
    assertEquals(result.adHocSigned, true);
    const entries = await readZip(await Deno.readFile(result.archive), LIMITS);
    assert(
      entries.some((entry) => entry.name === "notorious.app/Contents/_CodeSignature/CodeResources"),
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("signAdHoc: a codesign that fails stops the package with an IOError and writes no zip", async () => {
  const root = await fakeRepository();
  try {
    for (const failing of [0, 1]) {
      let call = 0;
      await assertRejects(
        () =>
          packageMac(root, {
            architecture: "arm64",
            adHocSign: true,
            run: () => Promise.resolve(call++ === failing ? 1 : 0),
          }),
        IOError,
        "failed with exit code 1",
      );
    }
    assertEquals(await names(join(root, "dist")), ["notorious.app"]);
    await assertRejects(() => signAdHoc("x", () => Promise.resolve(70)), IOError, "70");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageMac refuses a missing launcher, plist or wrong build, writing nothing", async () => {
  const root = await fakeRepository();
  const bundle = join(root, MAC_BUILD_FOLDER);
  try {
    // A Windows file beside Contents/, then the launcher gone, then the plist gone: each is named.
    await Deno.writeTextFile(join(bundle, "notorious.exe"), "MZ");
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      InvalidOperationError,
      "notorious.exe in the bundle is outside Contents/",
    );
    await Deno.remove(join(bundle, "notorious.exe"));
    await Deno.remove(join(bundle, "Contents", "MacOS", "laufey_webview"));
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      InvalidOperationError,
      "Contents/MacOS/laufey_webview is missing",
    );
    await Deno.remove(join(bundle, "Contents", "Info.plist"));
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      InvalidOperationError,
      "Contents/Info.plist is missing",
    );
    assertEquals(await names(join(root, "dist")), ["notorious.app"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageMac refuses a folder with no bundle, a missing notice, a wrong version and 0.0.0", async () => {
  const root = await fakeRepository();
  try {
    // The version asked for must be the app's; a missing notice is named; an empty folder has no plist.
    await assertRejects(
      () => packageMac(root, { version: "0.14.0", architecture: "arm64", adHocSign: false }),
      ArgumentError,
    );
    await Deno.remove(join(root, "THIRD_PARTY_NOTICES.md"));
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      NotFoundError,
      "THIRD_PARTY_NOTICES.md",
    );
    await Deno.remove(join(root, MAC_BUILD_FOLDER), { recursive: true });
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      InvalidOperationError,
      "Contents/Info.plist is missing",
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
  const unreleased = await fakeRepository("0.0.0");
  try {
    await assertRejects(
      () => packageMac(unreleased, { architecture: "arm64", adHocSign: false }),
      InvalidOperationError,
      "0.0.0",
    );
  } finally {
    await Deno.remove(unreleased, { recursive: true });
  }
});

Deno.test("packageMac: hostile: a bundle that holds the dev feedback marker is refused, nothing written", async () => {
  const root = await fakeRepository();
  try {
    await Deno.writeTextFile(
      join(root, MAC_BUILD_FOLDER, "Contents", "MacOS", "libruntime.dylib"),
      `${"y".repeat(70_000)}data-${FEEDBACK_MARKER}`,
    );
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      InvalidOperationError,
      "dev feedback marker",
    );
    assertEquals(await names(join(root, "dist")), ["notorious.app"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageMac: hostile: a plist whose launcher is a path is refused, not followed", async () => {
  const root = await fakeRepository();
  try {
    const plist = join(root, MAC_BUILD_FOLDER, "Contents", "Info.plist");
    await Deno.writeTextFile(plist, PLIST.replace("laufey_webview", "../../../etc/passwd"));
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      FormatError,
      "CFBundleExecutable",
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("bundleExecutable: a plain name is read, a path, a hidden name or nothing is refused", () => {
  assertEquals(bundleExecutable(PLIST), "laufey_webview");
  const named = (name: string) => PLIST.replace("laufey_webview", name);
  for (
    const bad of ["", "  ", "../x", "a/b", "a\\b", ".hidden", "a:b", "a\u0000b", "x".repeat(101)]
  ) {
    assertThrows(() => bundleExecutable(named(bad)), FormatError, undefined, JSON.stringify(bad));
  }
  assertThrows(() => bundleExecutable("<plist></plist>"), FormatError);
  assertThrows(() => bundleExecutable(""), FormatError);
  for (const word of PROTOTYPE_WORDS) assertEquals(bundleExecutable(named(word)), word);
});

Deno.test("stampBundleVersion: both version keys are set, and a version that could break the XML is refused", () => {
  // Both keys carry the release afterwards, and stamping twice is the same as once.
  const stamped = stampBundleVersion(PLIST, "0.35.3");
  assertEquals(stamped.includes("<string>1.0</string>"), false);
  assertEquals(stamped.match(/<string>0\.35\.3<\/string>/g)?.length, 2);
  assertEquals(stampBundleVersion(stamped, "0.35.3"), stamped, "stamping again changes nothing");
  assertEquals(
    stamped.replaceAll("0.35.3", "1.0").replace("1.0.0", "1.0"),
    PLIST.replace("1.0.0", "1.0"),
  );
  // A version that is not three numbers could close the string and add a key.
  for (
    const bad of ["", "1.0", "1.0.0.0", "a.b.c", "1.0.0</string><x/>", "0.0.1\n", ...TEXT_EDGES]
  ) {
    assertThrows(
      () => stampBundleVersion(PLIST, bad),
      ArgumentError,
      undefined,
      JSON.stringify(bad),
    );
  }
  assertThrows(
    () => stampBundleVersion("<plist></plist>", "1.0.0"),
    FormatError,
    "CFBundleShortVersionString",
  );
  assertThrows(
    () => stampBundleVersion(PLIST.replace("CFBundleVersion", "Other"), "1.0.0"),
    FormatError,
    "CFBundleVersion",
  );
});

Deno.test("macFileMode: programs and libraries are executable, everything else is not", () => {
  assertEquals(macFileMode("Contents/MacOS/laufey_webview").toString(8), "755");
  assertEquals(macFileMode("Contents/MacOS/libruntime.dylib").toString(8), "755");
  assertEquals(macFileMode("Contents/Frameworks/other.dylib").toString(8), "755");
  assertEquals(macFileMode("Contents/Resources/lib.so").toString(8), "755");
  for (const path of ["Contents/Info.plist", "Contents/Resources/.deno-desktop-app", "MacOS/x"]) {
    assertEquals(macFileMode(path).toString(8), "644", path);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(macFileMode(`Contents/${word}`).toString(8), "644");
  }
});

Deno.test("macBundleProblems: a whole bundle passes, and each defect is named", () => {
  const file = (path: string) => ({ path, kind: "file" as const });
  const folder = (path: string) => ({ path, kind: "folder" as const });
  const good = [
    folder("Contents"),
    file("Contents/Info.plist"),
    folder("Contents/MacOS"),
    file("Contents/MacOS/laufey_webview"),
  ];
  assertEquals(macBundleProblems(good, "laufey_webview"), []);
  assertEquals(macBundleProblems([], undefined), [
    "Contents/Info.plist is missing from the bundle",
  ]);
  assertEquals(
    macBundleProblems([...good, { path: "Contents/MacOS/link", kind: "other" }], "laufey_webview"),
    ["Contents/MacOS/link in the bundle is a link or special file, which is not packed"],
  );
  assertEquals(
    macBundleProblems([...good, file("stray.txt")], "laufey_webview"),
    ["stray.txt in the bundle is outside Contents/"],
  );
  assertEquals(macBundleProblems(good, "other").length, 1);
  // A file named like the folder, or a path that only starts with the word, is outside Contents/.
  assertEquals(macBundleProblems([...good, file("ContentsX/a")], "laufey_webview").length, 1);
  const many = Array.from(
    { length: MAC_MAXIMUM_FILES + 1 },
    (_, index) => file(`Contents/Resources/${index}`),
  );
  assertEquals(macBundleProblems([...good, ...many], "laufey_webview").length, 1);
  for (const path of [...PROTOTYPE_WORDS, ...PATH_ESCAPES]) {
    assert(macBundleProblems([...good, file(path)], "laufey_webview").length <= 1, path);
  }
});

Deno.test("walkBundle: files and folders at every depth, sorted, and a missing folder lists nothing", async () => {
  const root = await fakeRepository();
  try {
    const listed = await walkBundle(join(root, MAC_BUILD_FOLDER));
    assertEquals(listed.map((entry) => `${entry.kind}:${entry.path}`), [
      "folder:Contents",
      "file:Contents/Info.plist",
      "folder:Contents/MacOS",
      "file:Contents/MacOS/laufey_webview",
      "file:Contents/MacOS/libruntime.dylib",
      "folder:Contents/Resources",
      "file:Contents/Resources/.deno-desktop-app",
    ]);
    assertEquals(await walkBundle(join(root, "no", "such", "folder")), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("walkBundle: a link in the bundle is listed as other, so the package refuses it", async () => {
  const root = await fakeRepository();
  try {
    const bundle = join(root, MAC_BUILD_FOLDER);
    try {
      await Deno.symlink(join(bundle, "Contents", "Info.plist"), join(bundle, "Contents", "link"));
    } catch (error) {
      // Windows makes a link only with a privilege; the pure check above covers the refusal.
      if (!(error instanceof Deno.errors.PermissionDenied) && !(error instanceof Error)) {
        throw error;
      }
      return;
    }
    const listed = await walkBundle(bundle);
    assertEquals(listed.find((entry) => entry.path === "Contents/link")?.kind, "other");
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      InvalidOperationError,
      "a link or special file",
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("macPackageName and parseMacOptions: ordinary, boundary and hostile input", () => {
  assertEquals(macPackageName("0.15.0", "arm64"), "notorious-0.15.0-macos-arm64.zip");
  assertEquals(macPackageName("1.2.3", "x64"), "notorious-1.2.3-macos-x64.zip");
  assertThrows(() => macPackageName("0.0.0", "arm64"), InvalidOperationError);
  assertThrows(() => macPackageName("../1.0.0", "arm64"));
  assertThrows(() => macPackageName("1.0", "arm64"));
  // Options in any order are read; the default is Apple silicon with a build.
  assertEquals(parseMacOptions([]), { architecture: "arm64", skipBuild: false });
  assertEquals(parseMacOptions(["--version", "0.15.0", "--arch", "x64", "--skip-build"]), {
    version: "0.15.0",
    architecture: "x64",
    skipBuild: true,
  });
  assertEquals(parseMacOptions(["--arch", "arm64", "--version", "1.0.0"]), {
    version: "1.0.0",
    architecture: "arm64",
    skipBuild: false,
  });
  // A flag with no value, an unknown architecture, a typo and every hostile word is refused.
  const refused = [
    ["--version"],
    ["--arch"],
    ["--arch", "arm"],
    ["--arch", "ARM64"],
    ["--arch", "x86_64"],
    ["--arch", ""],
    ["--verison", "1.0.0"],
    ["arm64"],
    ["a", "b", "c"],
    ...PROTOTYPE_WORDS.map((word) => ["--arch", word]),
    ...PROTOTYPE_WORDS.map((word) => [word]),
    ...PATH_ESCAPES.map((path) => ["--arch", path]),
    ...TEXT_EDGES.map((text) => ["--arch", text]),
  ];
  for (const args of refused) {
    assertThrows(() => parseMacOptions(args), ArgumentError, undefined, JSON.stringify(args));
  }
});

Deno.test("macBuildArguments names the build task and the architecture, and the zip names its app", () => {
  assertEquals(macBuildArguments("arm64"), ["task", "build:mac", "arm64"]);
  assertEquals(macBuildArguments("x64"), ["task", "build:mac", "x64"]);
  assertEquals(MAC_APP_NAME, "notorious.app");
  assertEquals(MAC_BUILD_FOLDER.replaceAll("\\", "/"), `dist/${MAC_APP_NAME}`);
});

Deno.test("install pages: each says macOS 12 or later, the minimum the shipped binaries state (#3932)", async () => {
  const pages = [
    "docs/features/install-macos.md",
    "site/source/pages/docs/install-macos.html",
    "site/docs/install-macos.html",
  ];
  for (const page of pages) {
    const text = await Deno.readTextFile(new URL(`../../${page}`, import.meta.url));
    assertMatch(text, /macOS 12 or later/, page);
    // No other floor is stated: not the 10.15 that `deno desktop` writes in its plist, and not a
    // number below 12 with "or later".
    assertEquals(text.includes("10.15 or later"), false, page);
    assertEquals(/macOS 1[01](\.\d+)? (or later|or newer|\+)/i.test(text), false, page);
  }
});

Deno.test("packageMac: LSMinimumSystemVersion is the highest minimum the bundle's binaries state", async () => {
  const root = await fakeRepository();
  try {
    const macos = join(root, MAC_BUILD_FOLDER, "Contents", "MacOS");
    // The launcher is a universal file (11.0 and 10.15), the runtime library says 12.0.
    await Deno.writeFile(
      join(macos, "laufey_webview"),
      universal([thin([build(1, 11)]), thin([build(1, 10, 15)])]),
    );
    const result = await packageMac(root, { architecture: "arm64", adHocSign: false });
    const entries = await readZip(await Deno.readFile(result.archive), LIMITS);
    const entry = entries.find((one) => one.name === "notorious.app/Contents/Info.plist");
    assertMatch(
      new TextDecoder().decode(entry?.content),
      /<key>LSMinimumSystemVersion<\/key>\s*<string>12\.0<\/string>/,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageMac: a binary that says a higher minimum than the runtime library wins", async () => {
  const root = await fakeRepository();
  try {
    const macos = join(root, MAC_BUILD_FOLDER, "Contents", "MacOS");
    await Deno.writeFile(join(macos, "laufey_webview"), thin([build(1, 14, 2)]));
    const result = await packageMac(root, { architecture: "arm64", adHocSign: false });
    const entries = await readZip(await Deno.readFile(result.archive), LIMITS);
    const entry = entries.find((one) => one.name === "notorious.app/Contents/Info.plist");
    assertMatch(new TextDecoder().decode(entry?.content), /<string>14\.2<\/string>/);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageMac: hostile: a damaged binary, or none that states a minimum, refuses the pack", async () => {
  const root = await fakeRepository();
  try {
    const macos = join(root, MAC_BUILD_FOLDER, "Contents", "MacOS");
    const runtime = thin([build(1, 12)]);
    await Deno.writeFile(join(macos, "libruntime.dylib"), runtime.subarray(0, runtime.length - 6));
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      FormatError,
      "damaged",
    );
    await Deno.writeTextFile(join(macos, "libruntime.dylib"), "runtime ");
    await assertRejects(
      () => packageMac(root, { architecture: "arm64", adHocSign: false }),
      FormatError,
      "no binary in the bundle states",
    );
    assertEquals(await names(join(root, "dist")).catch(() => []), ["notorious.app"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("stampMinimumSystem: sets the key, and refuses a missing key or a version that could break the plist", () => {
  const stamped = stampMinimumSystem(PLIST, "12.0");
  assertMatch(stamped, /<key>LSMinimumSystemVersion<\/key>\s*<string>12\.0<\/string>/);
  assertEquals(stamped.replace("12.0", "10.15"), PLIST);
  assertThrows(
    () => stampMinimumSystem(PLIST.replace("LSMinimumSystemVersion", "Other"), "12.0"),
    FormatError,
    "LSMinimumSystemVersion",
  );
  for (const bad of ["", "12", "12.0</string>", "x.y", "1".repeat(50), "12.0.0.0", ...TEXT_EDGES]) {
    assertThrows(() => stampMinimumSystem(PLIST, bad), ArgumentError, undefined, bad);
  }
});
