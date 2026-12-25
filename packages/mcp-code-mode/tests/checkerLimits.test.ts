/**
 * The checker's bounds (security review H3): a script that computes with types is refused from its
 * syntax tree before the semantic check, a check that runs long refuses only its own script and
 * its checker is stopped, the scripts waiting go to a fresh checker, keys are served in
 * turn, and the check counts in the run's wall time. Proofs of concept 6, 9 and 11 are kept here
 * as regression tests; 11 is why the semantic check left the worker (ADR-0452) and runs in a child
 * process now (ADR-0626, semanticChecker.test.ts).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { createRegistry } from "@notorious/commands";
import { scaledLimit } from "#test-kit";
import {
  agentCommands,
  ApiCatalog,
  CHECKER_DEADLINE_MS,
  CheckerStripper,
  IsolateLoader,
  type StripAnswer,
  type TypeStripper,
} from "../module.ts";
import { MAX_TYPE_NODES, typeLevelRefusal } from "../src/checker/typeLevel.ts";
import { forgetRunaways } from "@notorious/protocol/workerLife";
import { codeModeRunaways } from "../src/runawayLedger.ts";
import { FakeBoard } from "./fakeBindings.ts";
import { spreadBomb } from "./spreadBomb.ts";

const declarations = new ApiCatalog(agentCommands(createRegistry().list())).declarations();
const HEAVY_CHECKER = new URL("./standIns/heavyChecker.ts", import.meta.url);

/**
 * Proof of concept 6: distributive conditional types over a 10,000-member template literal union.
 */
function conditionalBomb(): string {
  const lines = ["type D = 0|1|2|3|4|5|6|7|8|9;", "type N = `${D}${D}${D}${D}`;"];
  for (let index = 0; index < 350; index += 1) {
    lines.push(
      `type W${index}<T> = T extends string ? { [K in T]: [K, T, ${index}] } : never;`,
      `const v${index}: W${index}<N> = null!;`,
      `type X${index} = { [K in N as \`a\${K}\`]: W${index}<K> }[\`a\${N}\`];`,
      `const x${index}: X${index} = null!;`,
    );
  }
  return lines.join("\n");
}

/**
 * Proof of concept 9 at POC_COUNT=700: mapped types over a template literal union.
 */
function mappedBomb(): string {
  const lines = ["type D = 0|1|2|3|4|5|6|7|8|9;", "type N = `${D}${D}${D}${D}`;"];
  for (let index = 0; index < 700; index += 1) {
    lines.push(`type O${index} = { [K in N as \`p${index}\${K}\`]: [K, ${index}] };`);
    lines.push(`declare const o${index}: O${index}; o${index}.p${index}9999;`);
  }
  return lines.join("\n");
}

/**
 * The refusal's message, or the empty string for any other answer.
 */
function refusalOf(answer: StripAnswer): string {
  return !answer.ok && "message" in answer ? answer.message : "";
}

/**
 * What `standIns/stripMemoryProbe.ts` reported about one script.
 */
interface StripProbe {
  readonly ok: boolean;
  readonly message: string;
  readonly errors: number;
  readonly elapsedMs: number;
  readonly bystanderOk: boolean;
  readonly growthBytes: number;
}

const STRIP_PROBE = new URL("./standIns/stripMemoryProbe.ts", import.meta.url);

/**
 * Strips `source` in a process of its own and reads how much that process grew. The test's own
 * process is no place to read memory: `deno test --parallel` runs every test file as a thread of
 * one process, so its resident memory moves with whichever other file is running, and a file
 * that reads it fails when a neighbor allocates, whatever the checker did.
 */
async function stripInItsOwnProcess(source: string, settleMs: number): Promise<StripProbe> {
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--no-check",
      "--node-modules-dir=manual",
      "--allow-read",
      "--allow-env",
      fromFileUrl(STRIP_PROBE),
      String(settleMs),
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(source));
  await writer.close();
  const output = await child.output();
  const text = new TextDecoder().decode(output.stdout).trim();
  assert(text.length > 0, `the probe printed nothing: ${new TextDecoder().decode(output.stderr)}`);
  return JSON.parse(text.split("\n").at(-1) ?? "");
}

Deno.test("poc 6: a conditional-type bomb is refused at once, and another key's script is answered", async () => {
  const stripper = new CheckerStripper();
  try {
    await stripper.strip("return 1;", declarations);
    const started = performance.now();
    const bomb = stripper.strip(conditionalBomb(), declarations, "attacker");
    const innocent = stripper.strip("return 2;", declarations, "bystander");
    const [bombAnswer, innocentAnswer] = await Promise.all([bomb, innocent]);
    assertStringIncludes(refusalOf(bombAnswer), "a type alias");
    assert(!bombAnswer.ok && "errors" in bombAnswer && bombAnswer.errors?.length === 1);
    assert(innocentAnswer.ok);
    assert(performance.now() - started < CHECKER_DEADLINE_MS, "refused before any deadline");
  } finally {
    stripper.close();
  }
});

Deno.test("poc 9: a mapped-type bomb is refused at once without the process growing", async () => {
  const probe = await stripInItsOwnProcess(mappedBomb(), 0);
  assert(!probe.ok);
  assertStringIncludes(probe.message, "line 1 uses a type alias");
  assertEquals(probe.errors, 1);
  assert(probe.elapsedMs < CHECKER_DEADLINE_MS, `${probe.elapsedMs} ms`);
  // The proof of concept grew the process by 3.5 GB; a refusal from the syntax tree grows it
  // by what parsing 70 KB takes.
  assert(probe.growthBytes < 256 * 1024 * 1024, `grew by ${probe.growthBytes} bytes`);
});

Deno.test("poc 11: spreads of unions are stripped at once, and the process does not grow", async () => {
  const probe = await stripInItsOwnProcess(spreadBomb(), 2_000);
  assert(probe.ok, JSON.stringify(probe));
  // The type check took this process to its 4.4 GB heap limit; a strip takes milliseconds.
  assert(probe.elapsedMs < CHECKER_DEADLINE_MS, `${probe.elapsedMs} ms`);
  assert(probe.bystanderOk);
  assert(probe.growthBytes < 256 * 1024 * 1024, `grew by ${probe.growthBytes} bytes`);
});

Deno.test("type level: every construct that computes with types is refused by its line", () => {
  const refused: readonly (readonly [string, string])[] = [
    ["type A = number;", "a type alias"],
    ["\ninterface B { c: string }", "an interface"],
    ["enum C { D }", "an enum"],
    ["namespace E { }", "a namespace"],
    ["declare const f: number;", "declare"],
    ["function g<T>(value: T) { return value; }", "a generic type parameter"],
    ["const h = <T,>(value: T) => value;", "a generic type parameter"],
    ["const i: { [K in 'a']: K } = { a: 'a' };", "a mapped type"],
    ["let j: 1 extends number ? 1 : 2 = 1;", "a conditional type"],
    ["let k: `a${string}` = 'a';", "a template literal type"],
    ["let l: { m: number }['m'] = 1;", "an indexed access type"],
    ["let n: import('x').Y;", "an import type"],
    ["let o: { a: 1 } & { b: 1 } = { a: 1, b: 1 };", "an intersection type"],
  ];
  for (const [source, what] of refused) {
    const refusal = typeLevelRefusal(source);
    assertStringIncludes(refusal?.message ?? "", what, source);
  }
  assertEquals(typeLevelRefusal("\n\n  type A = 1;")?.line, 3);
  assertEquals(typeLevelRefusal("let a = 1;\ntype B = 1;\ninterface C {}")?.line, 2);
});

Deno.test("type level: a script past the budget of type annotations is refused", () => {
  const within = Array.from({ length: MAX_TYPE_NODES }, (_, index) => `let v${index}: number = 1;`);
  assertEquals(typeLevelRefusal(within.join("\n")), null);
  const past = [...within, "let last: string = '';"].join("\n");
  const refusal = typeLevelRefusal(past);
  assertStringIncludes(refusal?.message ?? "", `more than ${MAX_TYPE_NODES} type annotations`);
  assertEquals(refusal?.line, MAX_TYPE_NODES + 1);
  // One wide union counts each of its members.
  const union = Array.from({ length: MAX_TYPE_NODES + 1 }, (_, index) => String(index)).join("|");
  assert(typeLevelRefusal(`let wide: ${union} = 0;`) !== null);
});

Deno.test("type level: a script that only annotates is not refused", () => {
  for (
    const source of [
      "const a: number[] = [];",
      "const b = new Map<string, number>();",
      "const c = [1, 2] as const;",
      "let d: { e: string; f?: number } | null = null;",
      "const g = (value: number): string => String(value);",
      "class H { i = 1; j(): number { return this.i; } }",
      "const k = { l: 1 } satisfies { l: number };",
      "let m: typeof k | undefined;",
      "",
      "}\n}\nexport const x = 1;",
      "(".repeat(100),
    ]
  ) {
    assertEquals(typeLevelRefusal(source), null, source.slice(0, 40));
  }
});

Deno.test("type level: a hostile script is answered calmly", () => {
  for (const source of ["/*", "`${", "‮​", "type A = 1;", "x".repeat(60_000)]) {
    const refusal = typeLevelRefusal(source);
    assert(refusal === null || refusal.line >= 1);
  }
  // A script nested past the parser's stack is refused calmly.
  assertStringIncludes(typeLevelRefusal("(".repeat(50_000))?.message ?? "", "nests too deeply");
  // A type nested deeply is walked with a stack of its own.
  assertStringIncludes(
    typeLevelRefusal(`let a: ${"(".repeat(200)}1 extends 1 ? 1 : 1${")".repeat(200)};`)
      ?.message ?? "",
    "a conditional type",
  );
});

Deno.test("checker bounds: a check past its deadline refuses only its own script", async () => {
  // What a checker takes to start on this machine now, which the script behind the slow one waits
  // for too: the bound on its answer adds it, so the test measures the checker's handling and not
  // how busy the machine is (#3006).
  const probe = new CheckerStripper(HEAVY_CHECKER);
  const probeStarted = performance.now();
  assert((await probe.strip("warm", "")).ok);
  const coldStartMs = performance.now() - probeStarted;
  probe.close();
  const stripper = new CheckerStripper(HEAVY_CHECKER);
  try {
    assert((await stripper.strip("warm", "")).ok);
    const started = performance.now();
    const slow = stripper.strip("slow", "", "attacker");
    // When each answer came, read in the answer's own turn and not when the test gets to it.
    const waiting = stripper.strip("return 1;", "", "bystander").then((answer) => ({
      answer,
      at: performance.now(),
    }));
    const slowAnswer = await slow;
    const slowAt = performance.now();
    assertStringIncludes(refusalOf(slowAnswer), "took longer than");
    assert(!slowAnswer.ok && "errors" in slowAnswer);
    const elapsed = slowAt - started;
    // The deadline is work (ADR-0723), so a busy computer takes longer over it: the most it may
    // take on the clock stretches with the computer, the least does not.
    assert(
      elapsed >= CHECKER_DEADLINE_MS - 50 && elapsed < scaledLimit(CHECKER_DEADLINE_MS + 2_000),
      `${elapsed}`,
    );
    // The script waiting behind it goes to a fresh checker, not a refusal, and well before the
    // retiring checker is done: it is answered within a fresh checker's start of the slow
    // script's refusal, so a slow script that kept its bystander waiting past its own limit, as it
    // does when the slow one's checker is not retired, fails here by as long as it held it.
    const behind = await waiting;
    assert(behind.answer.ok);
    assert(
      behind.at - slowAt < 900 + coldStartMs,
      `answered ${
        behind.at - slowAt
      } ms after the slow script's refusal, with a start of ${coldStartMs} ms`,
    );
  } finally {
    stripper.close();
  }
});

Deno.test("checker bounds: a script that waits for a busy computer past the deadline is answered, and one that gets no turn is told to be sent again (#4378)", async () => {
  // In a process of its own: the deadline counts the whole process's time, and tests share one.
  const probe = new URL("./standIns/starvedStripProbe.ts", import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["run", "--no-check", "--node-modules-dir=manual", "--allow-read", fromFileUrl(probe)],
  }).output();
  const [waited, hung, next] = JSON.parse(new TextDecoder().decode(output.stdout));
  assert(waited.passedMs > CHECKER_DEADLINE_MS, `waited ${waited.passedMs} ms`);
  assertEquals(waited.answer.ok, true, JSON.stringify(waited));
  // Its key pays for the work, not for the wait.
  assert(waited.answer.checkMs < CHECKER_DEADLINE_MS / 2, `charged ${waited.answer.checkMs} ms`);
  assertEquals(hung.answer.ok, false);
  assertStringIncludes(hung.answer.busy ?? "", "the computer was busy: in 2500 ms");
  assertStringIncludes(hung.answer.busy ?? "", "nothing ran; send it again");
  assertEquals(next.answer.ok, true, "the script behind it was not checked");
});

Deno.test("checker bounds: two checkers that will not stop mean no third is started", async () => {
  forgetRunaways();
  const stripper = new CheckerStripper(HEAVY_CHECKER);
  try {
    assert((await stripper.strip("warm", "")).ok);
    // Each of these works on its checker's thread for 6 s: past the 2 s deadline, and past the grace
    // a stop gives, so each checker is counted a runaway (ADR-0451).
    assertStringIncludes(refusalOf(await stripper.strip("slow:6000", "", "a")), "took longer than");
    assertStringIncludes(refusalOf(await stripper.strip("slow:6000", "", "b")), "took longer than");
    // Each stop gives its checker a quarter second to go idle before it is counted.
    for (let wait = 0; wait < 60 && codeModeRunaways() < 2; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assertEquals(codeModeRunaways(), 2);
    // Two are still running, so none is started beside them: the script is answered unavailable.
    assertEquals(await stripper.strip("third", "", "c"), { ok: false, unavailable: true });
  } finally {
    stripper.close();
    forgetRunaways();
  }
});

Deno.test("checker bounds: a crash answers its script unavailable and the next is checked", async () => {
  const stripper = new CheckerStripper(HEAVY_CHECKER);
  try {
    assert((await stripper.strip("warm")).ok);
    const crash = stripper.strip("crash", undefined, "attacker");
    const next = stripper.strip("next", undefined, "bystander");
    assertEquals(await crash, { ok: false, unavailable: true });
    assert((await next).ok);
    // A checker that asks to retire answers first, and the next script starts a fresh one.
    assert((await stripper.strip("retire")).ok);
    assert((await stripper.strip("fresh")).ok);
  } finally {
    stripper.close();
  }
});

Deno.test("checker bounds: keys are served in turn, not first come", async () => {
  const stripper = new CheckerStripper(HEAVY_CHECKER);
  try {
    assert((await stripper.strip("warm")).ok);
    const order: string[] = [];
    const strip = (name: string, key: string) =>
      stripper.strip(name, undefined, key).then(() => order.push(name));
    await Promise.all([
      strip("a1", "a"),
      strip("a2", "a"),
      strip("a3", "a"),
      strip("a4", "a"),
      strip("b1", "b"),
    ]);
    // b's one script is checked second after a's first was already handed over, not fifth.
    assert(order.indexOf("b1") < order.indexOf("a3"), order.join(","));
  } finally {
    stripper.close();
  }
});

Deno.test("checker bounds: closing answers every waiting script", async () => {
  const stripper = new CheckerStripper(HEAVY_CHECKER);
  const slow = stripper.strip("slow:500", "", "a");
  const waiting = stripper.strip("x", "", "b");
  await new Promise((resolve) => setTimeout(resolve, 200));
  stripper.close();
  assertEquals(await slow, { ok: false, unavailable: true });
  assertEquals(await waiting, { ok: false, unavailable: true });
});

/**
 * A stripper that takes `delayMs` to answer every script as itself.
 */
class SlowStripper implements TypeStripper {
  readonly #delayMs: number;
  constructor(delayMs: number) {
    this.#delayMs = delayMs;
  }
  async strip(source: string): Promise<StripAnswer> {
    await new Promise((resolve) => setTimeout(resolve, this.#delayMs));
    return { ok: true, code: source };
  }
  close(): void {}
}

Deno.test("checker bounds: the check counts in the run's wall time", async () => {
  // Checkers the tests above left running are not this test's concern: it starts an isolate.
  forgetRunaways();
  const loader = new IsolateLoader({ spare: false, stripper: new SlowStripper(300) });
  try {
    const board = new FakeBoard();
    const result = await loader.run("return 1;", board.bindings(), { limits: { wallMs: 200 } });
    assertEquals(result.error?.code, "codemode.wall-time");
  } finally {
    await loader.close();
  }
});
