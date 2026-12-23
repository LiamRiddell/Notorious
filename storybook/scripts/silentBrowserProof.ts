/**
 * @module
 * Proves the watchdog of a story run with a real run (silentBrowser.ts, docs/architecture/storybook-ci.md):
 * the story run of the fixture `storybook/fixtures/silentBrowser.stories.tsx`, on this machine as on
 * a hosted runner, in which one story's page is made to spin so it goes silent. It starts a small
 * server on a loopback port that the story asks whether to spin, runs the story tests against the
 * fixture with a silence limit of `--limit` seconds (20 unless given), and reads what came of it:
 *
 * - `--hangs=once` (the default): the page spins the first time it is asked, the watchdog ends the
 *   browser, the second try runs the story again and it passes. The run must pass, say a browser
 *   went silent, and have asked twice.
 * - `--hangs=always`: the page spins the second time too. The run must fail and say so.
 *
 * It exits 0 when the run did what its mode says, and 1 when it did not. `deno task
 * storybook:silent-proof` runs it from inside Storybook's install.
 */
import { printError, printLine } from "../../tools/printing.ts";
import { ArgumentError } from "../../packages/validation/errors.ts";
import { SILENT_STATE_VARIABLE, silentAnswer, type SilentMode } from "../fixtures/silentState.ts";
import { SILENCE_LIMIT_VARIABLE } from "./silentBrowser.ts";

/**
 * What the proof run was asked for: how often the page spins, and the silence limit in seconds.
 */
export interface ProofOptions {
  readonly mode: SilentMode;
  readonly limitSeconds: number;
}

/**
 * The silence limit of a proof run unless `--limit` names another, in seconds.
 */
export const PROOF_LIMIT_SECONDS = 20;

/**
 * Reads the command line: `--hangs=once|always` and `--limit=<seconds>`. Any other word is refused.
 */
export function parseProofArguments(args: readonly string[]): ProofOptions {
  let mode: SilentMode = "once";
  let limitSeconds = PROOF_LIMIT_SECONDS;
  for (const argument of args) {
    if (argument === "--hangs=once" || argument === "--hangs=always") {
      mode = argument === "--hangs=once" ? "once" : "always";
    } else if (/^--limit=[0-9]{1,4}$/.test(argument)) {
      limitSeconds = Number(argument.slice("--limit=".length));
    } else {
      throw new ArgumentError({
        message: "storybook:silent-proof takes --hangs=once, --hangs=always and --limit=<seconds>",
      });
    }
  }
  return { mode, limitSeconds };
}

/**
 * What a proof run came to: the exit code of the story run, the text it printed, and how many times
 * the page asked whether to spin.
 */
export interface ProofRun {
  readonly exitCode: number;
  readonly output: string;
  readonly asks: number;
}

/**
 * What the proof run found wrong, as plain lines: none when the run did what `mode` says.
 */
export function proofProblems(mode: SilentMode, run: ProofRun): string[] {
  const problems: string[] = [];
  if (!run.output.includes("a browser went silent")) {
    problems.push("the run never said a browser went silent");
  }
  if (mode === "once") {
    if (run.exitCode !== 0) problems.push(`the run failed (exit ${run.exitCode}) and should pass`);
    if (run.asks !== 2) problems.push(`the page asked ${run.asks} times and should have asked 2`);
    if (!run.output.includes("passed on a second try")) {
      problems.push("the run never said the story files passed on a second try");
    }
  } else {
    if (run.exitCode === 0) problems.push("the run passed and should fail");
    if (!run.output.includes("went silent again")) {
      problems.push("the run never said a browser went silent again");
    }
  }
  return problems;
}

/**
 * Serves the answers on a loopback port, and answers how to stop it and the number of asks so far.
 */
async function serveAnswers(
  mode: SilentMode,
): Promise<{ address: string; asks: () => number; stop: () => Promise<void> }> {
  let asks = 0;
  const listening = Promise.withResolvers<number>();
  const server = Deno.serve({
    hostname: "127.0.0.1",
    port: 0,
    onListen: (at) => listening.resolve(at.port),
  }, (request) => {
    if (new URL(request.url).pathname !== "/state") return new Response("", { status: 404 });
    asks += 1;
    const answer = silentAnswer(mode, asks);
    printLine(`proof: the page asked (${asks}) and was told to ${answer}`);
    return new Response(answer, { headers: { "access-control-allow-origin": "*" } });
  });
  const port = await listening.promise;
  return {
    address: `http://127.0.0.1:${port}/state`,
    asks: () => asks,
    stop: () => server.shutdown(),
  };
}

/**
 * Runs the story tests against the fixture as a hosted runner would, and answers what came of them.
 */
async function runFixture(
  options: ProofOptions,
  address: string,
): Promise<Pick<ProofRun, "exitCode" | "output">> {
  // The story tests run as a hosted runner runs them, with the watchdog's limit shortened and the
  // address the fixture asks, in a process of their own whose output is read as it is printed.
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "-A",
      "scripts/interactionTests.ts",
      "--dark",
      "--skip-pixel-ratios",
      "silentBrowser",
    ],
    env: {
      NOTORIOUS_STORYBOOK_FIXTURES: "silent-browser",
      NOTORIOUS_HOSTED_RUNNER: "1",
      [SILENCE_LIMIT_VARIABLE]: String(options.limitSeconds),
      [SILENT_STATE_VARIABLE]: address,
    },
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const chunks: string[] = [];
  const forward = async (stream: ReadableStream<Uint8Array>, print: (line: string) => void) => {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const bytes of stream) {
      const chunk = decoder.decode(bytes, { stream: true });
      chunks.push(chunk);
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) print(line);
    }
    if (pending !== "") print(pending);
  };
  const [status] = await Promise.all([
    child.status,
    forward(child.stdout, printLine),
    forward(child.stderr, printError),
  ]);
  return { exitCode: status.code, output: chunks.join("") };
}

if (import.meta.main) {
  const options = parseProofArguments(Deno.args);
  const answers = await serveAnswers(options.mode);
  let code = 1;
  try {
    const run = await runFixture(options, answers.address);
    const problems = proofProblems(options.mode, { ...run, asks: answers.asks() });
    for (const problem of problems) printError(`proof failed: ${problem}`);
    if (problems.length === 0) {
      printLine(`proof passed: the run did what --hangs=${options.mode} says`);
    }
    code = problems.length === 0 ? 0 : 1;
  } finally {
    await answers.stop();
  }
  Deno.exit(code);
}
