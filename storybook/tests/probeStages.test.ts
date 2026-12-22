/**
 * @module
 * The performance probe's stages (../scripts/probeStages.ts): each announced as it starts and
 * ends, a stage that outlasts its time recorded as hung with the probe moving on, `--only`
 * leaving the others out, a stage that fails stopping the probe, and hostile arguments refused
 * by name.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { ArgumentError } from "../../packages/validation/errors.ts";
import {
  DEFAULT_STAGE_SECONDS,
  HOSTED_STAGE_SECONDS,
  MOST_STAGE_SECONDS,
  noStageHung,
  onlyStagesOf,
  runStage,
  type StageRun,
  stageRunOf,
  stageTimeoutOf,
} from "../scripts/probeStages.ts";

/**
 * A run with a short time, and the lines it said.
 */
function quickRun(timeoutMs = 30, only: ReadonlySet<string> | null = null) {
  const lines: string[] = [];
  const run: StageRun = {
    timeoutMs,
    only,
    records: [],
    say: (line) => lines.push(line),
    clock: () => performance.now(),
  };
  return { run, lines };
}

Deno.test("probe stages: a stage prints when it starts and ends, and answers its reading", async () => {
  const { run, lines } = quickRun();
  const reading = await runStage(run, "pan", 0, () => Promise.resolve(7));
  assertEquals(reading, 7);
  assertEquals(run.records.map((record) => [record.name, record.state]), [["pan", "done"]]);
  assertEquals(lines[0], "stage pan: started");
  assert(lines[1]?.startsWith("stage pan: done in "), lines[1]);
});

Deno.test("probe stages: a stage that outlasts its time is recorded as hung and the probe moves on", async () => {
  const { run, lines } = quickRun(20);
  const never = () => new Promise<number>(() => {});
  assertEquals(await runStage(run, "zoom", -1, never), -1, "its fallback");
  assertEquals(await runStage(run, "next", 3, () => Promise.resolve(4)), 4, "the next one runs");
  assertEquals(run.records.map((record) => record.state), ["hung", "done"]);
  assert(lines.some((line) => line.includes("stage zoom: HUNG after")), lines.join("\n"));
  assertEquals(noStageHung(run.records), false, "a hung stage fails --enforce");
});

Deno.test("probe stages: hung work that fails later is logged, never thrown", async () => {
  const { run, lines } = quickRun(10);
  let fail: (error: Error) => void = () => {};
  const work = () => new Promise<number>((_, reject) => (fail = reject));
  await runStage(run, "writers", 0, work);
  fail(new Error("the page navigated away"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert(
    lines.some((line) => line.includes("the hung work ended with the page navigated away")),
    lines.join("\n"),
  );
});

Deno.test("probe stages: a stage that fails stops the probe, and --only leaves the others out", async () => {
  const { run } = quickRun();
  await assertRejects(
    () => runStage(run, "panel", 0, () => Promise.reject(new ArgumentError({ message: "broken" }))),
    ArgumentError,
    "broken",
  );
  const only = quickRun(30, new Set(["scenarios"]));
  assertEquals(await runStage(only.run, "pan", -1, () => Promise.resolve(1)), -1, "skipped");
  assertEquals(await runStage(only.run, "scenarios", -1, () => Promise.resolve(2)), 2);
  assertEquals(only.run.records.map((record) => record.state), ["skipped", "done"]);
  assert(only.lines.includes("stage pan: skipped (--only)"));
  assert(noStageHung(only.run.records), "a skipped stage is no hang");
});

Deno.test("probe stages: the time and the names come from the arguments, and hostile ones are refused", () => {
  assertEquals(stageTimeoutOf([], false), DEFAULT_STAGE_SECONDS);
  // A hosted runner is given longer by default, and an explicit time is kept there as given.
  assertEquals(stageTimeoutOf([], true), HOSTED_STAGE_SECONDS);
  assert(HOSTED_STAGE_SECONDS > DEFAULT_STAGE_SECONDS);
  assertEquals(stageTimeoutOf(["--stage-timeout=45"], true), 45);
  assertEquals(stageRunOf([], () => {}, () => 0, true).timeoutMs, HOSTED_STAGE_SECONDS * 1000);
  assertEquals(stageTimeoutOf(["--stage-timeout=45"], false), 45);
  assertEquals(stageRunOf(["--stage-timeout=2"], () => {}).timeoutMs, 2000);
  for (
    const given of [
      "--stage-timeout=0",
      "--stage-timeout=-5",
      `--stage-timeout=${MOST_STAGE_SECONDS + 1}`,
      "--stage-timeout=1e3",
      "--stage-timeout=",
      "--stage-timeout=9".repeat(10),
      "--stage-timeout=3 ; rm",
    ]
  ) assertThrows(() => stageTimeoutOf([given], false), ArgumentError, undefined, given);
  // The names `--only` takes: up to twenty, lowercase words and dashes, comma apart.
  assertEquals(onlyStagesOf([]), null);
  assertEquals([...onlyStagesOf(["--only=pan,zoom"]) ?? []], ["pan", "zoom"]);
  const hostile = [
    "--only=",
    "--only=Pan",
    "--only=pan,",
    "--only=../x",
    "--only=__proto__",
    "--only=a".repeat(30),
    `--only=${Array.from({ length: 21 }, (_, index) => `s${index}`).join(",")}`,
    "--only=<script>",
  ];
  for (const given of hostile) {
    assertThrows(() => onlyStagesOf([given]), ArgumentError, undefined, given.slice(0, 30));
  }
});
