/**
 * @module
 * The packaged app as a Code Mode child (ADR-0490). The app has no Deno beside it, so the loader
 * starts the app's own executable again with one argument, and `window.ts` runs the child instead
 * of the app: it opens no window, claims no instance and starts no core, takes away every
 * permission it was started with, and serves the loader's pipe. The core is handed that one
 * executable, by its full path, as the only program it may run.
 */
import { assert, assertEquals } from "@std/assert";
import {
  CHECKER_MODE_ARGUMENT,
  checkerCommand,
  CHILD_MODE_ARGUMENT,
  childCommand,
  isDenoExecutable,
} from "@notorious/mcp-code-mode";
import { isCodeModeChecker, isCodeModeChild } from "../codeModeChild.ts";
import { corePermissions, hostExecutable } from "../corePermissions.ts";

const SETUP = JSON.stringify({
  type: "setup",
  ceilingBytes: 64 * 1024 * 1024,
  heapBytes: 48 * 1024 * 1024,
  stackBytes: 160 * 1024,
});

/**
 * Ends a child process the test started, one that already ended being no failure.
 */
function endChild(child: Deno.ChildProcess): void {
  try {
    child.kill("SIGKILL");
  } catch (error) {
    // A child that already ended cannot be killed again; anything else is a real failure.
    if (!(error instanceof TypeError) && !(error instanceof Deno.errors.PermissionDenied)) {
      throw error;
    }
  }
}

Deno.test("code mode child: only exactly the child argument makes the app a child", () => {
  assertEquals(isCodeModeChild([CHILD_MODE_ARGUMENT]), true);
  assertEquals(isCodeModeChild([]), false);
  assertEquals(isCodeModeChild(["--measure"]), false);
  assertEquals(isCodeModeChild([CHILD_MODE_ARGUMENT, "--measure"]), false);
  assertEquals(isCodeModeChild(["--measure", CHILD_MODE_ARGUMENT]), false);
  assertEquals(isCodeModeChild([`${CHILD_MODE_ARGUMENT}=1`]), false);
  assertEquals(isCodeModeChild([CHILD_MODE_ARGUMENT.toUpperCase()]), false);
});

Deno.test("code mode checker: only exactly the checker argument makes the app the checker, and the two never mix", () => {
  assertEquals(isCodeModeChecker([CHECKER_MODE_ARGUMENT]), true);
  assertEquals(isCodeModeChecker([]), false);
  assertEquals(isCodeModeChecker(["--measure"]), false);
  assertEquals(isCodeModeChecker([CHECKER_MODE_ARGUMENT, "--measure"]), false);
  assertEquals(isCodeModeChecker(["--measure", CHECKER_MODE_ARGUMENT]), false);
  assertEquals(isCodeModeChecker([`${CHECKER_MODE_ARGUMENT}=1`]), false);
  assertEquals(isCodeModeChecker([CHECKER_MODE_ARGUMENT.toUpperCase()]), false);
  assertEquals(isCodeModeChecker([CHILD_MODE_ARGUMENT]), false);
  assertEquals(isCodeModeChild([CHECKER_MODE_ARGUMENT]), false);
  // The packaged app is started again with the checker argument and a heap cap, and no other flag.
  const installed = "C:\\Program Files\\Notorious\\notorious.exe";
  assertEquals(checkerCommand(installed).args, [CHECKER_MODE_ARGUMENT]);
  assertEquals(checkerCommand(installed).executable, installed);
  assert((checkerCommand(installed).env["DENO_V8_FLAGS"] ?? "").includes("--max-old-space-size="));
});

Deno.test("code mode child: the core may run its host's own executable by path, and nothing else", () => {
  const executable = hostExecutable();
  assertEquals(executable, Deno.execPath());
  assertEquals(corePermissions().run, [Deno.execPath()]);
  assertEquals(corePermissions(null).run, false);
  const installed = "C:\\Program Files\\Notorious\\notorious.exe";
  assertEquals(corePermissions(installed).run, [installed]);
  // The executable is the app itself, so the loader starts it again, never a Deno it must find.
  assertEquals(isDenoExecutable(installed), false);
  assertEquals(childCommand(installed).args, [CHILD_MODE_ARGUMENT]);
  assertEquals(childCommand(installed).executable, installed);
});

Deno.test("code mode child: window.ts started as a child serves the pipe with no permission, and opens nothing", async () => {
  // The app's own permissions, as tools/desktopApp.ts grants them, less the libraries it loads.
  const command = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--quiet",
      "--no-prompt",
      "--no-check",
      "--allow-read",
      "--allow-write",
      "--allow-env",
      "--allow-run",
      "--allow-net",
      new URL("../window.ts", import.meta.url).href,
      CHILD_MODE_ARGUMENT,
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "null",
  });
  const child = command.spawn();
  try {
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(`${SETUP}\n`));
    const reader = child.stdout.getReader();
    let text = "";
    const deadline = performance.now() + 90_000;
    while (!text.includes("\n") && performance.now() < deadline) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += new TextDecoder().decode(chunk.value);
    }
    const line = text.split("\n")[0] ?? "";
    const ready: { type: string; permissions: Record<string, string> } = JSON.parse(line);
    assertEquals(ready.type, "ready");
    assert(Object.keys(ready.permissions).length === 8);
    // Started with permissions, it holds none by the time it says ready.
    assertEquals(Object.values(ready.permissions).filter((state) => state === "granted"), []);
    // Closing the pipe ends it: nothing is left running.
    await writer.close();
    const status = await child.status;
    assertEquals(status.code, 0);
  } finally {
    endChild(child);
  }
});

Deno.test("code mode checker: window.ts started as the checker says ready with no permission, checks a script and ends with its pipe", async () => {
  const command = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--quiet",
      "--no-prompt",
      "--no-check",
      "--allow-read",
      "--allow-write",
      "--allow-env",
      "--allow-run",
      "--allow-net",
      new URL("../window.ts", import.meta.url).href,
      CHECKER_MODE_ARGUMENT,
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "null",
  });
  const child = command.spawn();
  try {
    // Lines are read one at a time: the ready line first, then the answer to one check.
    const writer = child.stdin.getWriter();
    const reader = child.stdout.getReader();
    let text = "";
    const lineFrom = async (): Promise<string> => {
      const deadline = performance.now() + 90_000;
      while (!text.includes("\n") && performance.now() < deadline) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text += new TextDecoder().decode(chunk.value);
      }
      const end = text.indexOf("\n");
      const line = end < 0 ? text : text.slice(0, end);
      text = end < 0 ? "" : text.slice(end + 1);
      return line;
    };
    const ready: { type: string; permissions: Record<string, string> } = JSON.parse(
      await lineFrom(),
    );
    assertEquals(ready.type, "ready");
    assert(Object.keys(ready.permissions).length === 8);
    assertEquals(Object.values(ready.permissions).filter((state) => state === "granted"), []);
    const request = {
      id: 1,
      source: "const n: number = 'x';",
      declarations: "",
      limitMs: 30_000,
    };
    await writer.write(new TextEncoder().encode(`${JSON.stringify(request)}\n`));
    const answer: { id: number; errors: { line: number }[]; workMs: number } = JSON.parse(
      await lineFrom(),
    );
    assertEquals(answer.id, 1);
    assertEquals(answer.errors[0]?.line, 1);
    // The check was watched: the watch's thread starts in the app's process as well (ADR-0723).
    assert(answer.workMs >= 0 && answer.workMs < request.limitMs, `${answer.workMs} ms of work`);
    await writer.close();
    assertEquals((await child.status).code, 0);
  } finally {
    endChild(child);
  }
});
