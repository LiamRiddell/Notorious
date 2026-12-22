/**
 * @module
 * The macOS disk image (tools/installerMac.ts, ADR-0654): the image's and volume's names, the
 * `hdiutil` and `ditto` arguments (single arguments, so a space or quote cannot split them), the
 * refusal of a bundle for another version, of a hostile version and of a run off a Mac, and a run
 * with stand-in tools that stages the app, the Applications link and the notices and leaves only
 * the image and its checksum.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  NotFoundError,
} from "@notorious/validation/errors";
import {
  buildMacInstaller,
  dittoArguments,
  hdiutilCreateArguments,
  hdiutilVerifyArguments,
  macDiskImageName,
  macVolumeName,
  parseMacInstallerOptions,
  plistShortVersion,
  refuseWrongBundle,
} from "../installerMac.ts";
import { MAC_REPOSITORY_FILES } from "../packageMac.ts";

const PLIST = (version: string) =>
  `<plist><dict><key>CFBundleShortVersionString</key>\n  <string>${version}</string></dict></plist>`;

Deno.test("macDiskImageName and macVolumeName: named for the version and architecture", () => {
  assertEquals(macDiskImageName("0.35.3", "arm64"), "notorious-0.35.3-macos-arm64.dmg");
  assertEquals(macDiskImageName("0.35.3", "x64"), "notorious-0.35.3-macos-x64.dmg");
  assertEquals(macVolumeName("0.35.3"), "Notorious 0.35.3");
  assertThrows(
    () => macDiskImageName("0.35.3", "ppc"),
    ArgumentError,
  );
  assertThrows(() => macDiskImageName("0.0.0", "x64"), InvalidOperationError);
  for (const version of ["1.2.3; rm -rf ~", "1.2.3 $(id)", "../1.2.3", ...PROTOTYPE_WORDS]) {
    assertThrows(() => macDiskImageName(version, "x64"), ArgumentError, undefined, version);
    assertThrows(() => macVolumeName(version), ArgumentError, undefined, version);
  }
});

Deno.test("hdiutil and ditto arguments: each path is one argument, spaces and quotes included", () => {
  const staging = '/Users/a b/"quoted"/dmg staging';
  assertEquals(hdiutilCreateArguments("Notorious 0.35.3", staging, "/d/x y.dmg"), [
    "create",
    "-volname",
    "Notorious 0.35.3",
    "-srcfolder",
    staging,
    "-fs",
    "HFS+",
    "-format",
    "UDZO",
    "-ov",
    "/d/x y.dmg",
  ]);
  assertEquals(hdiutilVerifyArguments("/d/x y.dmg"), ["verify", "/d/x y.dmg"]);
  assertEquals(dittoArguments("/a b/notorious.app", "/c d/notorious.app"), [
    "/a b/notorious.app",
    "/c d/notorious.app",
  ]);
});

Deno.test("plistShortVersion: reads the version, and nothing from a plist without one", () => {
  assertEquals(plistShortVersion(PLIST("0.35.3")), "0.35.3");
  assertEquals(plistShortVersion("<plist></plist>"), undefined);
});

Deno.test("parseMacInstallerOptions: version and arch in any order, a typo is an ArgumentError", () => {
  assertEquals(parseMacInstallerOptions([]), { architecture: "arm64" });
  assertEquals(parseMacInstallerOptions(["--arch", "x64", "--version", "1.2.3"]), {
    version: "1.2.3",
    architecture: "x64",
  });
  assertThrows(() => parseMacInstallerOptions(["--arch", "mips"]), ArgumentError);
  assertThrows(() => parseMacInstallerOptions(["--archh", "x64"]), ArgumentError);
  assertThrows(() => parseMacInstallerOptions(["--version"]), ArgumentError);
});

/**
 * A repository with the desktop version, the notices and a stamped bundle.
 */
async function fakeRepository(bundleVersion = "0.35.3", withBundle = true): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "notorious mac installer " });
  await Deno.mkdir(join(root, "apps", "desktop"), { recursive: true });
  await Deno.writeTextFile(
    join(root, "apps", "desktop", "deno.json"),
    JSON.stringify({ version: "0.35.3" }),
  );
  for (const name of MAC_REPOSITORY_FILES) await Deno.writeTextFile(join(root, name), name);
  await Deno.mkdir(join(root, "dist"), { recursive: true });
  if (withBundle) {
    const contents = join(root, "dist", "notorious.app", "Contents");
    await Deno.mkdir(contents, { recursive: true });
    await Deno.writeTextFile(join(contents, "Info.plist"), PLIST(bundleVersion));
  }
  return root;
}

Deno.test("refuseWrongBundle: a missing bundle and another version are refused", async () => {
  const root = await fakeRepository("0.35.2");
  try {
    await assertRejects(
      () => refuseWrongBundle(join(root, "dist", "notorious.app"), "0.35.3"),
      InvalidOperationError,
      "not 0.35.3",
    );
    await assertRejects(
      () => refuseWrongBundle(join(root, "dist", "none.app"), "0.35.3"),
      NotFoundError,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("buildMacInstaller: copies the app, links Applications, makes and verifies the image, writes the checksum", async () => {
  // The stand-in tools see the staging folder as the real ones would.
  const root = await fakeRepository();
  try {
    const calls: Array<[string, readonly string[]]> = [];
    const result = await buildMacInstaller(root, {
      architecture: "x64",
      run: async (program, args) => {
        calls.push([program, args]);
        if (program === "hdiutil" && args[0] === "create") {
          assert((await Deno.stat(String(args[4]))).isDirectory, "the staging folder exists");
          for (const name of MAC_REPOSITORY_FILES) {
            assert((await Deno.stat(join(String(args[4]), name))).isFile, name);
          }
          await Deno.writeTextFile(String(args[10]), "dmg bytes");
        }
        return 0;
      },
    });
    assertEquals(calls.map(([program, args]) => `${program} ${args[0]}`), [
      "ditto " + join(root, "dist", "notorious.app"),
      "ln -s",
      "hdiutil create",
      "hdiutil verify",
    ]);
    assertEquals(calls[1]?.[1]?.[1], "/Applications");
    assertEquals(result.installer, join(root, "dist", "notorious-0.35.3-macos-x64.dmg"));
    assertEquals(result.size, 9);
    assert(
      (await Deno.readTextFile(result.checksum)).endsWith("  notorious-0.35.3-macos-x64.dmg\n"),
    );
    const left: string[] = [];
    for await (const entry of Deno.readDir(join(root, "dist"))) left.push(entry.name);
    assertEquals(left.sort(), [
      "notorious-0.35.3-macos-x64.dmg",
      "notorious-0.35.3-macos-x64.dmg.sha256",
      "notorious.app",
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("buildMacInstaller: a failing hdiutil removes the staging folder and the half image; a wrong bundle writes nothing", async () => {
  // A failure part way leaves only the bundle in dist.
  const root = await fakeRepository();
  try {
    await assertRejects(
      () =>
        buildMacInstaller(root, {
          architecture: "arm64",
          run: async (program, args) => {
            if (program === "hdiutil" && args[0] === "create") {
              await Deno.writeTextFile(String(args[10]), "half");
              return 1;
            }
            return 0;
          },
        }),
      IOError,
      "hdiutil failed with exit code 1",
    );
    await assertRejects(
      () =>
        buildMacInstaller(root, {
          architecture: "arm64",
          version: "0.35.4",
          run: () => Promise.resolve(0),
        }),
      ArgumentError,
    );
    const left: string[] = [];
    for await (const entry of Deno.readDir(join(root, "dist"))) left.push(entry.name);
    assertEquals(left, ["notorious.app"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
  const stale = await fakeRepository("0.35.2");
  try {
    await assertRejects(
      () => buildMacInstaller(stale, { architecture: "arm64", run: () => Promise.resolve(0) }),
      InvalidOperationError,
    );
  } finally {
    await Deno.remove(stale, { recursive: true });
  }
});

Deno.test("buildMacInstaller: off a Mac, with the real tools, it refuses before touching anything", async () => {
  if (Deno.build.os === "darwin") return;
  const root = await fakeRepository();
  try {
    await assertRejects(
      () => buildMacInstaller(root, { architecture: "arm64" }),
      InvalidOperationError,
      "only on a Mac",
    );
    const left: string[] = [];
    for await (const entry of Deno.readDir(join(root, "dist"))) left.push(entry.name);
    assertEquals(left, ["notorious.app"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
