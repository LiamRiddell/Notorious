/**
 * @module
 * Tests for the everyday run's record (#1379): each step is printed and recorded with its time,
 * a step that throws is recorded as unfinished and its error thrown on, and the run passes only
 * when every step finished and no check found a problem.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { TimeoutError } from "@notorious/validation/errors";
import { errorWords, StepRecorder } from "../../smoke/runReport.ts";

/**
 * A recorder on a clock that moves 10 ms each time it is read, and the lines it printed.
 */
function recorder(): { record: StepRecorder; lines: string[] } {
  const lines: string[] = [];
  let now = 0;
  const record = new StepRecorder((line) => lines.push(line), () => (now += 10));
  return { record, lines };
}

Deno.test("run report: a run whose steps all finished with no problem passes", async () => {
  const { record, lines } = recorder();
  assertEquals(await record.step("make a vault", () => Promise.resolve("V")), "V");
  record.check(null);
  record.keep("asLeft", { blocks: 3 });
  const report = record.report("C:\\run");
  assertEquals(report.passed, true);
  assertEquals(report.steps, [{ name: "make a vault", ms: 10, finished: true }]);
  assertEquals(report.readings, { asLeft: { blocks: 3 } });
  assertEquals(lines, ["ok  make a vault (10 ms)"]);
});

Deno.test("run report: a step that throws is recorded and its error thrown on", async () => {
  const { record, lines } = recorder();
  await assertRejects(
    () => record.step("the app ends", () => Promise.reject(new TimeoutError({ message: "late" }))),
    TimeoutError,
  );
  const report = record.report("C:\\run");
  assertEquals(report.passed, false);
  assertEquals(report.steps[0]?.finished, false);
  assertEquals(lines, ["failed  the app ends (10 ms)"]);
});

Deno.test("run report: a problem fails the run, and a stop says why", async () => {
  const { record, lines } = recorder();
  await record.step("read what came back", () => Promise.resolve());
  record.check("sticky b2 did not come back");
  record.stopped(new TimeoutError({ message: "the page did not answer" }));
  const report = record.report("C:\\run");
  assertEquals(report.passed, false);
  assertEquals(report.problems, [
    "sticky b2 did not come back",
    "the run stopped: TimeoutError: the page did not answer",
  ]);
  assertEquals(lines.at(-1), "  problem: the run stopped: TimeoutError: the page did not answer");
});

Deno.test("run report: a run that did nothing does not pass", () => {
  assertEquals(recorder().record.report("C:\\run").passed, false);
});

Deno.test("run report: anything thrown is put in words", () => {
  assertEquals(errorWords(new TimeoutError({ message: "late" })), "TimeoutError: late");
  assertEquals(errorWords("a string"), "a string");
  assertEquals(errorWords(null), "null");
  assertEquals(errorWords({ toString: () => "odd" }), "odd");
});

Deno.test("run report: readings keep prototype words as names", () => {
  const { record } = recorder();
  for (const name of ["__proto__", "constructor", "toString"]) record.keep(name, name);
  const readings = record.report("C:\\run").readings;
  assertEquals(Object.hasOwn(readings, "__proto__"), true);
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("run report: a skipped step is said, kept apart from the steps and never a failure", () => {
  const lines: string[] = [];
  const recorder = new StepRecorder((line) => lines.push(line), () => 0);
  recorder.skip("export as PNGs", "PowerShell did not start within 60 s (machine)");
  const report = recorder.report("scratch");
  assertEquals(report.skipped, [{
    name: "export as PNGs",
    reason: "PowerShell did not start within 60 s (machine)",
  }]);
  assertEquals(lines, ["skipped  export as PNGs: PowerShell did not start within 60 s (machine)"]);
  assertEquals(report.steps, []);
  assertEquals(report.problems, []);
});
