/**
 * The small chaos run (#271): fifteen writers while workers are killed at random, and nothing
 * any writer was told was done goes missing. The page's chaos run (#1275): a page broken at random
 * under the host's watchdog never reloads more than three times a minute.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { VaultRestarted } from "@notorious/core";
import {
  boardAt,
  killerContinues,
  restartsContinue,
  runChaos,
  setupStep,
  SMALL_RUN,
  SUPERVISED_RUN,
} from "../chaos/chaos.ts";
import { runProcessChaos } from "../chaos/processChaos.ts";
import { runPageChaos } from "../chaos/pageChaos.ts";
import { MAX_CRASH_ENTRIES } from "@notorious/protocol/crashLog";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";

Deno.test("chaos: fifteen writers, workers killed at random, nothing acknowledged is lost", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-chaos-" }));
  try {
    const report = await runChaos(root, SMALL_RUN);
    assertEquals(report.missing, []);
    assertEquals(report.disagreements, []);
    assert(report.kills.board + report.kills.vault >= 3, JSON.stringify(report.kills));
    assert(report.acknowledged >= 100, `only ${report.acknowledged} notes were acknowledged`);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("boardAt: the run's board at an index, refused by name past the end", () => {
  const boards = ["first", "second"];
  assertEquals([boardAt(boards, 0), boardAt(boards, 1)], ["first", "second"]);
  for (const index of [-1, 2, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER]) {
    const error = assertThrows(() => boardAt(boards, index), ArgumentOutOfRangeError);
    assertEquals([error.code, error.context["limit"]], ["argument.out-of-range", 2]);
  }
  assertThrows(() => boardAt([], 0), ArgumentOutOfRangeError);
});

Deno.test("killerContinues: the planned time, then only while short of the minimum and inside the cap", () => {
  // Inside the planned time the killer always goes on.
  assertEquals(killerContinues(0, 10, 100, 0, 3), true);
  assertEquals(killerContinues(9, 10, 100, 5, 3), true);
  // Past it, it stops once the minimum is made, and goes on while short of it.
  assertEquals(killerContinues(10, 10, 100, 3, 3), false);
  assertEquals(killerContinues(50, 10, 100, 2, 3), true);
  assertEquals(killerContinues(50, 10, 100, 0, 0), false);
  // The cap ends the run whatever the count, even inside the planned time.
  assertEquals(killerContinues(100, 10, 100, 0, 3), false);
  assertEquals(killerContinues(5, 10, 4, 0, 3), false);
  assertEquals(killerContinues(Number.POSITIVE_INFINITY, 10, 100, 0, 3), false);
  assertEquals(killerContinues(Number.NaN, 10, 100, 0, 3), false);
});

Deno.test("killerContinues: past the planned time it goes on while short of notes told done, inside the cap", () => {
  // Kills made, notes short: on, however late, until the cap.
  assertEquals(killerContinues(50, 10, 100, 3, 3, 99, 100), true);
  assertEquals(killerContinues(50, 10, 100, 3, 3, 100, 100), false);
  assertEquals(killerContinues(100, 10, 100, 3, 3, 0, 100), false, "the cap ends it");
  // With no minimum of notes it is as before.
  assertEquals(killerContinues(50, 10, 100, 3, 3), false);
  // A count that is not a number never reads as enough.
  assertEquals(killerContinues(50, 10, 100, 3, 3, Number.NaN, 100), true);
  assertEquals(killerContinues(Number.NaN, 10, 100, 3, 3, Number.NaN, 100), false);
});

Deno.test("restartsContinue: while the killer runs, then only while short of the minimum, inside the cap", () => {
  // The killer running always goes on, inside the cap.
  assertEquals(restartsContinue(true, 0, 100, 0, 3), true);
  assertEquals(restartsContinue(true, 50, 100, 9, 3), true);
  // After it, restarts are made until the minimum is.
  assertEquals(restartsContinue(false, 50, 100, 2, 3), true);
  assertEquals(restartsContinue(false, 50, 100, 3, 3), false);
  assertEquals(restartsContinue(false, 50, 100, 0), false);
  // The cap ends the run whatever the count.
  assertEquals(restartsContinue(false, 100, 100, 0, 3), false);
  assertEquals(restartsContinue(true, 100, 100, 0, 3), false);
  assertEquals(restartsContinue(false, Number.POSITIVE_INFINITY, 100, 0, 3), false);
  assertEquals(restartsContinue(false, Number.NaN, 100, 0, 3), false);
});

Deno.test("setupStep: a step refused as a vault restart is made again, anything else is not", async () => {
  // Refused twice by a restart, then answered.
  let tries = 0;
  const answer = await setupStep(() => {
    tries += 1;
    return tries < 3 ? Promise.reject(new VaultRestarted()) : Promise.resolve("made");
  });
  assertEquals([answer, tries], ["made", 3]);
  // Any other refusal goes to the caller at once.
  let others = 0;
  await assertRejects(
    () =>
      setupStep(() => {
        others += 1;
        return Promise.reject(new Error("the disk is full"));
      }),
    Error,
    "the disk is full",
  );
  assertEquals(others, 1);
  // A worker that keeps restarting is given up on after the attempts allowed.
  let restarts = 0;
  await assertRejects(
    () =>
      setupStep(() => {
        restarts += 1;
        return Promise.reject(new VaultRestarted());
      }, 4),
    VaultRestarted,
  );
  assertEquals(restarts, 4);
  // One attempt, or a nonsense count, still makes the step once.
  for (const attempts of [1, 0, -1, Number.NaN]) {
    let made = 0;
    await assertRejects(() =>
      setupStep(() => {
        made += 1;
        return Promise.reject(new VaultRestarted());
      }, attempts)
    );
    assertEquals(made, 1, `attempts ${attempts}`);
  }
});

Deno.test("chaos: the vault worker also restarted at random, as the supervisor would, loses nothing acknowledged (#1237)", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-chaos-" }));
  try {
    const report = await runChaos(root, SUPERVISED_RUN);
    assertEquals(report.missing, []);
    assertEquals(report.disagreements, []);
    assert(report.kills.vault >= 3, JSON.stringify(report.kills));
    assert(report.acknowledged >= 100, `only ${report.acknowledged} notes were acknowledged`);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("process chaos: sessions crash, hang and quit at random; Windows' restarts never loop (#1276)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-process-chaos-" });
  try {
    let restarts = 0;
    let loops = 0;
    // Three seeds, a simulated working day each.
    for (const seed of [1276, 7, 20261030]) {
      const report = runProcessChaos(folder, seed);
      assertEquals(report.problems, [], `seed ${seed}`);
      assert(report.sessions >= 20, `seed ${seed}: only ${report.sessions} sessions`);
      restarts += report.restarts;
      loops += report.loops;
    }
    assert(restarts >= 5, `only ${restarts} restarts by Windows`);
    assert(loops >= 1, "no restart loop was ever refused");
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("page chaos: a page broken over and over, the watchdog never loops, every hang answered", async () => {
  for (const seed of [1275, 2026, 7]) {
    const report = await runPageChaos({ seed, seconds: 3_600 });
    assertEquals(report.problems, [], `seed ${seed}`);
    assert(report.hangs > 5, `seed ${seed}: only ${report.hangs} hangs`);
    assert(report.reloads > 5, `seed ${seed}: only ${report.reloads} reloads`);
    assert(report.stops > 0, `seed ${seed}: the reloads never had to stop`);
    assert(
      report.logged > 0 && report.logged <= MAX_CRASH_ENTRIES,
      `seed ${seed}: ${report.logged}`,
    );
  }
});
