/**
 * @module
 * The Linux installers (tools/installerLinux.ts, ADR-0654): the `.deb` and AppImage names, the
 * repository's menu entry and the control file that is generated, the two staging plans (modes,
 * the link, every path inside the tree), the pinned `appimagetool`'s checksum, the arguments of
 * `dpkg-deb` and `appimagetool`, the refusal of a hostile version, and a run with stand-in tools
 * that leaves each installer with its checksum and removes the staging folders.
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
import { stagingPlanProblems } from "../installerCommon.ts";
import {
  appDirectoryStagingPlan,
  appImageName,
  APPIMAGETOOL_SHA256,
  APPIMAGETOOL_URL,
  APPIMAGETOOL_VERSION,
  appImageToolArguments,
  buildLinuxInstallers,
  checkAppImageTool,
  debControl,
  debName,
  debStagingPlan,
  desktopEntryProblems,
  dpkgArguments,
  parseLinuxInstallerOptions,
} from "../installerLinux.ts";
import { LINUX_PACKAGE_FILES } from "../packageLinux.ts";
import { appRunScript, debLauncherScript } from "../linuxLauncher.ts";

const REPOSITORY = new URL("../../", import.meta.url);
const ROOT = "/work/notorious";
const INPUT = { version: "0.35.3", root: ROOT, installedSize: 200_000 };

Deno.test("debName and appImageName: named for the version, and a hostile version is refused", () => {
  assertEquals(debName("0.35.3"), "notorious-0.35.3-linux-x64.deb");
  assertEquals(appImageName("0.35.3"), "notorious-0.35.3-linux-x64.AppImage");
  for (const version of ["1.2.3\nDepends: evil", "1.2.3 ", "1.2.3`id`", "x", ...PROTOTYPE_WORDS]) {
    assertThrows(() => debName(version), ArgumentError, undefined, JSON.stringify(version));
    assertThrows(() => appImageName(version), ArgumentError, undefined, JSON.stringify(version));
    assertThrows(() => debControl(version, 10), ArgumentError, undefined, JSON.stringify(version));
  }
  assertThrows(() => debName("0.0.0"), InvalidOperationError);
});

Deno.test("the repository's menu entry passes desktopEntryProblems, and a damaged one does not", async () => {
  const entry = await Deno.readTextFile(
    new URL("apps/desktop/linux/notorious.desktop", REPOSITORY),
  );
  assertEquals(desktopEntryProblems(entry), []);
  assertEquals(desktopEntryProblems(entry.replace("Exec=notorious", "")).length, 1 + 1);
  for (
    const damaged of [
      entry.replace("Exec=notorious", "Exec=/tmp/x; rm -rf ~"),
      entry.replace("Exec=notorious", 'Exec="notorious" %F'),
      entry.replace("Icon=notorious", "Icon=../../etc/passwd"),
      entry.replace("Office;Graphics;", "Office;Graphics"),
      entry.replaceAll("\n", "\r\n"),
      "",
    ]
  ) {
    assert(desktopEntryProblems(damaged).length > 0, damaged.slice(0, 60));
  }
});

Deno.test("debControl: the fields dpkg needs, dependencies on GTK, WebKitGTK and the library versions the program needs, and a checked size", () => {
  const control = debControl("0.35.3", 197_000);
  const lines = control.split("\n");
  for (
    const line of [
      "Package: notorious",
      "Version: 0.35.3",
      "Architecture: amd64",
      "Installed-Size: 197000",
      "Depends: libgtk-3-0t64 | libgtk-3-0, libwebkit2gtk-4.1-0, libc6 (>= 2.34), libstdc++6 (>= 12)",
    ]
  ) {
    assert(lines.includes(line), line);
  }
  assertMatch(control, /^Maintainer: .+ <.+@.+>$/m);
  assert(control.endsWith("\n") && !control.includes("\r"));
  // A field line never starts with a space except the description's continuation lines.
  assert(lines.filter((line) => line.startsWith(" ")).every((line) => line.length > 1));
  for (const size of [0, -1, 1.5, NaN, 1e12]) {
    assertThrows(() => debControl("0.35.3", size), ArgumentError);
  }
});

Deno.test("debStagingPlan: the program and library 0755 under /opt, a link in /usr/bin, the entry, the icon and the license", () => {
  const plan = debStagingPlan(INPUT);
  assertEquals(stagingPlanProblems(plan), []);
  const byPath = new Map(plan.map((entry) => [entry.path, entry]));
  for (const program of ["opt/notorious/notorious", "opt/notorious/notorious.so"]) {
    const entry = byPath.get(program);
    assertEquals(entry?.kind === "file" ? entry.mode : 0, 0o755, program);
  }
  // A launcher that sets the allocator limit, not a link (ADR-0662).
  assertEquals(byPath.get("usr/bin/notorious"), {
    kind: "text",
    path: "usr/bin/notorious",
    mode: 0o755,
    text: debLauncherScript(),
  });
  const sources = plan.flatMap((entry) => entry.kind === "file" ? [entry.source] : []);
  assert(sources.includes(join(ROOT, "apps", "desktop", "linux", "notorious.desktop")));
  assert(sources.includes(join(ROOT, "packages", "ui", "brand", "png", "app-icon", "win-256.png")));
  assert(sources.includes(join(ROOT, "LICENSE")));
  assertEquals(byPath.get("usr/share/doc/notorious/copyright")?.kind, "file");
  const control = byPath.get("DEBIAN/control");
  assertEquals(control?.kind === "text" ? control.mode : 0, 0o644);
  // Any link target stays inside the package: relative.
  assert(plan.every((entry) => entry.kind !== "symlink" || !entry.target.startsWith("/")));
  assert(
    plan.filter((entry) => entry.kind === "directory").every((entry) => entry.mode === 0o755),
  );
});

Deno.test("appDirectoryStagingPlan: AppRun, the entry and the icon at the top, the program under usr/lib/notorious", () => {
  const plan = appDirectoryStagingPlan(INPUT);
  assertEquals(stagingPlanProblems(plan), []);
  const byPath = new Map(plan.map((entry) => [entry.path, entry]));
  const run = byPath.get("AppRun");
  assertEquals(run?.kind === "text" ? [run.mode, run.text] : [], [0o755, appRunScript()]);
  for (const path of ["notorious.desktop", "notorious.png", "usr/lib/notorious/notorious"]) {
    assertEquals(byPath.get(path)?.kind, "file", path);
  }
  assertEquals(byPath.get(".DirIcon")?.kind, "symlink");
  // The program and its library sit in one folder, as the tarball has them.
  assert(byPath.has("usr/lib/notorious/notorious.so"));
});

Deno.test("appRunScript: starts the program from its own folder through any link, with the arguments", () => {
  const script = appRunScript();
  assert(script.startsWith("#!/bin/sh\n"));
  assert(script.includes('readlink -f "$0"'));
  assert(script.includes('exec "$here/usr/lib/notorious/notorious" "$@"'));
  assert(script.includes(': "${MALLOC_ARENA_MAX:=2}"'));
  assert(!script.includes("\r"));
});

Deno.test("every packed Linux file the plans read exists in LINUX_PACKAGE_FILES", () => {
  const names = new Set(LINUX_PACKAGE_FILES.map((file) => file.name));
  for (
    const name of [
      "notorious",
      "lib/notorious",
      "lib/notorious.so",
      "notorious.desktop",
      "notorious.png",
      "LICENSE",
    ]
  ) {
    assert(names.has(name), name);
  }
});

Deno.test("dpkg-deb and appimagetool arguments", () => {
  assertEquals(dpkgArguments("/s t", "/o u.deb"), [
    "--root-owner-group",
    "-Zxz",
    "--build",
    "/s t",
    "/o u.deb",
  ]);
  // The extract-and-run flag is first, as the AppImage runtime reads it.
  assertEquals(appImageToolArguments("/a b", "/c d.AppImage"), [
    "--appimage-extract-and-run",
    "--no-appstream",
    "/a b",
    "/c d.AppImage",
  ]);
});

Deno.test("the appimagetool pin is a release, a SHA-256 and a download from that release", () => {
  assertMatch(APPIMAGETOOL_VERSION, /^\d+\.\d+\.\d+$/);
  assertMatch(APPIMAGETOOL_SHA256, /^[0-9a-f]{64}$/);
  assert(
    APPIMAGETOOL_URL.startsWith("https://github.com/AppImage/appimagetool/releases/download/"),
  );
  assert(APPIMAGETOOL_URL.includes(`/${APPIMAGETOOL_VERSION}/`));
});

Deno.test("checkAppImageTool: a missing file and a file that is not the pinned release are refused", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-appimagetool-" });
  try {
    await assertRejects(() => checkAppImageTool(join(folder, "none")), NotFoundError);
    const fake = join(folder, "appimagetool");
    await Deno.writeTextFile(fake, "not the tool");
    await assertRejects(() => checkAppImageTool(fake), InvalidOperationError, "checksum differs");
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("parseLinuxInstallerOptions: both flags in any order, a typo is an ArgumentError", () => {
  assertEquals(parseLinuxInstallerOptions([]), {});
  assertEquals(
    parseLinuxInstallerOptions(["--appimagetool", "/t b", "--version", "1.2.3"]),
    { version: "1.2.3", appImageTool: "/t b" },
  );
  assertThrows(() => parseLinuxInstallerOptions(["--appimage", "x"]), ArgumentError);
  assertThrows(() => parseLinuxInstallerOptions(["--version"]), ArgumentError);
});

/**
 * A repository with the desktop version, the files the plans read and a finished Linux build.
 */
async function fakeRepository(withBuild = true): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "notorious linux installer " });
  await Deno.mkdir(join(root, "apps", "desktop", "linux"), { recursive: true });
  await Deno.mkdir(join(root, "packages", "ui", "brand", "png", "app-icon"), { recursive: true });
  await Deno.mkdir(join(root, "dist", "notorious"), { recursive: true });
  await Deno.writeTextFile(
    join(root, "apps", "desktop", "deno.json"),
    JSON.stringify({ version: "0.35.3" }),
  );
  await Deno.copyFile(
    new URL("apps/desktop/linux/notorious.desktop", REPOSITORY),
    join(root, "apps", "desktop", "linux", "notorious.desktop"),
  );
  await Deno.writeTextFile(join(root, "packages/ui/brand/png/app-icon/win-256.png"), "png");
  for (const name of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
    await Deno.writeTextFile(join(root, name), name);
  }
  if (withBuild) {
    for (const name of ["notorious", "notorious.so"]) {
      await Deno.writeTextFile(join(root, "dist", "notorious", name), "x".repeat(2048));
    }
  }
  return root;
}

/**
 * Names of a folder, sorted.
 */
async function names(folder: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) found.push(entry.name);
  return found.sort();
}

Deno.test("buildLinuxInstallers: dpkg-deb packs the staged tree and the AppImage tool packs the AppDir, each with a checksum", async () => {
  const root = await fakeRepository();
  try {
    const tool = join(root, "appimagetool");
    await Deno.writeTextFile(tool, "unpinned");
    // The stand-in tool's file is not the pinned release, so the AppImage is refused first.
    await assertRejects(
      () =>
        buildLinuxInstallers(root, {
          appImageTool: tool,
          run: () => Promise.resolve(0),
          link: () => Promise.resolve(),
        }),
      InvalidOperationError,
    );
    const calls: Array<[string, readonly string[]]> = [];
    const results = await buildLinuxInstallers(root, {
      run: async (program, args) => {
        calls.push([program, args]);
        if (args.includes("--build")) {
          const control = await Deno.readTextFile(join(String(args[3]), "DEBIAN", "control"));
          assertMatch(control, /^Installed-Size: \d+$/m);
          await Deno.writeTextFile(String(args.at(-1)), "deb bytes");
        }
        return 0;
      },
      link: () => Promise.resolve(),
    });
    assertEquals(results.map((result) => result.size), [9]);
    assertEquals(calls.map(([program, args]) => `${program} ${args[0]}`), [
      "dpkg-deb --root-owner-group",
      "dpkg-deb --info",
    ]);
    assertEquals(await names(join(root, "dist")), [
      "notorious",
      "notorious-0.35.3-linux-x64.deb",
      "notorious-0.35.3-linux-x64.deb.sha256",
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("buildLinuxInstallers: a failing dpkg-deb leaves no half file or staging folder; a missing build, a damaged entry and a wrong version are refused", async () => {
  // Each refusal below happens before dpkg-deb leaves a file in dist.
  const root = await fakeRepository();
  try {
    await assertRejects(
      () =>
        buildLinuxInstallers(root, {
          run: async (_program, args) => {
            await Deno.writeTextFile(String(args.at(-1)), "half");
            return 2;
          },
          link: () => Promise.resolve(),
        }),
      IOError,
      "dpkg-deb failed with exit code 2",
    );
    assertEquals(await names(join(root, "dist")), ["notorious"]);
    await assertRejects(
      () => buildLinuxInstallers(root, { version: "0.35.4", run: () => Promise.resolve(0) }),
      ArgumentError,
    );
    const entry = join(root, "apps", "desktop", "linux", "notorious.desktop");
    await Deno.writeTextFile(
      entry,
      (await Deno.readTextFile(entry)).replace("Exec=notorious", "Exec=x y"),
    );
    await assertRejects(
      () => buildLinuxInstallers(root, { run: () => Promise.resolve(0) }),
      InvalidOperationError,
      "menu entry",
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
  const empty = await fakeRepository(false);
  try {
    await assertRejects(
      () => buildLinuxInstallers(empty, { run: () => Promise.resolve(0) }),
      InvalidOperationError,
      "run deno task package:linux first",
    );
  } finally {
    await Deno.remove(empty, { recursive: true });
  }
});

Deno.test("buildLinuxInstallers: off Linux, with the real tools, it refuses before touching anything", async () => {
  if (Deno.build.os === "linux") return;
  const root = await fakeRepository();
  try {
    await assertRejects(() => buildLinuxInstallers(root), InvalidOperationError, "on Linux");
    assertEquals(await names(join(root, "dist")), ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
