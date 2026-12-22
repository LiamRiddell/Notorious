/**
 * @module
 * Tests for answering Windows' save dialog in the everyday run (#1414): only a `.png` inside the
 * run's export folder is ever typed, the path and the other orders reach the script as
 * environment variables and never as code, the script's report is read through its schema, and
 * every outcome other than the one asked for, a canceled dialog, a Windows message over it, no
 * dialog at all, is named. The script itself runs against the built app in `deno task
 * smoke:windows`.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { decodeBase64 } from "@std/encoding/base64";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  answerSaveDialog,
  DIALOG_VARIABLES,
  dialogEnvironment,
  dialogPathProblem,
  encodedCommand,
  MAX_DIALOG_PATH,
  outcomeProblem,
  powershellPath,
  powershellStarts,
  readOutcome,
  SAVE_DIALOG_SCRIPT,
  systemFolder,
} from "../../smoke/saveDialog.ts";
import { scratchLayout } from "../../smoke/scratchFolders.ts";

const LAYOUT = scratchLayout("C:\\Users\\example\\AppData\\Local\\Temp\\notorious-everyday-1");
const SAVE = { kind: "save", path: `${LAYOUT.exports}\\Weekly plan.png` } as const;

Deno.test("save dialog: a .png inside the export folder may be typed", () => {
  assertEquals(dialogPathProblem(LAYOUT, SAVE.path), null);
  assertEquals(dialogPathProblem(LAYOUT, `${LAYOUT.exports}\\Ten thousand (2).png`), null);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(dialogPathProblem(LAYOUT, `${LAYOUT.exports}\\${word}.png`), null, word);
  }
});

Deno.test("save dialog: a path leaving the export folder is never typed", () => {
  const refused = [
    `${LAYOUT.exports}\\..\\Weekly plan.png`,
    `${LAYOUT.exports}\\.\\Weekly plan.png`,
    `${LAYOUT.defaultLocation}\\Runs\\Everyday\\board.png`,
    "C:\\Users\\example\\Documents\\Notorious\\board.png",
    `${LAYOUT.exports}Elsewhere\\board.png`,
    `${LAYOUT.exports}\\`,
    "\\\\server\\share\\board.png",
    "board.png",
    `${LAYOUT.exports.replaceAll("\\", "/")}/board.png`,
  ];
  for (const path of refused) assert(dialogPathProblem(LAYOUT, path) !== null, path);
});

Deno.test("save dialog: a name that is no PNG, or that Windows refuses, is never typed", () => {
  const refused = [
    `${LAYOUT.exports}\\board.PNG`,
    `${LAYOUT.exports}\\board.png.exe`,
    `${LAYOUT.exports}\\board.pn\u0261`,
    `${LAYOUT.exports}\\board.png:stream`,
    `${LAYOUT.exports}\\bo"ard.png`,
    `${LAYOUT.exports}\\bo\u0000ard.png`,
    `${LAYOUT.exports}\\board?.png`,
    `${LAYOUT.exports}\\${"a".repeat(MAX_DIALOG_PATH)}.png`,
    "",
  ];
  for (const path of refused) assert(dialogPathProblem(LAYOUT, path) !== null, path);
  for (const edge of TEXT_EDGES) {
    assert(dialogPathProblem(LAYOUT, `${LAYOUT.exports}\\${edge}`) !== null, edge.slice(0, 40));
  }
});

Deno.test("save dialog: a refused path stops before Windows PowerShell starts", async () => {
  await assertRejects(
    () => answerSaveDialog(LAYOUT, 1, "Export Weekly plan", { kind: "save", path: "C:\\x.png" }),
    ArgumentError,
    "inside",
  );
});

Deno.test("save dialog: the orders are environment variables, never part of the script", () => {
  const environment = dialogEnvironment(
    { Path: "C:\\Windows", SystemRoot: "C:\\Windows", [DIALOG_VARIABLES.path]: "C:\\old.png" },
    4242,
    "Export Weekly plan",
    SAVE,
  );
  assertEquals(environment[DIALOG_VARIABLES.process], "4242");
  assertEquals(environment[DIALOG_VARIABLES.title], "Export Weekly plan");
  assertEquals(environment[DIALOG_VARIABLES.answer], "save");
  assertEquals(environment[DIALOG_VARIABLES.path], SAVE.path, "the run's order wins");
  assertEquals(environment["SystemRoot"], "C:\\Windows", "what Windows PowerShell needs is kept");
  const cancel = dialogEnvironment({}, 1, "x", { kind: "cancel" });
  assertEquals(cancel[DIALOG_VARIABLES.path], "");
  for (const name of Object.values(DIALOG_VARIABLES)) {
    assertStringIncludes(SAVE_DIALOG_SCRIPT, `$env:${name}`);
  }
  assert(!SAVE_DIALOG_SCRIPT.includes(LAYOUT.root), "no path is in the script");
  assert(!SAVE_DIALOG_SCRIPT.includes("SendKeys"), "no keystroke reaches another window");
});

Deno.test("save dialog: a variable named like a prototype member stays a variable", () => {
  const inherited = Object.fromEntries(PROTOTYPE_WORDS.map((word) => [word, "x"]));
  const environment = dialogEnvironment(inherited, 1, "t", { kind: "cancel" });
  for (const word of PROTOTYPE_WORDS) assertEquals(Object.hasOwn(environment, word), true, word);
  assertEquals(Object.getPrototypeOf(environment), Object.prototype);
});

Deno.test("save dialog: the script goes to Windows PowerShell as UTF-16 in base64", () => {
  const text = `Write-Output 'caf\u00e9 ${String.fromCodePoint(0x1f600)}'`;
  const bytes = decodeBase64(encodedCommand(text));
  assertEquals(bytes.length, text.length * 2);
  const units = new Uint16Array(bytes.buffer, bytes.byteOffset, text.length);
  assertEquals(String.fromCharCode(...units), text);
  assertEquals(encodedCommand(""), "");
});

Deno.test("save dialog: Windows PowerShell comes from the system folder, never the path", () => {
  assertEquals(systemFolder("C:\\Windows"), "C:\\Windows\\System32");
  assertEquals(
    powershellPath("D:\\Windows"),
    "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  for (const root of [undefined, "", "Windows", "\\\\server\\share", "..\\Windows"]) {
    assertEquals(
      powershellPath(root),
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      String(root),
    );
  }
});

Deno.test("save dialog: the report is the last line the script printed, read by its schema", () => {
  const printed = 'Loading...\r\n{"outcome":"saved","detail":"C:\\\\x.png"}\r\n\r\n';
  assertEquals(readOutcome(printed), { outcome: "saved", detail: "C:\\x.png" });
  for (
    const bad of [
      "",
      "not json",
      '{"outcome":"opened","detail":""}',
      '{"outcome":"saved"}',
      '{"__proto__":{"outcome":"saved"},"detail":""}',
      `{"outcome":"saved","detail":"${"x".repeat(3_000)}"}`,
    ]
  ) {
    assertThrows(() => readOutcome(bad), IOError, "printed no report", bad.slice(0, 40));
  }
});

Deno.test("save dialog: every outcome other than the one asked for is named", () => {
  assertEquals(outcomeProblem({ outcome: "saved", detail: SAVE.path }, SAVE), null);
  assertEquals(outcomeProblem({ outcome: "canceled", detail: "" }, { kind: "cancel" }), null);
  const canceled = outcomeProblem({ outcome: "canceled", detail: "" }, SAVE);
  assertEquals(canceled, "the save dialog was not saved: canceled");
  const message = outcomeProblem(
    { outcome: "message", detail: "Location is not available" },
    SAVE,
  );
  assertStringIncludes(message ?? "", 'Windows raised "Location is not available"');
  const missing = outcomeProblem(
    { outcome: "missing", detail: "no save dialog titled Export x showed" },
    { kind: "cancel" },
  );
  assertStringIncludes(missing ?? "", "not canceled: missing, no save dialog titled Export x");
  assertStringIncludes(
    outcomeProblem({ outcome: "stuck", detail: "the save dialog stayed open" }, SAVE) ?? "",
    "stayed open",
  );
});

Deno.test("save dialog: PowerShell that answers in time starts; one that does not is the machine's", async () => {
  assertEquals(await powershellStarts(50, () => Promise.resolve(true)), true);
  assertEquals(await powershellStarts(50, () => Promise.resolve(false)), false);
  // A start that never ends is cut at its time and reported as not started.
  const never = (signal: AbortSignal) =>
    new Promise<boolean>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  assertEquals(await powershellStarts(20, never), false);
  // Any other failure is not the machine's and is passed on.
  await assertRejects(
    () => powershellStarts(50, () => Promise.reject(new TypeError("not found"))),
    TypeError,
  );
});
