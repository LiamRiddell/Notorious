/**
 * @module
 * Tests for `deno task smoke:windows` (#1379): the command line takes `--skip-build`,
 * `--scratch <folder>`, `--switch-only` and `--enforce` (#1443) and refuses anything else by
 * name, the task grants only what the run
 * needs, and the scripts the run is made of each keep the parts they are tested by.
 */
import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { fieldsOf, read, text } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import { EXECUTABLE, parseOptions } from "../smokeWindows.ts";
import { activePortFile } from "../smoke/appProcess.ts";
import { scratchLayout } from "../smoke/scratchFolders.ts";

const DEFAULTS = {
  skipBuild: false,
  scratch: null,
  switchOnly: false,
  enforce: false,
  chatStream: false,
  strip: false,
  paint: null,
};

Deno.test("smoke windows: the command line builds by default in a new scratch folder", () => {
  assertEquals(parseOptions([]), DEFAULTS);
  assertEquals(parseOptions(["--skip-build"]), { ...DEFAULTS, skipBuild: true });
  assertEquals(parseOptions(["--scratch", "C:\\run", "--skip-build"]), {
    ...DEFAULTS,
    skipBuild: true,
    scratch: "C:\\run",
  });
});

Deno.test("smoke windows: the switch run alone and its budget are asked for by flags", () => {
  assertEquals(parseOptions(["--switch-only"]), { ...DEFAULTS, switchOnly: true });
  assertEquals(parseOptions(["--enforce"]), { ...DEFAULTS, enforce: true });
  assertEquals(parseOptions(["--enforce", "--switch-only", "--skip-build", "--enforce"]), {
    ...DEFAULTS,
    skipBuild: true,
    switchOnly: true,
    enforce: true,
  });
});

Deno.test("smoke windows: the chat stream run alone is asked for by its flag (#3178)", () => {
  assertEquals(parseOptions(["--chat-stream"]), { ...DEFAULTS, chatStream: true });
  assertEquals(parseOptions(["--chat-stream", "--enforce", "--skip-build"]), {
    ...DEFAULTS,
    chatStream: true,
    enforce: true,
    skipBuild: true,
  });
});

Deno.test("smoke windows: the frame strip run alone is asked for by its flag (#3313)", () => {
  assertEquals(parseOptions(["--board-strip"]), { ...DEFAULTS, strip: true });
  assertEquals(parseOptions(["--board-strip", "--enforce", "--skip-build"]), {
    ...DEFAULTS,
    strip: true,
    enforce: true,
    skipBuild: true,
  });
});

Deno.test("smoke windows: an argument it does not know is refused by name", () => {
  const near = [
    "--chat",
    "--chat-streams",
    "--switch",
    "--enforced",
    "--Enforce",
    "switch-only",
    "--switch-only=1",
  ];
  for (const argument of ["--scratch", "--skip", "-s", "", ...near, ...PROTOTYPE_WORDS]) {
    const error = assertThrows(() => parseOptions([argument]), ArgumentError);
    assertStringIncludes(error.message, JSON.stringify(argument));
  }
});

Deno.test("smoke windows: the task grants the network to this computer alone", async () => {
  const configuration = read(
    fieldsOf({ tasks: fieldsOf({ "smoke:windows": text({ max: 1_000 }) }) }),
    JSON.parse(await Deno.readTextFile(new URL("../../deno.json", import.meta.url))),
  );
  const task = configuration.tasks["smoke:windows"];
  assertStringIncludes(task, "--allow-net=127.0.0.1 ");
  assertStringIncludes(task, "tools/smokeWindows.ts");
});

Deno.test("smoke windows: the run starts the build and reads the profile's port file", () => {
  assertEquals(EXECUTABLE.replaceAll("\\", "/"), "dist/notorious/notorious.exe");
  const file = activePortFile(scratchLayout("C:\\run")).replaceAll("\\", "/");
  assertEquals(file, "C:/run/webview/EBWebView/DevToolsActivePort");
});
