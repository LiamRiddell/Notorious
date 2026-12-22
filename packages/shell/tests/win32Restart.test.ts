/**
 * @module
 * Registering with Windows' Restart Manager (#1276, ADR-0325) through a stand-in for kernel32:
 * the command line goes as UTF-16 with its closing zero and the no-patch, no-reboot flags; a line
 * Windows would cut or misread is refused before Windows sees it; and a refusal or a call that
 * throws answers false, never an exception. The real library is never called here, so no test
 * process is ever registered to be started again.
 */
import { assert, assertEquals } from "@std/assert";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  isRestartCommandLine,
  MAX_RESTART_COMMAND_LINE,
  registerRestart,
  RESTART_FLAGS,
  RESTART_NO_PATCH,
  RESTART_NO_REBOOT,
  type RestartApi,
  unregisterRestart,
} from "../module.ts";

/**
 * A stand-in Restart Manager that keeps what it was asked and answers `result`.
 */
function standIn(result = 0): RestartApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    register: (commandLine, flags) => {
      const end = commandLine.indexOf(0);
      calls.push(`register ${String.fromCharCode(...commandLine.subarray(0, end))} ${flags}`);
      assertEquals(end, commandLine.length - 1, "the line ends in one zero");
      return result;
    },
    unregister: () => {
      calls.push("unregister");
      return result;
    },
  };
}

Deno.test("restart: registers the line with the no-patch and no-reboot flags", () => {
  const api = standIn();
  assertEquals(RESTART_FLAGS, RESTART_NO_PATCH | RESTART_NO_REBOOT);
  assertEquals(registerRestart("--restarted", api), true);
  assertEquals(unregisterRestart(api), true);
  assertEquals(api.calls, ["register --restarted 12", "unregister"]);
});

Deno.test("restart: a refusal from Windows answers false", () => {
  // E_INVALIDARG and E_FAIL as Windows answers them, signed.
  for (const result of [-2147024809, -2147467259, 1]) {
    const api = standIn(result);
    assertEquals(registerRestart("--restarted", api), false);
    assertEquals(unregisterRestart(api), false);
  }
});

Deno.test("restart: no Restart Manager registers nothing", () => {
  assertEquals(registerRestart("--restarted", null), false);
  assertEquals(unregisterRestart(null), false);
});

Deno.test("restart: a call that throws answers false, never an exception, and is logged", () => {
  const api: RestartApi = {
    register: () => {
      throw new RangeError("the library went away");
    },
    unregister: () => {
      throw new RangeError("the library went away");
    },
  };
  const lines: string[] = [];
  // Lines an earlier test logged while no route took them are let go first.
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    assertEquals(registerRestart("--restarted", api), false);
    assertEquals(unregisterRestart(api), false);
  } finally {
    restore();
  }
  assertEquals(lines.length, 2);
  assert(lines.every((line) => line.includes('"shell"') && line.includes("RangeError")), lines[0]);
});

Deno.test("restart: a refusal from Windows, or a line refused before Windows sees it, logs nothing", () => {
  const lines: string[] = [];
  // Lines an earlier test logged while no route took them are let go first.
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    assertEquals(registerRestart("--restarted", standIn(1)), false);
    assertEquals(registerRestart('"__proto__"', standIn()), false);
    assertEquals(unregisterRestart(standIn(1)), false);
  } finally {
    restore();
  }
  assertEquals(lines, []);
});

Deno.test("restart: a line Windows would cut short or misread is refused before Windows sees it", () => {
  const longest = "a".repeat(MAX_RESTART_COMMAND_LINE - 1);
  assertEquals(isRestartCommandLine(longest), true);
  assertEquals(isRestartCommandLine(""), true);
  for (
    const hostile of [
      `${longest}a`,
      "a".repeat(100_000),
      "--restarted\u0000--other",
      "--restarted\r\n--other",
      "--restarted\u007f",
      '--restarted "C:\\Windows"',
    ]
  ) {
    const api = standIn();
    assertEquals(isRestartCommandLine(hostile), false, JSON.stringify(hostile.slice(0, 40)));
    assertEquals(registerRestart(hostile, api), false);
    assertEquals(api.calls, []);
  }
});

Deno.test("restart: look-alike and right-to-left text is passed as the units it is", () => {
  const api = standIn();
  // Not a flag Notorious reads, but nothing Windows misreads either: it goes as written.
  assertEquals(registerRestart("\u2014restarted \u202e", api), true);
  assertEquals(api.calls, [`register \u2014restarted \u202e ${RESTART_FLAGS}`]);
});

Deno.test("restart: registering many times keeps asking Windows, each answer its own", () => {
  let answers = 0;
  const api: RestartApi = {
    register: () => (answers++ % 3 === 0 ? -1 : 0),
    unregister: () => 0,
  };
  const results = Array.from({ length: 30 }, () => registerRestart("--restarted", api));
  assertEquals(results.filter((result) => result).length, 20);
  assertEquals(answers, 30);
});
