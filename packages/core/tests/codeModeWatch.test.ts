/**
 * @module
 * Code Mode's stops reach the crash log (ADR-0490): a script killed at its wall time is
 * `codemode.killed`, a child that ended on its own is `codemode.isolate`, each with safe facts
 * only, recorded with nothing done, and listening ends when asked.
 */
import { assertEquals } from "@std/assert";
import { IsolateLoader, type LoaderOptions, type RunStopped } from "@notorious/mcp-code-mode";
import { CodeModeRunner } from "@notorious/mcp-gateway";
import type { NotoriousError } from "@notorious/validation/errors";
import {
  CodeModePause,
  MAX_PAUSE_NOTICE_MS,
  stoppedError,
  watchCodeMode,
} from "../src/codeModeWatch.ts";

Deno.test("code mode watch: a kill at the wall time is codemode.killed with facts and no script", () => {
  const error = stoppedError({ reason: "wall-time", wallMs: 300_000.4 });
  assertEquals(error.code, "codemode.killed");
  assertEquals(error.severity, "recoverable");
  assertEquals(error.part, "agent");
  assertEquals(error.context, { reason: "wall-time", wallMs: 300_000 });
});

Deno.test("code mode watch: a child that ended on its own is codemode.isolate with its exit code", () => {
  for (const reason of ["child-exited", "child-junk", "child-oversized"] as const) {
    const error = stoppedError({ reason, exitCode: 3, wallMs: 12 });
    assertEquals(error.code, "codemode.isolate");
    assertEquals(error.context["exitCode"], 3);
    assertEquals(error.context["reason"], reason);
  }
  assertEquals(stoppedError({ reason: "child-junk", wallMs: 1 }).context["exitCode"], undefined);
});

Deno.test("code mode watch: each stop the loader reports is recorded, and none after listening ends", async () => {
  let handed: LoaderOptions = {};
  // No spare child is started: the loader is only asked to report, as a run's end would.
  const runner = new CodeModeRunner((options) => {
    handed = options;
    return new IsolateLoader({ ...options, spare: false });
  });
  const recorded: { code: string; did: string }[] = [];
  const watch = watchCodeMode(runner, {
    record: (error: NotoriousError, did) => {
      recorded.push({ code: error.code, did });
      return Promise.resolve(null);
    },
  });
  try {
    runner.loader();
    handed.onStopped?.({ reason: "wall-time", wallMs: 5 });
    handed.onStopped?.({ reason: "child-exited", exitCode: 1, wallMs: 5 });
    assertEquals(recorded, [
      { code: "codemode.killed", did: "none" },
      { code: "codemode.isolate", did: "none" },
    ]);
    watch.stop();
    handed.onStopped?.({ reason: "wall-time", wallMs: 5 });
    assertEquals(recorded.length, 2);
  } finally {
    await runner.close();
  }
});

Deno.test("code mode watch: with no crash log a stop is heard and nothing throws", () => {
  const runner = new CodeModeRunner();
  const watch = watchCodeMode(runner, undefined);
  watch.stop();
  watch.stop();
});

Deno.test("code mode pause: a pause begins once, extends, ends by itself and each flip is told", async () => {
  let told = 0;
  const pause = new CodeModePause();
  pause.onChange(() => told += 1);
  assertEquals(pause.paused, false);
  pause.hear({ reason: "paused", pauseScope: "app", pausedForMs: 60 });
  assertEquals([pause.paused, told], [true, 1]);
  // A second pause while one stands extends it and is not told again.
  pause.hear({ reason: "paused", pauseScope: "app", pausedForMs: 80 });
  assertEquals([pause.paused, told], [true, 1]);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assertEquals(pause.paused, true, "the extension holds past the first length");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assertEquals([pause.paused, told], [false, 2]);
  // The next pause is told again.
  pause.hear({ reason: "paused", pauseScope: "app", pausedForMs: 20 });
  assertEquals(told, 3);
  pause.close();
  assertEquals([pause.paused, told], [false, 3]);
});

Deno.test("code mode pause: a stop that is no pause, or names no sane length, shows nothing", () => {
  let told = 0;
  const pause = new CodeModePause();
  pause.onChange(() => told += 1);
  const reasons = ["wall-time", "wedged", "child-exited", "child-junk"] as const;
  for (const reason of reasons) pause.hear({ reason, pauseScope: "app", pausedForMs: 30_000 });
  const lengths: unknown[] = [undefined, 0, -1, Number.NaN, Infinity, "30000", null, {}, [30_000]];
  for (const pausedForMs of lengths) {
    pause.hear({ reason: "paused", pauseScope: "app", pausedForMs });
  }
  assertEquals([pause.paused, told], [false, 0]);
});

Deno.test("code mode pause: a pause for one key shows nothing, and only an app pause does", () => {
  let told = 0;
  const pause = new CodeModePause();
  pause.onChange(() => told += 1);
  pause.hear({ reason: "paused", pauseScope: "key", pausedForMs: 30_000 });
  pause.hear({ reason: "paused", pausedForMs: 30_000 });
  pause.hear({ reason: "paused", pauseScope: { toString: () => "app" }, pausedForMs: 30_000 });
  assertEquals([pause.paused, told], [false, 0]);
});

Deno.test("code mode pause: a huge length is held to the ceiling and ends there", async () => {
  const pause = new CodeModePause(30);
  pause.hear({ reason: "paused", pauseScope: "app", pausedForMs: 1e12 });
  assertEquals(pause.paused, true);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assertEquals(pause.paused, false, "it ended at the ceiling, not at the length given");
  assertEquals(MAX_PAUSE_NOTICE_MS <= 120_000, true);
});

Deno.test("code mode pause: a loader that cannot start a child pauses, the notice shows and then goes", async () => {
  const runner = new CodeModeRunner((options) =>
    new IsolateLoader({
      ...options,
      spare: false,
      command: { executable: "notorious-no-such-program", args: [], env: {} },
      children: { maxFailures: 2, pauseMs: 250 },
    })
  );
  const watch = watchCodeMode(runner, undefined);
  try {
    const loader = runner.loader();
    const bindings = () => Promise.resolve({ ok: true as const, value: null });
    const codes: (string | undefined)[] = [];
    for (let run = 0; run < 4; run += 1) {
      codes.push((await loader.run("return 1", bindings, { key: `k${run}` })).error?.code);
    }
    // Two starts failed, and then the runs were refused as paused: and the person is told.
    assertEquals(codes.includes("codemode.paused"), true, JSON.stringify(codes));
    assertEquals(watch.paused, true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assertEquals(watch.paused, false, "the notice goes when the pause ends");
  } finally {
    watch.stop();
    await runner.close();
  }
  assertEquals(watch.paused, false);
});

Deno.test("code mode pause: the loader says how long the pause lasts and whose it is", async () => {
  const heard: RunStopped[] = [];
  const loader = new IsolateLoader({
    spare: false,
    command: { executable: "notorious-no-such-program", args: [], env: {} },
    children: { maxFailures: 2, pauseMs: 5_000 },
    onStopped: (stopped) => heard.push(stopped),
  });
  try {
    const bindings = () => Promise.resolve({ ok: true as const, value: null });
    for (let run = 0; run < 3; run += 1) await loader.run("return 1", bindings, { key: "k" });
    const paused = heard.filter((stopped) => stopped.reason === "paused");
    assertEquals(paused.length >= 1, true, JSON.stringify(heard));
    assertEquals(paused[0]?.pausedForMs, 5_000);
    assertEquals(paused[0]?.pauseScope === "app" || paused[0]?.pauseScope === "key", true);
  } finally {
    await loader.close();
  }
});
