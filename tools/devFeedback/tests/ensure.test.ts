import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { ensureFeedback, ensureFeedbackSafely, feedbackIsOff } from "../ensure.ts";
import { FEEDBACK_SWITCH_VARIABLE } from "../marker.ts";
import { startFeedbackServer } from "../server.ts";

import { removeWithRetry } from "#test-kit";
Deno.test("ensure: a failure to start the tool is logged and the caller carries on without it", async () => {
  // Fault injection: the starter throws a typed error, a disk error and a non-error.
  for (
    const fault of [new Deno.errors.PermissionDenied("no"), new TypeError("bad"), "text", null]
  ) {
    const outcome = await ensureFeedbackSafely(() => Promise.reject(fault));
    assertEquals(outcome, null);
  }
});

Deno.test("ensure: a working starter's answer is passed through, and off means no tool", async () => {
  const endpoint = {
    origin: "http://127.0.0.1:4000",
    token: "a".repeat(64),
    stop: () => Promise.resolve(),
  };
  assertEquals(await ensureFeedbackSafely(() => Promise.resolve(endpoint)), endpoint);
  assertEquals(await ensureFeedbackSafely(() => Promise.resolve(null)), null);
  for (const off of ["off", "OFF", " 0 ", "false", "no"]) assert(feedbackIsOff(off));
  for (const on of [undefined, "", "on", "1", "yes"]) assert(!feedbackIsOff(on));
  assertEquals(await ensureFeedback("unused", "off"), null);
  assert(FEEDBACK_SWITCH_VARIABLE.length > 0);
});

Deno.test("ensure: a server another process runs is reused, and one in an unwritable place fails calmly", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-feedback-ensure-" });
  const root = join(base, ".feedback");
  const running = await startFeedbackServer({ root });
  try {
    const reused = await ensureFeedback(root, undefined);
    assertEquals(reused?.origin, running.url);
    await reused?.stop();
    // The folder is a file, so a server cannot be started there: the safe form answers null.
    const blocked = join(base, "blocked");
    await Deno.writeTextFile(blocked, "a file");
    assertEquals(
      await ensureFeedbackSafely(() => ensureFeedback(join(blocked, "inside"), undefined)),
      null,
    );
  } finally {
    await running.close();
    await removeWithRetry(base);
  }
});
