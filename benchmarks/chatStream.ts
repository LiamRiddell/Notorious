/**
 * @module
 * The chat stream benchmark (agent chat step 8, section 11.2, ADR-0336, ADR-0538): `chat.stream.fold`,
 * the work the page does in one animation frame to fold the words that arrived into the live state and publish it, 95th percentile,
 * for a reply of 100,000 characters, held to 4 ms. A frame's work is what the stream applier does
 * for an event: read it against its schema, fold it into the words (cleaned, cut into blocks, only
 * the last block joined again) and publish the state to the live store. It is measured for the
 * heaviest event the core sends (16,000 characters, so seven frames hold the reply) and for the
 * event rate of a fast model (400 characters a frame), and the budget reads the heavier one. The
 * screen's own part is not in the number: it draws only the block that changed, which
 * `chatStream.test.ts` proves by the identity of the earlier blocks.
 *
 * Step 9 (ADR-0540) adds the frame a step arrives in: the step's start, its `run.step.touch` with 1,000
 * ids (read against a board of 10,000 blocks for their kinds and names, as the page's resolver does)
 * and its end, folded and published in one frame, 200 steps in a run (so the resolver scans the
 * whole board 200 times in a run, once for each step, which this covers); its 95th percentile is held to
 * the same budget.
 *
 * Run with `deno task benchmark:chat-stream [rounds]`.
 */
import { MAX_AGENT_ANSWER } from "@notorious/protocol";
import { RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import { LiveStore, StreamApplier } from "../packages/plugin-ai-agent/src/chatLive.ts";
import { liveText } from "../packages/plugin-ai-agent/src/chatStream.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile } from "./sampling.ts";

const BUDGET_ID = "chat.stream.fold";

/**
 * The run the reply streams under.
 */
const RUN = "run-0123456789-benchmark";

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 3;

/**
 * What one run reads.
 */
export interface ChatStreamResult {
  readonly characters: number;
  readonly rounds: number;
  readonly frames: number;
  readonly worstShape: string;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly fastModelP95Ms: number;
  /**
   * The 95th percentile of a frame in which a step begins, is told what it touches (1,000 ids on a
   * board of 10,000 blocks) and ends.
   */
  readonly stepFrameP95Ms: number;
}

/**
 * `value` to `places` decimal places.
 */
function rounded(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

/**
 * Paragraphs of prose, so the reply is cut into the blocks a real one is.
 */
function reply(characters: number): string {
  const paragraph = `${"The quick brown fox jumps over the lazy dog. ".repeat(12)}\n\n`;
  return paragraph.repeat(Math.ceil(characters / paragraph.length)).slice(0, characters);
}

/**
 * Streams the whole reply as events of `size` characters, one event and one frame each, and answers
 * the time every frame took.
 */
export function streamOnce(words: string, size: number): number[] {
  const live = new LiveStore();
  // The animation frame is run by hand, so each event is one frame.
  const waiting: Array<() => void> = [];
  const applier = new StreamApplier(live, RUN, (callback) => {
    waiting.push(callback);
    return () => void waiting.splice(waiting.indexOf(callback), 1);
  });
  const times: number[] = [];
  for (let at = 1, start = 0; start < words.length; at++, start += size) {
    const data = {
      run: RUN,
      version: RUN_PROGRESS_VERSION,
      at,
      text: words.slice(start, start + size),
    };
    const started = performance.now();
    applier.hear("run.text", data);
    for (const callback of waiting.splice(0)) callback();
    times.push(performance.now() - started);
  }
  // Read what was streamed, so the work is not left out as unused.
  if (liveText(live.snapshot() ?? applier.pending).length !== words.length) return [];
  return times;
}

/**
 * A board of 10,000 blocks as the page's resolver reads it: ids and kinds only.
 */
const BOARD_BLOCKS = Array.from({ length: 10_000 }, (_, place) => ({
  id: `b${place}`,
  kind: ["sticky", "note", "frame", "shape"][place % 4] ?? "sticky",
}));

/**
 * The page's resolver over the board of 10,000 blocks, as `boardResolver` reads one: a pass over the
 * blocks for the ids named.
 */
function resolver(ids: readonly string[]) {
  const wanted = new Set(ids);
  const counts = new Map<string, number>();
  for (const block of BOARD_BLOCKS) {
    if (wanted.has(block.id)) counts.set(block.kind, (counts.get(block.kind) ?? 0) + 1);
  }
  return { kinds: [...counts].slice(0, 8), names: ids.slice(0, 2) };
}

/**
 * Streams 200 steps, each begun, told what it touches (1,000 ids) and ended in one frame, and
 * answers the time every frame took.
 */
export function stepsOnce(): number[] {
  // One frame per step: the three events are heard together and the frame is run by hand.
  const live = new LiveStore();
  const waiting: Array<() => void> = [];
  const applier = new StreamApplier(
    live,
    RUN,
    (callback) => {
      waiting.push(callback);
      return () => void waiting.splice(waiting.indexOf(callback), 1);
    },
    "board",
    resolver,
  );
  const ids = BOARD_BLOCKS.slice(0, 1_000).map((block) => block.id);
  const head = { run: RUN, version: RUN_PROGRESS_VERSION };
  const times: number[] = [];
  let at = 0;
  for (let step = 0; step < 200; step++) {
    const id = `call-${step}`;
    const started = performance.now();
    applier.hear("run.step.start", { ...head, at: ++at, step: id, name: "call_tool", count: step });
    applier.hear("run.step.touch", {
      ...head,
      at: ++at,
      step: id,
      tool: "board_block_move",
      title: "Move a block",
      ids,
      total: ids.length,
      label: "",
      kind: "",
    });
    applier.hear("run.step.end", { ...head, at: ++at, step: id, outcome: "done", sentence: "" });
    for (const callback of waiting.splice(0)) callback();
    times.push(performance.now() - started);
  }
  return (live.snapshot() ?? applier.pending).steps.length === 200 ? times : [];
}

/**
 * The shapes of a reply the benchmark streams: prose in paragraphs, thirty-three thousand tiny
 * paragraphs and a reply with no blank line at all, each of 100,000 characters.
 */
export function shapes(): ReadonlyArray<readonly [string, string]> {
  const tiny = "a\n\n".repeat(Math.ceil(MAX_AGENT_ANSWER / 3)).slice(0, MAX_AGENT_ANSWER);
  const long = "word ".repeat(Math.ceil(MAX_AGENT_ANSWER / 5)).slice(0, MAX_AGENT_ANSWER);
  return [["prose", reply(MAX_AGENT_ANSWER)], ["tiny paragraphs", tiny], ["no blank line", long]];
}

/**
 * Streams each shape of a reply of 100,000 characters `rounds` times at each event size; the
 * readings are the worst of the shapes.
 */
export function run(rounds = 30): ChatStreamResult {
  const heavy: number[] = [];
  const fast: number[] = [];
  let worst = "";
  let worstMs = 0;
  // Each shape is streamed at both event sizes; the budget reads the heavier event of the worst shape.
  for (const [name, words] of shapes()) {
    const mine: number[] = [];
    const quick: number[] = [];
    for (let round = -WARM_ROUNDS; round < rounds; round++) {
      const heavyTimes = streamOnce(words, 16_000);
      const fastTimes = streamOnce(words, 400);
      if (round >= 0) {
        mine.push(...heavyTimes);
        quick.push(...fastTimes);
      }
    }
    const reading = percentile(mine.sort((left, right) => left - right), 95);
    if (reading >= worstMs) [worst, worstMs] = [name, reading];
    heavy.push(...mine);
    fast.push(...quick);
  }
  const stepTimes: number[] = [];
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const times = stepsOnce();
    if (round >= 0) stepTimes.push(...times);
  }
  const sorted = heavy.sort((left, right) => left - right);
  const quick = fast.sort((left, right) => left - right);
  return {
    characters: MAX_AGENT_ANSWER,
    rounds,
    frames: heavy.length,
    worstShape: worst,
    p50Ms: rounded(percentile(sorted, 50), 3),
    p95Ms: rounded(worstMs, 3),
    fastModelP95Ms: rounded(percentile(quick, 95), 3),
    stepFrameP95Ms: rounded(percentile(stepTimes.sort((left, right) => left - right), 95), 3),
  };
}

/**
 * Compares a run with its budget; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: ChatStreamResult): string[] {
  return missedBudgets(file, [
    { id: BUDGET_ID, value: result.p95Ms, unmeasured: "no frame was measured" },
    { id: BUDGET_ID, value: result.stepFrameP95Ms, unmeasured: "no step frame was measured" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "30");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 30);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
