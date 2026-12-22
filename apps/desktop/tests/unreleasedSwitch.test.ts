/**
 * @module
 * The developer switch that opens the unreleased plugins (ADR-0403) is honored only by a
 * development run that is not the app as built: a release build ignores it whatever its
 * environment says, as `registersRestart` is proven for the Restart Manager.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  developerStart,
  isBuiltProgram,
  opensUnreleased,
  UNRELEASED_VARIABLE,
} from "../unreleasedSwitch.ts";

/**
 * `deno task dev` on Windows: the page watch variable set, the program laufey's webview host.
 */
const DEVELOPMENT = {
  value: "on",
  development: true,
  executable: "C:\\Users\\Sam\\AppData\\Local\\deno\\laufey\\0.7.0\\webview\\laufey_webview.exe",
} as const;

Deno.test("unreleased switch: a development run with the variable on opens the unreleased plugins", () => {
  assertEquals(UNRELEASED_VARIABLE, "NOTORIOUS_UNRELEASED");
  assert(opensUnreleased(DEVELOPMENT));
  assert(
    opensUnreleased({ ...DEVELOPMENT, executable: "C:\\Users\\Sam\\.deno\\bin\\deno.exe" }),
  );
  assert(opensUnreleased({ ...DEVELOPMENT, executable: "/home/sam/.deno/bin/deno" }));
});

Deno.test("unreleased switch: a release build ignores it, even with the variable and the watch set", () => {
  const builds = [
    "C:\\Program Files\\Notorious\\notorious.exe",
    "C:/Users/Sam/Downloads/notorious/NOTORIOUS.EXE",
    "/opt/notorious/notorious",
    "/Applications/Notorious.app/Contents/MacOS/notorious",
  ];
  for (const executable of builds) {
    assert(isBuiltProgram(executable), executable);
    assertFalse(opensUnreleased({ ...DEVELOPMENT, executable }), executable);
    assertFalse(opensUnreleased({ ...DEVELOPMENT, executable, development: false }), executable);
  }
});

Deno.test("unreleased switch: anything but on, a run that is not a development run and an unread program hold them back", () => {
  for (const value of [undefined, "", "On", "ON", "on ", "1", "true", "yes", ...PROTOTYPE_WORDS]) {
    assertFalse(opensUnreleased({ ...DEVELOPMENT, value }), String(value));
  }
  assertFalse(opensUnreleased({ ...DEVELOPMENT, development: false }));
  assertFalse(opensUnreleased({ ...DEVELOPMENT, executable: null }));
});

Deno.test("unreleased switch: a program named like the app in another folder is still the app", () => {
  assert(isBuiltProgram("D:\\elsewhere\\Notorious.exe"));
  assertFalse(isBuiltProgram("C:\\tools\\notorious-dev.exe"));
  assertFalse(
    isBuiltProgram("C:\\notorious\\laufey_webview.exe"),
    "the folder's name is not the program",
  );
});

Deno.test("unreleased switch: the host hands the core only the flags that are set", () => {
  assertEquals(developerStart({}), {});
  assertEquals(developerStart({ development: false, unreleasedPlugins: false }), {});
  assertEquals(developerStart({ development: true, plugins: "tables", unreleasedPlugins: true }), {
    development: true,
    plugins: "tables",
    unreleasedPlugins: true,
  });
});
