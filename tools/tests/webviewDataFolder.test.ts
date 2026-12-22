/**
 * @module
 * Tests for the webview's data folder under `deno task dev` (#1200, ADR-0329): the folder is
 * `webview` in the app data folder, a person's own absolute folder is kept, and a folder that
 * cannot be named, made or written is an honest refusal, never a throw and never a fallback.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  DENO_WEBVIEW_FOLDER_FILES,
  MAX_WEBVIEW_FOLDER_LENGTH,
  ownFolderProblem,
  prepareWebviewFolder,
  WEBVIEW_DATA_VARIABLE,
  WEBVIEW_FOLDER_NAME,
  type WebviewFolderFiles,
  webviewFolderIn,
} from "../webviewDataFolder.ts";

/**
 * An environment holding only `values`.
 */
function environment(values: Record<string, string>): (name: string) => string | undefined {
  return (name) => Object.hasOwn(values, name) ? values[name] : undefined;
}

/**
 * Files that record every call and fail where told.
 */
function recordingFiles(fail: { make?: Error; check?: Error } = {}): {
  files: WebviewFolderFiles;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    files: {
      makeFolder: (path) => {
        calls.push(`make ${path}`);
        return fail.make === undefined ? Promise.resolve() : Promise.reject(fail.make);
      },
      makeCheckFile: (folder) => {
        calls.push(`check ${folder}`);
        return fail.check === undefined
          ? Promise.resolve(`${folder}\\.write-check-1`)
          : Promise.reject(fail.check);
      },
      remove: (path) => {
        calls.push(`remove ${path}`);
        return Promise.resolve();
      },
    },
  };
}

Deno.test("webviewFolderIn: the webview folder sits inside the app data folder", () => {
  assertEquals(
    webviewFolderIn("C:\\Users\\a\\AppData\\Roaming\\Notorious"),
    "C:\\Users\\a\\AppData\\Roaming\\Notorious\\webview",
  );
  assertEquals(webviewFolderIn("C:\\Data\\Notorious\\\\"), "C:\\Data\\Notorious\\webview");
  assertEquals(webviewFolderIn("C:/Data/Notorious/"), "C:/Data/Notorious\\webview");
  assertEquals(WEBVIEW_FOLDER_NAME, "webview");
});

Deno.test("prepareWebviewFolder: on Windows the folder is webview in the app data folder, made and checked", async () => {
  const { files, calls } = recordingFiles();
  const folder = await prepareWebviewFolder(
    environment({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }),
    {
      platform: "windows",
      files,
    },
  );
  const expected = "C:\\Users\\a\\AppData\\Roaming\\Notorious\\webview";
  assertEquals(folder, { kind: "ready", folder: expected });
  assertEquals(calls, [
    `make ${expected}`,
    `check ${expected}`,
    `remove ${expected}\\.write-check-1`,
  ]);
});

Deno.test("prepareWebviewFolder: off Windows there is no WebView2 and nothing is made", async () => {
  for (const platform of ["darwin", "linux"] as const) {
    const { files, calls } = recordingFiles();
    const folder = await prepareWebviewFolder(environment({ HOME: "/home/a" }), {
      platform,
      files,
    });
    assertEquals(folder, { kind: "not-needed" });
    assertEquals(calls, []);
  }
});

Deno.test("prepareWebviewFolder: a person's own absolute folder is kept", async () => {
  for (const own of ["D:\\profiles\\notorious", "d:/profiles", "\\\\server\\share\\webview"]) {
    const { files } = recordingFiles();
    const folder = await prepareWebviewFolder(
      environment({ APPDATA: "C:\\AppData", [WEBVIEW_DATA_VARIABLE]: own }),
      { platform: "windows", files },
    );
    assertEquals(folder, { kind: "ready", folder: own });
  }
});

Deno.test("prepareWebviewFolder: an empty variable counts as unset", async () => {
  const { files } = recordingFiles();
  const folder = await prepareWebviewFolder(
    environment({ APPDATA: "C:\\AppData", [WEBVIEW_DATA_VARIABLE]: "" }),
    { platform: "windows", files },
  );
  assertEquals(folder, { kind: "ready", folder: "C:\\AppData\\Notorious\\webview" });
});

Deno.test("prepareWebviewFolder: a missing or relative APPDATA is refused before anything is made", async () => {
  for (const values of [{}, { APPDATA: "" }, { APPDATA: "AppData\\Roaming" }, { APPDATA: ".." }]) {
    const { files, calls } = recordingFiles();
    const folder = await prepareWebviewFolder(environment(values), { platform: "windows", files });
    assertEquals(folder.kind, "refused");
    if (folder.kind === "refused") assertStringIncludes(folder.reason, "APPDATA");
    assertEquals(calls, []);
  }
});

Deno.test("prepareWebviewFolder: a folder that cannot be made is refused and names the folder", async () => {
  const { files, calls } = recordingFiles({
    make: new Deno.errors.PermissionDenied("Access is denied. (os error 5)"),
  });
  const folder = await prepareWebviewFolder(environment({ APPDATA: "C:\\Locked" }), {
    platform: "windows",
    files,
  });
  assertEquals(folder.kind, "refused");
  if (folder.kind === "refused") {
    assertStringIncludes(folder.reason, "C:\\Locked\\Notorious\\webview");
    assertStringIncludes(folder.reason, "Access is denied");
  }
  assertEquals(calls, ["make C:\\Locked\\Notorious\\webview"]);
});

Deno.test("prepareWebviewFolder: a folder that cannot be written to (a full disk, a read-only folder) is refused", async () => {
  const { files, calls } = recordingFiles({
    check: new Deno.errors.PermissionDenied(
      "There is not enough space on the disk. (os error 112)",
    ),
  });
  const folder = await prepareWebviewFolder(environment({ APPDATA: "C:\\Full" }), {
    platform: "windows",
    files,
  });
  assertEquals(folder.kind, "refused");
  if (folder.kind === "refused") assertStringIncludes(folder.reason, "not enough space");
  assertEquals(calls.some((call) => call.startsWith("remove")), false);
});

/**
 * Whether this process can make the Windows paths the module builds. Elsewhere a backslash is
 * part of a name, so `<root>\Notorious\webview` would be one new folder beside `root`.
 */
const ON_WINDOWS = Deno.build.os === "windows";

Deno.test({
  name: "prepareWebviewFolder: on the real file system the folder is made and left empty",
  // The folder is a Windows path, which only Windows reads as nested folders.
  ignore: !ON_WINDOWS,
  fn: async () => {
    const root = await Deno.makeTempDir({ prefix: "webview-folder-" });
    try {
      const folder = await prepareWebviewFolder(environment({ APPDATA: root }), {
        platform: "windows",
        files: DENO_WEBVIEW_FOLDER_FILES,
      });
      assertEquals(folder, { kind: "ready", folder: `${root}\\Notorious\\webview` });
      const entries = await Array.fromAsync(Deno.readDir(join(root, "Notorious", "webview")));
      assertEquals(entries, []);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name:
    "prepareWebviewFolder: an app data folder under a file is an honest refusal on the real file system",
  // Elsewhere `<file>\Notorious\webview` is a new name beside the file, which can be made.
  ignore: !ON_WINDOWS,
  fn: async () => {
    const root = await Deno.makeTempDir({ prefix: "webview-folder-" });
    try {
      const blocker = join(root, "a-file");
      await Deno.writeTextFile(blocker, "not a folder");
      const folder = await prepareWebviewFolder(environment({ APPDATA: blocker }), {
        platform: "windows",
        files: DENO_WEBVIEW_FOLDER_FILES,
      });
      assertEquals(folder.kind, "refused");
      if (folder.kind === "refused") assertStringIncludes(folder.reason, "cannot write");
      assertEquals(await Deno.readTextFile(blocker), "not a folder");
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test("ownFolderProblem: relative, oversized, control and script-shaped values are refused", () => {
  for (const value of [...TEXT_EDGES, ...PROTOTYPE_WORDS].filter((value) => value !== "")) {
    assert(
      ownFolderProblem(value) !== null,
      `${JSON.stringify(value.slice(0, 40))} should be refused`,
    );
  }
  for (const value of PATH_ESCAPES) {
    const absolute = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/])/.test(value) && !value.includes("\u0000");
    assertEquals(ownFolderProblem(value) === null, absolute, JSON.stringify(value));
  }
  assertEquals(ownFolderProblem(`C:\\${"a".repeat(MAX_WEBVIEW_FOLDER_LENGTH)}`) !== null, true);
  assertEquals(ownFolderProblem(`C:\\${"a".repeat(MAX_WEBVIEW_FOLDER_LENGTH - 3)}`), null);
  assertEquals(
    ownFolderProblem("\\\\"),
    "WEBVIEW2_USER_DATA_FOLDER must name an absolute folder; WebView2 puts a relative one beside the program",
  );
  assertEquals(ownFolderProblem("C:\\a\u0007b") !== null, true);
});

Deno.test("prepareWebviewFolder: a relative folder of a person's own is refused, not resolved beside the program", async () => {
  for (
    const own of [
      "webview",
      ".\\webview",
      "..\\webview",
      "\\webview",
      "C:webview",
      "%APPDATA%\\Notorious",
    ]
  ) {
    const { files, calls } = recordingFiles();
    const folder = await prepareWebviewFolder(
      environment({ APPDATA: "C:\\AppData", [WEBVIEW_DATA_VARIABLE]: own }),
      { platform: "windows", files },
    );
    assertEquals(folder.kind, "refused", own);
    assertEquals(calls, []);
  }
});
