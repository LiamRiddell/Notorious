/**
 * @module
 * Tests for the everyday run's scratch folders (#1379): every folder the app, WebView2 and
 * Windows write to lies inside the scratch folder, the environment replaces every inherited
 * folder variable whatever its case and drops development and webview variables, and a scratch
 * folder that is relative, a drive's root, too long, or inside or around the person's own data
 * is refused before anything starts.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BROWSER_ARGUMENTS_VARIABLE,
  DEVTOOLS_ARGUMENT,
  foldersToMake,
  isSameOrInside,
  MAX_SCRATCH_LENGTH,
  outsideScratch,
  ownFolders,
  scratchEnvironment,
  scratchLayout,
  scratchProblem,
  WEBVIEW_VARIABLE,
} from "../../smoke/scratchFolders.ts";

/**
 * The person's own environment the run is started from.
 */
const PERSON: Record<string, string> = {
  USERPROFILE: "C:\\Users\\example",
  APPDATA: "C:\\Users\\example\\AppData\\Roaming",
  LOCALAPPDATA: "C:\\Users\\example\\AppData\\Local",
  "TMP": "C:\\Users\\example\\AppData\\Local\\Temp",
};

/**
 * Reads `PERSON` as the run reads its environment.
 */
function person(name: string): string | undefined {
  return Object.hasOwn(PERSON, name) ? PERSON[name] : undefined;
}

const ROOT = "C:\\Users\\example\\AppData\\Local\\Temp\\notorious-everyday-1";

Deno.test("scratch folders: every folder of a run lies inside the scratch folder", () => {
  const layout = scratchLayout(ROOT);
  for (const folder of Object.values(layout)) assert(isSameOrInside(ROOT, folder), folder);
  assertEquals(layout.roaming, `${ROOT}\\home\\AppData\\Roaming`);
  assertEquals(layout.local, `${ROOT}\\home\\AppData\\Local`);
  assertEquals(layout.temporary, `${ROOT}\\home\\AppData\\Local\\Temp`);
  assertEquals(layout.defaultLocation, `${ROOT}\\home\\Documents\\Notorious`);
  assert(isSameOrInside(layout.defaultLocation, layout.vaultLocation));
});

Deno.test("scratch folders: the profile's AppData folders are made before the app starts", () => {
  // WebView2 opens no DevTools port on a profile without AppData\Local.
  const layout = scratchLayout(ROOT);
  const made = foldersToMake(layout);
  assert(made.includes(layout.local) && made.includes(layout.roaming));
  assert(made.indexOf(layout.home) < made.indexOf(layout.local), "parents come first");
});

Deno.test("scratch folders: the save dialog's Desktop and the run's export folder are made", () => {
  // Windows' save dialog stops on "Location is not available" with no Desktop in the profile.
  const layout = scratchLayout(ROOT);
  const made = foldersToMake(layout);
  assertEquals(layout.desktop, `${ROOT}\\home\\Desktop`);
  assertEquals(layout.exports, `${ROOT}\\home\\Documents\\Exports`);
  assert(made.includes(layout.desktop) && made.includes(layout.exports));
  assert(!isSameOrInside(layout.defaultLocation, layout.exports), "no picture lands in a vault");
});

Deno.test("scratch folders: the environment points every folder variable inside", () => {
  const layout = scratchLayout(ROOT);
  const environment = scratchEnvironment(
    { ...PERSON, Path: "C:\\Windows", SystemRoot: "C:\\Windows" },
    layout,
  );
  for (const name of ["USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TMP", "TEMP"]) {
    assert(isSameOrInside(ROOT, environment[name] ?? ""), name);
  }
  assertEquals(environment[WEBVIEW_VARIABLE], layout.webview);
  assertEquals(environment[BROWSER_ARGUMENTS_VARIABLE], DEVTOOLS_ARGUMENT);
  assertEquals(environment["SystemRoot"], "C:\\Windows", "what Windows needs is kept");
  assertEquals(environment["Path"], "C:\\Windows");
});

Deno.test("scratch folders: an inherited variable of another case is replaced, not kept", () => {
  const layout = scratchLayout(ROOT);
  const environment = scratchEnvironment(
    {
      Appdata: "C:\\Users\\example\\AppData\\Roaming",
      userprofile: "C:\\Users\\example",
      "Temp": "C:\\Temp",
    },
    layout,
  );
  const names = Object.keys(environment).map((name) => name.toUpperCase());
  assertEquals(names.filter((name) => name === "APPDATA").length, 1);
  assertEquals(names.filter((name) => name === "USERPROFILE").length, 1);
  assertEquals(names.filter((name) => name === "TEMP").length, 1);
  assertEquals(environment["APPDATA"], layout.roaming);
});

Deno.test("scratch folders: development and webview variables are left out", () => {
  const environment = scratchEnvironment(
    {
      NOTORIOUS_PAGE_WATCH: "C:\\Projects\\Notorious\\apps\\desktop\\ui\\generated",
      notorious_mcp_port: "1",
      WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: "C:\\evil",
      WebView2_Release_Channel_Preference: "1",
    },
    scratchLayout(ROOT),
  );
  const names = Object.keys(environment).map((name) => name.toUpperCase());
  assert(!names.some((name) => name.startsWith("NOTORIOUS_")));
  assertEquals(
    names.filter((name) => name.startsWith("WEBVIEW2_")).sort(),
    [BROWSER_ARGUMENTS_VARIABLE, WEBVIEW_VARIABLE].sort(),
  );
});

Deno.test("scratch folders: a variable named like a prototype member stays a variable", () => {
  for (const word of PROTOTYPE_WORDS) {
    const inherited = Object.fromEntries([[word, "kept"]]);
    const environment = scratchEnvironment(inherited, scratchLayout(ROOT));
    assert(Object.hasOwn(environment, word), word);
    assertEquals(Object.getPrototypeOf(environment), Object.prototype);
    assertEquals(Reflect.get({}, "polluted"), undefined);
  }
});

Deno.test("scratch folders: paths compare as Windows compares them", () => {
  assert(isSameOrInside("C:\\Scratch", "c:/scratch/home"));
  assert(isSameOrInside("C:\\Scratch\\", "C:\\SCRATCH"));
  assert(!isSameOrInside("C:\\Scratch", "C:\\Scratch2\\home"), "a longer name is another folder");
  assert(!isSameOrInside("C:\\Scratch", "C:\\Scratch\\..\\Users\\example"), "dots are resolved");
  assert(!isSameOrInside("C:\\Scratch\\home", "C:\\Scratch"));
});

Deno.test("scratch folders: the person's own folders come from where the run started", () => {
  assertEquals(ownFolders(person), [
    "C:\\Users\\example\\Documents\\Notorious",
    "C:\\Users\\example\\AppData\\Roaming\\Notorious",
  ]);
  assertEquals(ownFolders(() => undefined), []);
  assertEquals(ownFolders((name) => name === "APPDATA" ? "relative\\folder" : undefined), []);
});

Deno.test("scratch folders: a folder under the system's temporary folder is accepted", () => {
  assertEquals(scratchProblem(ROOT, person), null);
  assertEquals(scratchProblem("D:\\runs\\everyday", person), null);
});

Deno.test("scratch folders: a folder inside or around the person's data is refused", () => {
  const refused = [
    "C:\\Users\\example\\Documents\\Notorious\\scratch",
    "C:\\Users\\example\\AppData\\Roaming\\Notorious",
    "c:/users/example/appdata/roaming/notorious/run",
    "C:\\Users\\example\\Documents",
    "C:\\Users\\example",
    "C:\\Users",
    "C:\\Users\\example\\AppData\\Local\\Temp\\..\\..\\Roaming\\Notorious\\x",
  ];
  for (const root of refused) {
    const problem = scratchProblem(root, person);
    assert(problem !== null, root);
    assertStringIncludes(problem, "the scratch folder must");
  }
});

Deno.test("scratch folders: a relative, shared, root or overlong folder is refused", () => {
  assertStringIncludes(scratchProblem("", person) ?? "", "no scratch folder");
  assertStringIncludes(scratchProblem("scratch", person) ?? "", "absolute");
  assertStringIncludes(scratchProblem("\\\\server\\share\\run", person) ?? "", "absolute");
  assertStringIncludes(scratchProblem("C:\\", person) ?? "", "drive's root");
  assertStringIncludes(scratchProblem("D:/", person) ?? "", "drive's root");
  const long = `C:\\${"x".repeat(MAX_SCRATCH_LENGTH)}`;
  assertStringIncludes(scratchProblem(long, person) ?? "", "longer than");
  assertStringIncludes(scratchProblem("C:\\run\u0000x", person) ?? "", "character");
  assertStringIncludes(scratchProblem('C:\\run"x', person) ?? "", "character");
  assertStringIncludes(
    Reflect.apply(scratchProblem, null, [42, person]) ?? "",
    "no scratch folder",
  );
});

Deno.test("scratch folders: hostile text and escaping paths are refused or kept apart", () => {
  for (const root of [...TEXT_EDGES, ...PATH_ESCAPES]) {
    const problem = scratchProblem(root, person);
    // Anything accepted is an absolute folder that holds none of the person's own.
    if (problem === null) {
      for (const own of ownFolders(person)) assert(!isSameOrInside(root, own), root);
    }
  }
});

Deno.test("scratch folders: a vault reported outside the scratch folder stops the run", () => {
  const layout = scratchLayout(ROOT);
  assertEquals(outsideScratch(layout, "vault", `${layout.vaultLocation}\\Everyday`), null);
  const problem = outsideScratch(layout, "vault", "C:\\Users\\example\\Documents\\Notorious\\Mine");
  assertStringIncludes(problem ?? "", "outside the scratch folder");
  assert(outsideScratch(layout, "vault", `${ROOT}2\\Everyday`) !== null);
});

Deno.test("two runs on one account keep their agent keys apart (#3108)", () => {
  // The app keeps each agent's key, hashed, in its own data folder under APPDATA, so a second
  // run, or the person's own app, never reads the keys a run made.
  const first = scratchEnvironment(PERSON, scratchLayout("C:\\scratch\\one"));
  const second = scratchEnvironment(PERSON, scratchLayout("C:\\scratch\\two"));
  // Both folders lie in their own scratch folder, so equal values would mean the layout ignored it.
  assert(first["APPDATA"]?.startsWith("C:\\scratch\\one\\") === true);
  assert(second["APPDATA"]?.startsWith("C:\\scratch\\two\\") === true);
  assert(first["APPDATA"] !== second["APPDATA"]);
  assert(first["APPDATA"] !== PERSON["APPDATA"]);
  assert(first["LOCALAPPDATA"] !== second["LOCALAPPDATA"]);
  assert(!isSameOrInside(first["APPDATA"] ?? "", second["APPDATA"] ?? ""));
  assert(!isSameOrInside(second["APPDATA"] ?? "", first["APPDATA"] ?? ""));
});
