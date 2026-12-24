/**
 * @module
 * The time limit of a picture run (timeLimit.ts, ADR-0560): the option reads seconds or is refused,
 * a run past its deadline opens no more stories and names each one as not reached so the run fails,
 * and a run with no limit is untouched. Hostile: zero, negative, huge, fractional, look-alike
 * digits, empty and oversized text.
 */
import { assert, assertEquals } from "@std/assert";
import {
  clockExpired,
  MAX_TIME_LIMIT_SECONDS,
  parseTimeLimit,
  runClock,
  UNREACHED_PHASE,
  unreachedLine,
} from "../scripts/timeLimit.ts";
import { runOptions } from "../scripts/screenshotFiles.ts";

Deno.test("time limit: seconds are read, anything else is refused with words", () => {
  assertEquals(parseTimeLimit("1"), 1);
  assertEquals(parseTimeLimit("600"), 600);
  assertEquals(parseTimeLimit(String(MAX_TIME_LIMIT_SECONDS)), MAX_TIME_LIMIT_SECONDS);
  for (
    const bad of ["", "0", "3601", "-5", "1.5", "1e3", " 10", "１０", "ten", "9".repeat(5_000)]
  ) {
    assertEquals(typeof parseTimeLimit(bad), "string", bad.slice(0, 12));
  }
  // The limit is read from the command line, and never together with --update.
  assertEquals(runOptions(["--time-limit=90"]), {
    filters: [],
    update: false,
    headed: false,
    chunk: null,
    checkBuild: false,
    timeLimit: 90,
    includeHeld: false,
    failOnTiles: false,
    affected: null,
  });
  assertEquals(typeof runOptions(["--time-limit=0"]), "string");
  assertEquals(
    runOptions(["--time-limit=60", "--update"]),
    "--time-limit compares only; it cannot be used with --update",
  );
});

Deno.test("time limit: a run's clock runs out after its seconds on the reading it is given, and never without a limit", () => {
  let now = 1_000;
  const clock = runClock(2, () => now);
  assert(clock !== undefined);
  assertEquals(clock.deadline, 3_000);
  assert(!clockExpired(clock));
  now = 3_000;
  assert(!clockExpired(clock));
  now = 3_001;
  assert(clockExpired(clock));
  assertEquals(runClock(null), undefined);
  assert(!clockExpired(undefined));
  // The default reading is the monotonic clock, not the date.
  const real = runClock(1);
  assert(real !== undefined && !clockExpired(real));
  assert(real.deadline - performance.now() <= 1_000);
});

Deno.test("time limit: the line names how many stories were left, and says nothing when all were reached", () => {
  assertEquals(
    unreachedLine([UNREACHED_PHASE, "finished", UNREACHED_PHASE]),
    "2 pictures were not reached before the time limit; run them as a smaller chunk",
  );
  assertEquals(unreachedLine(["finished"]), undefined);
  assertEquals(unreachedLine([]), undefined);
});
