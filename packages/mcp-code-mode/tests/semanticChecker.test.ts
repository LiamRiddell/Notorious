/**
 * The semantic type check in a child process (ADR-0626): a clean script passes, a mistake is refused
 * with its line, the reviewer's plain-value proof of concept (poc 11) is refused calmly at its
 * deadline without the process growing, and each way the child can fail (silent, a wrong or junk
 * answer, an exit, a heap past its cap) ends in a refusal or an honest "unavailable", never a hang
 * and never a child left running.
 */
import { assert, assertEquals, assertStringIncludes, fail } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { createRegistry } from "@notorious/commands";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  agentCommands,
  ApiCatalog,
  checkerCommand,
  childCommand,
  IsolateLoader,
} from "../module.ts";
import {
  ChildSemanticChecker,
  isFenced,
  type SemanticAnswer,
  type SemanticChecker,
} from "../src/checker/semanticChecker.ts";
import { CHECKER_MODE_ARGUMENT } from "../src/childCommand.ts";
import { FakeBoard } from "./fakeBindings.ts";

const declarations = new ApiCatalog(agentCommands(createRegistry().list())).declarations();
/**
 * A deadline for the tests that are not about the deadline.
 */
const LONG_DEADLINE_MS = 30_000;
const STAND_IN = new URL("./standIns/checkerStandIn.ts", import.meta.url);

/**
 * A checker whose child is the stand-in in `mode`, with a short deadline.
 */
function misbehaving(mode: string, deadlineMs = 1_500): ChildSemanticChecker {
  return new ChildSemanticChecker(childCommand(Deno.execPath(), STAND_IN, 64, [mode]), deadlineMs);
}

/**
 * The first error's message of an answer, or a failure that it had none.
 */
function firstMessage(answer: SemanticAnswer): string {
  assertEquals(answer.kind, "errors");
  return answer.kind === "errors" ? answer.errors[0]?.message ?? "" : "";
}

/**
 * Whether a process is running now, asked of the operating system: `tasklist` on Windows, where
 * signaling a live process is no test, and `ps` elsewhere.
 */
async function running(pid: number): Promise<boolean> {
  const windows = Deno.build.os === "windows";
  const command = windows
    ? new Deno.Command("tasklist", { args: ["/FI", `PID eq ${pid}`, "/NH", "/FO", "CSV"] })
    : new Deno.Command("ps", { args: ["-p", String(pid)] });
  const output = await command.output();
  const text = new TextDecoder().decode(output.stdout);
  return windows ? text.includes(`"${pid}"`) : output.code === 0;
}

/**
 * Waits up to five seconds for a process to be gone, and answers whether it is.
 */
async function gone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (!await running(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

Deno.test("semantic check: the process check sees a live process and a gone one", async () => {
  assert(await running(Deno.pid));
  const child = new Deno.Command(Deno.execPath(), {
    args: ["eval", "1"],
    stdout: "null",
    stderr: "null",
  })
    .spawn();
  const pid = child.pid;
  await child.status;
  assert(await gone(pid));
});

Deno.test("semantic check: a clean script is clean and a mistake is refused with its line", async () => {
  // Not a test of the deadline: a long one, so a loaded machine cannot turn a slow check into a refusal.
  const checker = new ChildSemanticChecker(checkerCommand(), LONG_DEADLINE_MS);
  try {
    const clean = await checker.check("const b = notorious.board('x');\nreturn 1;", declarations);
    assertEquals(clean.kind, "clean");
    const wrong = await checker.check(
      'const b = notorious.board("01JD3Z8Q4M5N6P7R8S9T0V1W2X");\nawait b.block.mvoe({ id: "a" });',
      declarations,
    );
    assertEquals(wrong.kind, "errors");
    assert(wrong.kind === "errors" && wrong.errors[0]?.line === 2, JSON.stringify(wrong));
  } finally {
    checker.close();
  }
});

/**
 * What `standIns/semanticMemoryProbe.ts` reported about poc 11.
 */
interface SemanticProbe {
  readonly warm: string;
  readonly kind: string;
  readonly message: string;
  readonly elapsedMs: number;
  readonly pid: number | null;
  readonly growthBytes: number;
  readonly next: string;
}

const SEMANTIC_PROBE = new URL("./standIns/semanticMemoryProbe.ts", import.meta.url);

/**
 * Checks poc 11 in a process of its own and hands what it reported to `inspect` while the checker
 * there still stands. The test's own process is no place to read memory: `deno test --parallel`
 * runs every test file as a thread of one process, so its resident memory moves with whichever
 * other file is running, and a file that reads it fails when a neighbor allocates, whatever the
 * checker did.
 */
async function withProbeOfPoc11(inspect: (probe: SemanticProbe) => Promise<void>): Promise<void> {
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--no-check",
      "--node-modules-dir=manual",
      "--allow-read",
      "--allow-env",
      "--allow-run",
      fromFileUrl(SEMANTIC_PROBE),
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  const errors = new Response(child.stderr).text();
  try {
    // The report is the probe's first line; it goes on reading nothing after it.
    const reader = child.stdout.getReader();
    let text = "";
    while (!text.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) fail(`the probe ended without a report: ${await errors}`);
      text += new TextDecoder().decode(value);
    }
    await inspect(JSON.parse(text.split("\n")[0] ?? ""));
  } finally {
    await writer.close().catch(() => {});
    await child.status;
  }
}

Deno.test("semantic check: poc 11 is refused calmly at its deadline, the child is gone and the process did not grow", async () => {
  await withProbeOfPoc11(async (probe) => {
    assertEquals(probe.warm, "clean");
    assertEquals(probe.kind, "errors");
    // Refused calmly by whichever limit the script reached first: the 2 s deadline, or the heap cap
    // ending the child (which can come first on a loaded machine). The deadline alone is proved by
    // the spin test below, which allocates nothing.
    assert(
      probe.message.includes("longer than 2000 ms") ||
        probe.message.includes("the checker ended (exit code"),
      probe.message,
    );
    assertFasterThan(probe.elapsedMs, 6_000, "refused after more than 6 s");
    assert(probe.pid !== null);
    assert(await gone(probe.pid), "the checker child that held the script is still running");
    assert(probe.growthBytes < 256 * 1024 * 1024, `grew by ${probe.growthBytes} bytes`);
    // The next script gets a fresh child and is checked as before.
    assertEquals(probe.next, "clean");
  });
});

Deno.test("semantic check: a child spinning without allocating is stopped only by the 2 s deadline, and is gone", async () => {
  const checker = misbehaving("spin", 2_000);
  try {
    // The first check answers, so the child is started and warm; the second spins.
    assertEquals((await checker.check("return 1;", "")).kind, "clean");
    const pid = checker.pid;
    assert(pid !== null, "the checker child was never started for the check");
    const started = performance.now();
    const answer = await checker.check("return 2;", "");
    // Only the deadline can end it: it allocates nothing. About 2 s, and under 6 s.
    assertStringIncludes(firstMessage(answer), "longer than 2000 ms");
    const elapsed = performance.now() - started;
    assert(elapsed >= 1_900 && elapsed < 6_000, `refused after ${Math.round(elapsed)} ms`);
    assert(await gone(pid), "the spinning child is still running after the deadline");
  } finally {
    checker.close();
  }
});

Deno.test("semantic check: a child that goes silent is killed at the deadline and the script refused", async () => {
  const checker = misbehaving("silent", 500);
  try {
    const answer = await checker.check("return 1;", "");
    assertStringIncludes(firstMessage(answer), "longer than 500 ms");
    assertEquals(checker.pid, null);
  } finally {
    checker.close();
  }
});

Deno.test("semantic check: a wrong id or a junk line is never believed", async () => {
  for (const mode of ["wrongId", "junk"]) {
    const checker = misbehaving(mode);
    try {
      assertEquals((await checker.check("return 1;", "")).kind, "unavailable", mode);
    } finally {
      checker.close();
    }
  }
});

Deno.test("semantic check: a child that exits or runs out of memory refuses the script it held", async () => {
  for (const mode of ["exit", "grow"]) {
    const checker = misbehaving(mode, 10_000);
    try {
      const answer = await checker.check("return 1;", "");
      assertStringIncludes(firstMessage(answer), "the checker ended", mode);
      assertStringIncludes(firstMessage(answer), "while it checked it");
    } finally {
      checker.close();
    }
  }
});

Deno.test("semantic check: a child that says ready holding a permission is ended and never given a script", async () => {
  const checker = misbehaving("granted");
  try {
    assertEquals((await checker.check("return 1;", "")).kind, "unavailable");
    assertEquals(checker.pid, null);
  } finally {
    checker.close();
  }
});

Deno.test("semantic check: a child that ends before it is ready is answered unavailable, and none is started again at once", async () => {
  const checker = misbehaving("earlyExit");
  try {
    assertEquals((await checker.check("return 1;", "")).kind, "unavailable");
    const started = performance.now();
    // In the backoff no child is started: the answer is immediate and there is no process.
    assertEquals((await checker.check("return 2;", "")).kind, "unavailable");
    // The backoff is 2 s, so an answer inside half a second is one that started no child.
    assertFasterThan(performance.now() - started, 500, "the time limit");
    assertEquals(checker.pid, null);
  } finally {
    checker.close();
  }
});

Deno.test("semantic check: only a ready line that reports every permission denied is a fence", () => {
  const names = ["read", "write", "net", "env", "run", "ffi", "sys", "import"];
  const line = (states: Record<string, string>) =>
    JSON.stringify({ type: "ready", permissions: states });
  const denied = Object.fromEntries(names.map((name) => [name, "denied"]));
  assertEquals(isFenced(line(denied)), true);
  assertEquals(isFenced(line({ ...denied, net: "granted" })), false);
  assertEquals(isFenced(line({ ...denied, net: "prompt" })), true);
  assertEquals(isFenced(line({})), false);
  assertEquals(isFenced(JSON.stringify({ type: "ready" })), false);
  for (const bad of ["", "null", "[]", "{", '{"type":"other","permissions":{}}']) {
    assertEquals(isFenced(bad), false, bad);
  }
});

Deno.test("semantic check: a program that cannot start is answered unavailable", async () => {
  const checker = new ChildSemanticChecker({
    executable: "no-such-program-here",
    args: [],
    env: {},
  });
  try {
    assertEquals((await checker.check("return 1;", "")).kind, "unavailable");
  } finally {
    checker.close();
  }
});

Deno.test("semantic check: input past what the child reads is refused, hostile text is answered", async () => {
  const checker = new ChildSemanticChecker(checkerCommand(), LONG_DEADLINE_MS);
  try {
    const huge = await checker.check("x".repeat(70_000), "x".repeat(8_000_000));
    assertStringIncludes(firstMessage(huge), "larger than the checker reads");
    for (const word of PROTOTYPE_WORDS) {
      const answer = await checker.check(
        `const ${word.replaceAll(/\W/g, "_")} = 1; return ${word.replaceAll(/\W/g, "_")};`,
        declarations,
      );
      assert(answer.kind === "clean" || answer.kind === "errors", word);
    }
    // A script made of look-alike characters and script-shaped text is a script like any other.
    const look = await checker.check("const а = '</script><script>1'; return а;", declarations);
    assert(look.kind === "clean" || look.kind === "errors");
  } finally {
    checker.close();
  }
});

Deno.test("semantic check: close answers a waiting check and ends the child", async () => {
  const checker = misbehaving("silent", 10_000);
  const waiting = checker.check("return 1;", "");
  // The child is started for the check; a loaded machine may take longer than a second to start it.
  for (let waited = 0; checker.pid === null && waited < 20_000; waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const pid = checker.pid;
  assert(pid !== null, "the checker child was never started for the check");
  checker.close();
  assertEquals((await waiting).kind, "unavailable");
  assertEquals((await checker.check("return 2;", "")).kind, "unavailable");
  assert(await gone(pid), "the checker child is still running after close");
});

Deno.test("semantic check: the command holds a heap cap and no permission flag", () => {
  const command = checkerCommand("C:/tools/deno.exe");
  assertEquals(command.args.some((argument) => argument.startsWith("--allow")), false);
  assertStringIncludes(command.env["DENO_V8_FLAGS"] ?? "", "--max-old-space-size=512");
  assertStringIncludes(command.args.join(" "), "semanticEntry.ts");
  assertEquals(checkerCommand("C:/apps/notorious.exe").args, [CHECKER_MODE_ARGUMENT]);
});

/**
 * A checker that answers as told and counts what it was asked.
 */
class Scripted implements SemanticChecker {
  asked = 0;
  closed = false;
  constructor(private readonly answer: SemanticAnswer) {}
  check(): Promise<SemanticAnswer> {
    this.asked += 1;
    return Promise.resolve(this.answer);
  }
  close(): void {
    this.closed = true;
  }
}

/**
 * Runs `source` in a loader that has `checker`, with the options given.
 */
async function ran(checker: SemanticChecker, options: { declarations?: string; session?: string }) {
  const loader = new IsolateLoader({ spare: false, semanticChecker: checker });
  try {
    return await loader.run("return 7;", new FakeBoard().bindings(), options);
  } finally {
    await loader.close();
  }
}

Deno.test("semantic check: a run with declarations that does not check is refused codemode.types and does not run", async () => {
  const checker = new Scripted({ kind: "errors", errors: [{ line: 1, message: "bad", code: 1 }] });
  const result = await ran(checker, { declarations });
  assertEquals(result.error?.code, "codemode.types");
  assertEquals(result.error?.line, 1);
  assert(checker.closed);
});

Deno.test("semantic check: no declarations, a script session or an unavailable checker means the script runs", async () => {
  const none = new Scripted({ kind: "errors", errors: [{ line: 1, message: "bad", code: 1 }] });
  assertEquals((await ran(none, {})).error, undefined);
  assertEquals(none.asked, 0);
  const session = new Scripted({ kind: "errors", errors: [{ line: 1, message: "bad", code: 1 }] });
  assertEquals((await ran(session, { declarations, session: "s" })).error, undefined);
  assertEquals(session.asked, 0);
  const down = new Scripted({ kind: "unavailable" });
  assertEquals((await ran(down, { declarations })).error, undefined);
  assertEquals(down.asked, 1);
});
