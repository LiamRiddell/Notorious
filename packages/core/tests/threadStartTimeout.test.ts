/**
 * How long a thread has to answer its first ping: the app's 30 seconds, and a longer time only a
 * test can ask for (`allowSlowThreadStart`), because the first run in a checkout compiles the
 * composed worker entries, which a built app does not pay. A thread that never answers still
 * fails by name when the time passes, and the setter refuses what is not a time.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import { ProtocolError } from "@notorious/protocol";
import {
  allowSlowThreadStart,
  startThread,
  TEST_THREAD_START_TIMEOUT_MS,
  THREAD_START_TIMEOUT_MS,
} from "../src/threads.ts";

const SILENT = new URL("./fixtures/silentWorker.ts", import.meta.url);

Deno.test("thread start time: the app's is 30 seconds and the test allowance is longer", () => {
  assertEquals(THREAD_START_TIMEOUT_MS, 30_000);
  assertEquals(TEST_THREAD_START_TIMEOUT_MS, 120_000);
  assert(TEST_THREAD_START_TIMEOUT_MS > THREAD_START_TIMEOUT_MS);
});

Deno.test("thread start time: a time that is not a whole number, or is under the app's, is refused", () => {
  for (const bad of [Number.NaN, Infinity, -1, 0, 29_999, 1.5, 30_000.5]) {
    assertThrows(() => allowSlowThreadStart(bad), ArgumentOutOfRangeError, "", String(bad));
  }
});

Deno.test("thread start time: a thread that never answers fails by name when the time given to startThread passes", async () => {
  const specification = {
    role: "solve" as const,
    module: SILENT,
    access: () => ({ read: [], write: [] }),
  };
  const error = await assertRejects(
    () => startThread(specification, { vault: ".", searchIndex: "." }, 300),
    ProtocolError,
  );
  assertEquals(error.reason, "timeout");
});
