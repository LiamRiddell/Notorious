/**
 * @module
 * The Windows installer (tools/installerWindows.ts, ADR-0654): the setup's name, the generated
 * Inno Setup script (per person, no administrator, a Start menu entry, an uninstaller with the
 * app's icon, the same five files as the zip), the refusal of a version or a path that would
 * become script syntax, the compiler's search and arguments, and a run with a stand-in compiler
 * that leaves the setup, its checksum and nothing else behind.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  NotFoundError,
} from "@notorious/validation/errors";
import {
  buildWindowsInstaller,
  compilerArguments,
  compilerCandidates,
  findCompiler,
  innoPathProblem,
  innoScript,
  parseWindowsInstallerOptions,
  WINDOWS_APP_ID,
  WINDOWS_PROJECT_URL,
  windowsSetupName,
  WIZARD_LARGE_WIDTHS,
  WIZARD_SMALL_WIDTHS,
  wizardImageList,
} from "../installerWindows.ts";
import { PACKAGE_FILES } from "../packageWindows.ts";

const ROOT = "C:\\work\\notorious";

Deno.test("windowsSetupName: named for the version and refused for a hostile one", () => {
  assertEquals(windowsSetupName("0.35.3"), "notorious-0.35.3-windows-x64-setup.exe");
  assertThrows(() => windowsSetupName("0.35.3 & calc"), ArgumentError);
  assertThrows(() => windowsSetupName("0.0.0"), InvalidOperationError);
});

Deno.test("innoScript: per person, a Start menu entry, an uninstaller with the icon, and the zip's five files", () => {
  const script = innoScript({ version: "0.35.3", root: ROOT, outputFolder: `${ROOT}\\dist` });
  const lines = script.split("\r\n");
  for (
    const line of [
      `AppId={{${WINDOWS_APP_ID}}`,
      "AppVersion=0.35.3",
      "PrivilegesRequired=lowest",
      "DefaultDirName={autopf}\\Notorious",
      "ArchitecturesInstallIn64BitMode=x64compatible",
      "UninstallDisplayIcon={app}\\notorious.exe",
      "OutputBaseFilename=notorious-0.35.3-windows-x64-setup",
      `OutputDir=${ROOT}\\dist`,
      `SetupIconFile=${ROOT}\\dist\\notorious\\AppIcon.ico`,
      'Name: "{autoprograms}\\Notorious"; Filename: "{app}\\notorious.exe"',
    ]
  ) {
    assert(lines.includes(line), line);
  }
  // No administrator right is ever asked for, and no machine-wide place is written.
  assert(!/PrivilegesRequired=admin|\{pf\}|\{commonpf\}|\{sys\}/.test(script));
  // Every file the zip holds is installed, from where the zip reads it.
  const files = lines.filter((line) => line.startsWith("Source:"));
  assertEquals(files.length, PACKAGE_FILES.length);
  for (const file of PACKAGE_FILES) {
    const folder = file.source === "build" ? `${ROOT}\\dist\\notorious` : ROOT;
    assert(
      files.includes(`Source: "${folder}\\${file.name}"; DestDir: "{app}"; Flags: ignoreversion`),
    );
  }
  // The uninstaller removes the page cache beside the program, and no vault or app data.
  assert(lines.includes('Type: filesandordirs; Name: "{app}\\notorious.exe.WebView2"'));
  assert(!/AppData|Documents|vault/i.test(lines.filter((line) => line.startsWith("Type:")).join()));
});

Deno.test("innoScript: the project's links and the brand's pictures at every display scale", () => {
  const lines = innoScript({ version: "0.35.3", root: ROOT, outputFolder: `${ROOT}\\dist` })
    .split("\r\n");
  for (
    const line of [
      `AppPublisherURL=${WINDOWS_PROJECT_URL}`,
      `AppSupportURL=${WINDOWS_PROJECT_URL}/issues`,
      `AppUpdatesURL=${WINDOWS_PROJECT_URL}/releases`,
      `WizardImageFile=${ROOT}\\apps\\desktop\\windows\\wizard-large-164.bmp,${ROOT}\\apps\\desktop\\windows\\wizard-large-246.bmp,${ROOT}\\apps\\desktop\\windows\\wizard-large-328.bmp,${ROOT}\\apps\\desktop\\windows\\wizard-large-410.bmp`,
      `WizardSmallImageFile=${ROOT}\\apps\\desktop\\windows\\wizard-small-55.bmp,${ROOT}\\apps\\desktop\\windows\\wizard-small-83.bmp,${ROOT}\\apps\\desktop\\windows\\wizard-small-110.bmp,${ROOT}\\apps\\desktop\\windows\\wizard-small-138.bmp`,
    ]
  ) {
    assert(lines.includes(line), line);
  }
});

Deno.test("wizardImageList: every picture it names is in the repository, and a comma is refused", async () => {
  const root = new URL("../..", import.meta.url);
  for (
    const [kind, widths] of [["large", WIZARD_LARGE_WIDTHS], [
      "small",
      WIZARD_SMALL_WIDTHS,
    ]] as const
  ) {
    for (const width of widths) {
      const file = new URL(`apps/desktop/windows/wizard-${kind}-${width}.bmp`, root);
      const bytes = await Deno.readFile(file);
      // A Windows bitmap starts with "BM".
      assertEquals([bytes[0], bytes[1]], [0x42, 0x4d], file.pathname);
    }
  }
  assertThrows(() => wizardImageList("C:\\a,b", "large", [164]), ArgumentError, "comma");
  assertEquals(wizardImageList(ROOT, "small", []), "");
});

Deno.test("innoScript: a folder with spaces is quoted and kept", () => {
  const root = "C:\\Users\\A Person\\My Projects\\notorious";
  const script = innoScript({ version: "1.0.0", root, outputFolder: `${root}\\dist` });
  assert(script.includes(`Source: "${root}\\dist\\notorious\\notorious.exe"`));
  assert(script.includes(`OutputDir=${root}\\dist`));
});

Deno.test("innoScript: a version or a path that would become script syntax is refused", () => {
  // Each value below would be read by Inno Setup as syntax.
  const good = { root: ROOT, outputFolder: `${ROOT}\\dist` };
  for (
    const version of ["1.2.3\r\n[Run]", '1.2.3"', "1.2.3}", "{app}", "1.2", "$(x)", "1.2.3;", ""]
  ) {
    assertThrows(() => innoScript({ ...good, version }), ArgumentError, undefined, version);
  }
  for (
    const root of [
      'C:\\a"b',
      "C:\\a{app}b",
      "C:\\a}b",
      "C:\\a#define x",
      "C:\\a%PATH%",
      "C:\\a\r\n[Run]\r\nFilename: calc.exe",
      "relative\\path",
      "\\\\server\\share",
      `C:\\${"x".repeat(250)}`,
    ]
  ) {
    assertThrows(
      () => innoScript({ version: "1.2.3", root, outputFolder: `${root}\\dist` }),
      ArgumentError,
      "path is refused",
      JSON.stringify(root).slice(0, 30),
    );
  }
});

Deno.test("innoPathProblem: drive paths with spaces and dots pass", () => {
  assertEquals(innoPathProblem("C:\\Program Files (x86)\\a.b\\c-d_e"), undefined);
  assert(innoPathProblem("/unix/path") !== undefined);
});

Deno.test("compilerCandidates and findCompiler: machine-wide first, then the per person winget install", async () => {
  const environment = (name: string): string | undefined =>
    ({
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local",
    })[name];
  const candidates = compilerCandidates(environment);
  assertEquals(candidates, [
    "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe",
    "C:\\Users\\a\\AppData\\Local\\Programs\\Inno Setup 6\\ISCC.exe",
  ]);
  // Without the variable, the runner's own folder is still tried.
  assertEquals(compilerCandidates(() => undefined), [
    "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe",
  ]);
  assertEquals(
    await findCompiler(candidates, (path) => Promise.resolve(path === candidates[1])),
    candidates[1],
  );
  await assertRejects(
    () => findCompiler(candidates, () => Promise.resolve(false)),
    NotFoundError,
    "winget install JRSoftware.InnoSetup",
  );
  assertEquals(compilerArguments("C:\\a b\\x.iss"), ["/Q", "C:\\a b\\x.iss"]);
});

Deno.test("parseWindowsInstallerOptions: a version, nothing, or an ArgumentError", () => {
  assertEquals(parseWindowsInstallerOptions([]), {});
  assertEquals(parseWindowsInstallerOptions(["--version", "0.35.3"]), { version: "0.35.3" });
  assertThrows(() => parseWindowsInstallerOptions(["--versoin", "1.2.3"]), ArgumentError);
  assertThrows(() => parseWindowsInstallerOptions(["--version"]), ArgumentError);
});

/**
 * A repository with the desktop version and a finished Windows build.
 */
async function fakeRepository(version = "0.35.3", withBuild = true): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "notorious installer " });
  await Deno.mkdir(join(root, "apps", "desktop"), { recursive: true });
  await Deno.mkdir(join(root, "dist", "notorious"), { recursive: true });
  await Deno.writeTextFile(join(root, "apps", "desktop", "deno.json"), JSON.stringify({ version }));
  for (const file of PACKAGE_FILES) {
    if (file.source === "repository") await Deno.writeTextFile(join(root, file.name), file.name);
    else if (withBuild) await Deno.writeTextFile(join(root, "dist", "notorious", file.name), "x");
  }
  return root;
}

Deno.test({
  name:
    "buildWindowsInstaller: runs the compiler on the script, writes the checksum and removes the script",
  ignore: Deno.build.os !== "windows",
  fn: async () => {
    // The stand-in compiler writes the setup the real one would.
    const root = await fakeRepository();
    try {
      const calls: Array<{ program: string; args: readonly string[]; script: string }> = [];
      const result = await buildWindowsInstaller(root, {
        version: "0.35.3",
        compiler: "C:\\Inno\\ISCC.exe",
        run: async (program, args) => {
          calls.push({ program, args, script: await Deno.readTextFile(String(args[1])) });
          await Deno.writeTextFile(
            join(root, "dist", "notorious-0.35.3-windows-x64-setup.exe"),
            "MZsetup",
          );
          return 0;
        },
      });
      assertEquals(calls.length, 1);
      assertEquals(calls[0]?.program, "C:\\Inno\\ISCC.exe");
      assert(calls[0]?.script.includes("AppVersion=0.35.3"));
      assertEquals(result.size, 7);
      assert(
        (await Deno.readTextFile(result.checksum)).endsWith(
          "  notorious-0.35.3-windows-x64-setup.exe\n",
        ),
      );
      const left: string[] = [];
      for await (const entry of Deno.readDir(join(root, "dist"))) left.push(entry.name);
      assertEquals(left.sort(), [
        "notorious",
        "notorious-0.35.3-windows-x64-setup.exe",
        "notorious-0.35.3-windows-x64-setup.exe.sha256",
      ]);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

// Inno Setup builds only on Windows, and the script refuses a path that is not a drive path, so a
// build from a temporary folder on another system is refused before any of these failures is reached.
Deno.test({
  name:
    "buildWindowsInstaller: a failing compiler, a wrong version and a missing build each leave nothing behind",
  ignore: Deno.build.os !== "windows",
  fn: async () => {
    // Each failure below leaves only the build folder in dist.
    const root = await fakeRepository();
    try {
      await assertRejects(
        () =>
          buildWindowsInstaller(root, {
            compiler: "ISCC.exe",
            run: async () => {
              await Deno.writeTextFile(
                join(root, "dist", "notorious-0.35.3-windows-x64-setup.exe"),
                "half",
              );
              return 2;
            },
          }),
        IOError,
        "exit code 2",
      );
      await assertRejects(
        () =>
          buildWindowsInstaller(root, {
            version: "0.35.4",
            compiler: "ISCC.exe",
            run: () => Promise.resolve(0),
          }),
        ArgumentError,
      );
      const left: string[] = [];
      for await (const entry of Deno.readDir(join(root, "dist"))) left.push(entry.name);
      assertEquals(left, ["notorious"]);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
    const empty = await fakeRepository("0.35.3", false);
    try {
      await assertRejects(
        () => buildWindowsInstaller(empty, { compiler: "ISCC.exe", run: () => Promise.resolve(0) }),
        InvalidOperationError,
        "incomplete",
      );
    } finally {
      await Deno.remove(empty, { recursive: true });
    }
  },
});
