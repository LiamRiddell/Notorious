/**
 * @module
 * One change kept until the board takes it (../src/editing/keptSend.ts, #1325, #1327): taken at
 * once, sent again every RETRY_MS while the board cannot be reached and at once when it is heard
 * from, refused with the board's words and Copy text, taken back by a new edit whatever the board
 * then answers, and a newer change to the same thing replacing an older one.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { CommandCall } from "../src/edits.ts";
import {
  KeptSend,
  type KeptSendHost,
  KeptSends,
  type KeptSendWords,
} from "../src/editing/keptSend.ts";
import { RETRY_MS, type RunOutcome, UNREACHABLE } from "../src/editing/sessionSender.ts";

const WORDS: KeptSendWords = {
  waiting: "waiting",
  saved: "saved",
  refused: (reason) => `refused: ${reason}`,
  copy: "Copy text",
};

const CALLS: CommandCall[] = [{ command: "board.connector.label", input: { id: "c1" } }];

/**
 * A host whose board answers each run as the test says, by hand: a run waits until answered.
 */
function host() {
  // What was run, said and copied, the runs waiting for an answer and the timers set.
  const runs: ((outcome: RunOutcome | Error) => void)[] = [];
  const said: { message: string; action: string | null }[] = [];
  const copied: string[] = [];
  const timers: { callback: () => void; ms: number }[] = [];
  const parts: KeptSendHost = {
    run: () =>
      new Promise<RunOutcome>((resolve, reject) => {
        runs.push((outcome) => outcome instanceof Error ? reject(outcome) : resolve(outcome));
      }),
    later: (callback, ms) => {
      const timer = { callback, ms };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer), 1);
    },
    say: (message, action) => {
      said.push({ message: messageText(message), action: action?.label ?? null });
      action?.run();
    },
    copy: (text) => void copied.push(text),
    refusal: (outcome) => outcome.code,
  };
  return {
    parts,
    runs,
    said,
    copied,
    timers,
    /**
     * Answers the oldest run waiting.
     */
    answer: async (outcome: RunOutcome | Error) => {
      runs.shift()?.(outcome);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

const UNREACHED: RunOutcome = { ok: false, code: UNREACHABLE, message: "core stopped" };

Deno.test("kept send: taken at once says nothing and is done", async () => {
  const board = host();
  const send = new KeptSend(board.parts, CALLS, "yes", WORDS);
  assertEquals([send.waiting, board.runs.length], [true, 1]);
  await board.answer({ ok: true, seq: 3 });
  assertEquals([await send.done, send.waiting, board.said], [true, false, []]);
});

Deno.test("kept send: unreachable, it waits, tries again every RETRY_MS, and says Saved", async () => {
  const board = host();
  const send = new KeptSend(board.parts, CALLS, "yes", WORDS);
  await board.answer(UNREACHED);
  assertEquals(board.said, [{ message: "waiting", action: "Copy text" }]);
  assertEquals([board.copied, board.timers.map((timer) => timer.ms)], [["yes"], [RETRY_MS]]);
  board.timers.splice(0).forEach((timer) => timer.callback());
  await board.answer(new Error("bridge closed"));
  assertEquals(board.said.length, 1, "said once, however long it waits");
  // Heard from, the board gets it now, not after the timer.
  send.retryNow();
  assertEquals([board.runs.length, board.timers.length], [1, 0]);
  send.retryNow();
  assertEquals(board.runs.length, 1, "never two on their way at once");
  await board.answer({ ok: true, seq: 9 });
  assertEquals([await send.done, board.said.at(-1)?.message], [true, "saved"]);
  send.retryNow();
  assertEquals(board.runs.length, 0, "a change taken is never sent again");
});

Deno.test("adversarial: kept send: a refusal says the board's words with Copy text, and stops", async () => {
  for (const code of ["locked", "locked_block", "missing", ...PROTOTYPE_WORDS]) {
    const board = host();
    const send = new KeptSend(board.parts, CALLS, "mine", WORDS);
    await board.answer({ ok: false, code, message: "no" });
    assertEquals(board.said, [{ message: `refused: ${code}`, action: "Copy text" }], code);
    assertEquals([await send.done, board.copied, board.timers.length], [false, ["mine"], 0]);
  }
});

Deno.test("kept send: taken back mid-send, the board's answer says nothing more", async () => {
  const outcomes: RunOutcome[] = [{ ok: true, seq: 1 }, UNREACHED, {
    ok: false,
    code: "x",
    message: "",
  }];
  for (const outcome of outcomes) {
    const board = host();
    const send = new KeptSend(board.parts, CALLS, "kept", WORDS);
    assertEquals(send.take(), "kept");
    assertEquals(send.take(), null, "taken once");
    await board.answer(outcome);
    assertEquals([board.said, board.timers.length, await send.done], [[], 0, false]);
  }
});

Deno.test("kept sends: a newer change replaces an older one; settled waits for all of them", async () => {
  const board = host();
  const kept = new KeptSends();
  const older = new KeptSend(board.parts, CALLS, "older", WORDS);
  kept.keep("c1", older);
  await board.answer(UNREACHED);
  const newer = new KeptSend(board.parts, CALLS, "newer", WORDS);
  kept.keep("c1", newer);
  assertEquals([older.waiting, board.timers.length], [false, 0], "the older stopped");
  let settled = false;
  void kept.settled().then(() => void (settled = true));
  await board.answer({ ok: true, seq: 2 });
  assert(settled);
  assertEquals(kept.take("c1"), null, "nothing left once taken");
  assertEquals(kept.take("__proto__"), null);
  kept.retryNow();
  assertEquals(board.runs.length, 0);
});
