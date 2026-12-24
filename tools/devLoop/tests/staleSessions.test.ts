import { assert, assertEquals, assertFalse } from "@std/assert";
import { ChangeStore } from "../../devFeedback/changeStore.ts";
import { StaleSessions } from "../staleSessions.ts";
import { WarmSessionPool } from "../warmSession.ts";
import { FakeSession } from "./fakeSession.ts";

import { removeWithRetry } from "#test-kit";
const RESULT = JSON.stringify({ type: "result", subtype: "success", result: "Done." });
const ID = "fb-abcdef12-0a1b2c";
const TREES = ["a", "b"].map((letter) => letter.repeat(40));

async function world() {
  const root = await Deno.makeTempDir({ prefix: "devloop-stale-" });
  const made: FakeSession[] = [];
  const pool = new WarmSessionPool({
    spawn: () => {
      const session = new FakeSession((_turn, self) => self.say(RESULT));
      made.push(session);
      return session;
    },
  });
  const changes = new ChangeStore(root);
  await changes.record(ID, {
    before: TREES[0] ?? "",
    after: TREES[1] ?? "",
    files: ["x.ts"],
    checks: "",
    checksPassed: true,
  });
  const turn = { prompt: "p", fullPrompt: "full" };
  await pool.run(ID, turn, { root: "." }, () => {}, new AbortController().signal);
  const stale = new StaleSessions(pool, changes);
  await stale.note(ID);
  return { root, pool, made, changes, stale };
}

Deno.test("stale sessions: a Revert or a Done ends the thread's session, and nothing else does", async () => {
  for (const kind of ["reverted", "committed"] as const) {
    const { root, pool, made, changes, stale } = await world();
    try {
      // Nothing happened: the session stays.
      assertFalse(await stale.check(ID));
      assert(pool.isWarm(ID));
      await changes.conclude(ID, kind, 1, ["x.ts"]);
      await stale.sweep();
      assertEquals(pool.size, 0);
      assertEquals(made[0]?.killed, 1);
      // A thread with no session is not an error.
      assertFalse(await stale.check(ID));
      await stale.sweep();
    } finally {
      pool.closeAll();
      await removeWithRetry(root);
    }
  }
});

Deno.test("stale sessions: an outcome already seen does not end the next session, a new one does", async () => {
  const { root, pool, changes, stale } = await world();
  try {
    await changes.conclude(ID, "reverted", 1, ["x.ts"]);
    await stale.check(ID);
    assertEquals(pool.size, 0);
    // The thread runs again and is noted after the run, with the revert already in the record.
    await pool.run(
      ID,
      { prompt: "p", fullPrompt: "f" },
      { root: "." },
      () => {},
      new AbortController().signal,
    );
    await stale.note(ID);
    assertFalse(await stale.check(ID));
    assert(pool.isWarm(ID));
  } finally {
    pool.closeAll();
    await removeWithRetry(root);
  }
});
