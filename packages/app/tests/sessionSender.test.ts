/**
 * @module
 * Tests for sending an edit's typing as it happens (../src/editing/sessionSender.ts): one
 * change at a time named with the session's group, a refusal that keeps the text and waits,
 * someone else's change laid in once the edit's own change has come back, and settling.
 */
import { assert, assertEquals } from "@std/assert";
import { ChangeSet } from "@codemirror/state";
import type { CommandCall } from "../src/edits.ts";
import {
  RETRY_MS,
  type RunOutcome,
  SEND_MS,
  type SendHost,
  SessionSender,
  UNREACHABLE,
} from "../src/editing/sessionSender.ts";
import { textCallInput } from "./textCalls.ts";

/**
 * A board for one sender: answers runs when told, keeps timers for the test to fire, and
 * applies what it is sent to its own title and text.
 */
function fakeBoard(title = "Trip", text = "Pack") {
  const board = { title, text, seq: 0 };
  const runs: {
    calls: readonly CommandCall[];
    group: string;
    answer: (outcome: RunOutcome) => void;
  }[] = [];
  const timers: { callback: () => void; ms: number }[] = [];
  const remote: string[] = [];
  const refused: string[] = [];
  const unsaved: boolean[] = [];
  const host: SendHost = {
    run: (calls, group) => new Promise((resolve) => runs.push({ calls, group, answer: resolve })),
    later: (callback, ms) => {
      const timer = { callback, ms };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer), 1);
    },
    seq: () => board.seq,
    values: () => ({ title: board.title, text: board.text }),
    remote: (field, changes) => void remote.push(`${field} ${changes?.length ?? "marks"}`),
    refused: (outcome) => void refused.push(outcome.message),
    unsaved: (waiting) => void unsaved.push(waiting),
  };
  /**
   * Applies the oldest run to the board and answers it done.
   */
  const accept = async () => {
    const run = runs.shift();
    assert(run !== undefined, "a run on its way");
    for (const call of run.calls) {
      const input = textCallInput(call);
      if (call.command === "board.block.rename") board.title = input.title ?? "";
      if (call.command === "board.text.insert") {
        board.text = board.text.slice(0, input.at) + (input.text ?? "") +
          board.text.slice(input.at);
      }
      if (call.command === "board.text.delete") {
        board.text = board.text.slice(0, input.at) +
          board.text.slice((input.at ?? 0) + (input.length ?? 0));
      }
    }
    board.seq++;
    run.answer({ ok: true, seq: board.seq });
    await Promise.resolve();
  };
  const fire = () => {
    for (const timer of timers.splice(0)) timer.callback();
  };
  return { board, runs, timers, remote, refused, unsaved, host, accept, fire };
}

/**
 * Typing `insert` at `at` into `text`.
 */
function typing(text: string, at: number, insert: string): ChangeSet {
  return ChangeSet.of([{ from: at, insert }], text.length);
}

Deno.test("session sender: typing waits SEND_MS, goes as one change of the group, one at a time", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["title", "text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " a"));
  sender.local("text", typing("Pack a", 6, " hat"));
  assertEquals([fake.timers.length, fake.timers[0]?.ms, fake.runs.length], [1, SEND_MS, 0]);
  fake.fire();
  assertEquals(fake.runs.map((run) => [run.group, run.calls.length]), [["e-1", 1]]);
  // Typing while the change is on its way waits for its answer, then goes at once.
  sender.local("text", typing("Pack a hat", 10, "!"));
  fake.fire();
  assertEquals(fake.runs.length, 1, "never two changes on their way");
  await fake.accept();
  assertEquals(fake.runs.length, 1, "the next change went as soon as the first came back");
  await fake.accept();
  assertEquals([fake.board.text, sender.dirty, sender.values()], ["Pack a hat!", false, {
    title: "Trip",
    text: "Pack a hat!",
  }]);
});

Deno.test("session sender: a refusal keeps the text, says so once and waits for the next key", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  fake.runs.shift()?.answer({ ok: false, code: "locked", message: "Sam has s1 locked" });
  await Promise.resolve();
  assertEquals([fake.refused, sender.current("text"), sender.dirty], [
    ["Sam has s1 locked"],
    "Pack mine",
    true,
  ]);
  assertEquals(fake.timers.length, 0, "nothing is sent again by itself");
  sender.local("text", typing("Pack mine", 9, "!"));
  fake.fire();
  await fake.accept();
  assertEquals(fake.board.text, "Pack mine!");
});

Deno.test("session sender: settling answers whether everything reached the board", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, fake.host);
  assertEquals(await sender.settle(), true, "nothing typed settles at once");
  sender.local("text", typing("Pack", 4, " x"));
  const saved = sender.settle();
  await fake.accept();
  assertEquals(await saved, true);
  sender.local("text", typing("Pack x", 6, " y"));
  const refused = sender.settle();
  fake.runs.shift()?.answer({ ok: false, code: "invalid", message: "no" });
  assertEquals(await refused, false);
  sender.close();
  assertEquals([await sender.settle(), fake.runs.length], [false, 0], "closed with typing unsent");
  sender.local("text", typing("Pack x y", 0, "z"));
  assertEquals(fake.timers.length, 0, "a closed sender sends nothing");
});

Deno.test("session sender: someone else's change is laid in once the edit's own change is back", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["title", "text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  await fake.accept();
  // A stale patch from before the edit's own change tells nothing.
  sender.patched(0);
  assertEquals(fake.remote, []);
  fake.board.text = "Theirs: " + fake.board.text;
  fake.board.title = "Trip 2";
  fake.board.seq++;
  sender.patched(fake.board.seq);
  assertEquals(fake.remote, ["title 4", "text 9"]);
  assertEquals(sender.values(), { title: "Trip 2", text: "Theirs: Pack mine" });
});

Deno.test("session sender: after the board's worker restarted, someone else's change is laid in (#812)", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["title", "text"], fake.board, {}, fake.host);
  fake.board.seq = 40;
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  await fake.accept();
  sender.patched(fake.board.seq);
  assertEquals(fake.board.seq, 41);
  // The worker restarts: the board is read afresh, its change numbers started again.
  fake.board.seq = 0;
  sender.loaded(0);
  assertEquals(fake.remote, [], "the board as read holds the edit's own change");
  // An agent renames the block, change 1 of the restarted board.
  fake.board.title = "Agent's title";
  fake.board.seq = 1;
  sender.patched(1);
  assertEquals(fake.remote, ["title 4"]);
  assertEquals(sender.values().title, "Agent's title");
  // The next key goes on top of the agent's title, never over it.
  sender.local("title", typing("Agent's title", 13, "!"));
  fake.fire();
  await fake.accept();
  assertEquals(fake.board.title, "Agent's title!");
});

Deno.test("session sender: a reload that did not restart the numbers changes nothing", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["title", "text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  await fake.accept();
  // A reload after missed events, at the same change or past it, is any patch: a stale one still
  // tells nothing, and a later one lays someone else's change in.
  fake.board.seq = 5;
  fake.board.title = "Trip 2";
  sender.loaded(5);
  assertEquals(fake.remote, ["title 4"]);
  sender.loaded(5);
  assertEquals(fake.remote, ["title 4"], "the same board read twice lays nothing in twice");
});

Deno.test("session sender: a reload while the edit's change is on its way waits for it", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["title", "text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  // The change is on its way when the board is read afresh at 0, holding someone else's title.
  fake.board.title = "Trip 2";
  sender.loaded(0);
  assertEquals(fake.remote, [], "nothing is compared while the edit's own change is unanswered");
  await fake.accept();
  sender.patched(fake.board.seq);
  assertEquals(sender.values(), { title: "Trip 2", text: "Pack mine" });
});

Deno.test("session sender: a draft opens dirty and is sent; a block gone sends nothing", async () => {
  const fake = fakeBoard();
  const drafted = new SessionSender(
    "s1",
    "e-1",
    ["text"],
    fake.board,
    { text: "Pack kept" },
    fake.host,
  );
  assertEquals(drafted.dirty, true);
  assertEquals(fake.timers.length, 1);
  fake.fire();
  await fake.accept();
  assertEquals(fake.board.text, "Pack kept");
  const gone = fakeBoard();
  gone.host.values = () => undefined;
  const lone = new SessionSender("s1", "e-1", ["text"], gone.board, {}, gone.host);
  lone.patched(5);
  assertEquals([gone.remote, lone.current("title")], [[], ""]);
});

/**
 * The run on its way answered as one the board was never reached for.
 */
async function lose(fake: ReturnType<typeof fakeBoard>): Promise<void> {
  fake.runs.shift()?.answer({ ok: false, code: UNREACHABLE, message: "the core is restarting" });
  await Promise.resolve();
}

Deno.test("session sender: with frames, typing goes once a frame, many keys in one change", async () => {
  const fake = fakeBoard();
  const frames: (() => void)[] = [];
  const host: SendHost = {
    ...fake.host,
    frame: (callback) => {
      frames.push(callback);
      return () => void frames.splice(frames.indexOf(callback), 1);
    },
  };
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, host);
  sender.local("text", typing("Pack", 4, " a"));
  sender.local("text", typing("Pack a", 6, "b"));
  sender.local("text", typing("Pack ab", 7, "c"));
  assertEquals([frames.length, fake.timers.length, fake.runs.length], [1, 0, 0]);
  frames.shift()?.();
  assertEquals(fake.runs.length, 1, "three keys, one change");
  await fake.accept();
  assertEquals(fake.board.text, "Pack abc");
});

Deno.test("session sender: a lost connection keeps the typing, says so once and sends it again", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  await lose(fake);
  assertEquals([fake.unsaved, fake.refused, sender.unreachable, sender.dirty], [
    [true],
    [],
    true,
    true,
  ]);
  // It is tried again after RETRY_MS, and typing meanwhile waits for that try.
  assertEquals(fake.timers.map((timer) => timer.ms), [RETRY_MS]);
  sender.local("text", typing("Pack mine", 9, "!"));
  assertEquals(fake.timers.length, 1);
  fake.fire();
  await lose(fake);
  assertEquals(fake.unsaved, [true], "said once while it waits");
  fake.fire();
  await fake.accept();
  assertEquals([fake.board.text, sender.unreachable, sender.dirty], ["Pack mine!", false, false]);
  assertEquals(fake.unsaved, [true, false]);
});

Deno.test("session sender: a patch after a lost connection sends what waited at once", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " kept"));
  fake.fire();
  await lose(fake);
  // The board was read again after its worker restarted: the patch shows it answers.
  sender.patched(fake.board.seq);
  assertEquals(fake.runs.length, 1);
  await fake.accept();
  assertEquals(fake.board.text, "Pack kept");
});

Deno.test("session sender: an edit ended while the board is unreachable saves once it is back", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " late"));
  const settled = sender.settle();
  await lose(fake);
  let answered: boolean | null = null;
  void settled.then((saved) => (answered = saved));
  await Promise.resolve();
  assertEquals(answered, null, "never given up on");
  fake.fire();
  await fake.accept();
  await Promise.resolve();
  assertEquals([answered, fake.board.text], [true, "Pack late"]);
});

Deno.test("session sender: a run that throws is a lost connection, never a refusal", async () => {
  const fake = fakeBoard();
  const host: SendHost = { ...fake.host, run: () => Promise.reject(new Error("closed")) };
  const sender = new SessionSender("s1", "e-1", ["text"], fake.board, {}, host);
  sender.local("text", typing("Pack", 4, "!"));
  fake.fire();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals([fake.unsaved, fake.refused, sender.current("text")], [[true], [], "Pack!"]);
});

Deno.test("session sender: two restarts in a row keep the edit's own text and lay in each change (#812)", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["title", "text"], fake.board, {}, fake.host);
  fake.board.seq = 40;
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  await fake.accept();
  for (const title of ["First", "Second"]) {
    fake.board.seq = 0;
    sender.loaded(0);
    fake.board.title = title;
    fake.board.seq = 1;
    sender.patched(1);
    assertEquals(sender.values().title, title);
    assertEquals(sender.values().text, "Pack mine", "the person's own words stay");
  }
});

Deno.test("session sender: a reload with hostile change numbers never throws and never hides the edit", async () => {
  const fake = fakeBoard();
  const sender = new SessionSender("s1", "e-1", ["title", "text"], fake.board, {}, fake.host);
  sender.local("text", typing("Pack", 4, " mine"));
  fake.fire();
  await fake.accept();
  for (const seq of [-1, 0, Number.MAX_SAFE_INTEGER, Number.NaN, Number.POSITIVE_INFINITY]) {
    sender.loaded(seq);
  }
  assertEquals(sender.values().text, "Pack mine");
  sender.close();
  sender.loaded(0);
  assertEquals(sender.values().text, "Pack mine", "a closed sender lays nothing in");
});
