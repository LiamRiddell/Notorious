/**
 * The core's replay service on its own (replayService.ts, #339): the history worker starts the
 * first time a replay opens and stops when the last one closes, frames go out as notices and a
 * superseded seek sends none, replays past the limit, unknown or prototype-named replays are
 * refused by name, an unused replay closes itself, and a worker that stops takes its replays
 * with it and says so.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument, writerTagText } from "@notorious/model";
import { IOError } from "@notorious/validation/errors";
import { MAX_REPLAY_SESSIONS, ProtocolError, type WorkerChannel } from "@notorious/protocol";
import {
  HISTORY_LINGER_MS,
  HISTORY_THREAD,
  type ReplayNotice,
  ReplayRefusal,
  ReplayService,
  type ReplayServiceOptions,
} from "../src/replayService.ts";
import { startThread } from "../src/threads.ts";
import { FakeClock } from "./fakeClock.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const VAULT = "01JB8Q0000000000000000VAVT";
const OTHER_VAULT = "01JB8Q0000000000000000XYZ0";

/**
 * A board history of `notes` changes, one note added in each.
 */
/**
 * A board's history as the vault answers it, with no archive.
 */
function copy(state: Uint8Array): { state: Uint8Array; archive: [] } {
  return { state, archive: [] };
}

function history(notes: number): Uint8Array {
  const board = Board.create();
  for (let index = 0; index < notes; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 10, h: 10, text: "1" });
    board.commit(`add ${index}`);
  }
  return board.document.exportSnapshot();
}

/**
 * A service, its notices and the channels it started, closed after `run`.
 */
async function withService(
  run: (
    service: ReplayService,
    notices: ReplayNotice[],
    channels: WorkerChannel[],
  ) => Promise<void>,
  options: Partial<ReplayServiceOptions> = {},
): Promise<void> {
  const notices: ReplayNotice[] = [];
  const channels: WorkerChannel[] = [];
  const service = new ReplayService({
    notify: (notice) => notices.push(notice),
    startWorker: async () => {
      const channel = (await startThread(HISTORY_THREAD, { vault: ".", searchIndex: "." }))
        .channel;
      channels.push(channel);
      return channel;
    },
    lingerMs: 0,
    ...options,
  });
  try {
    await run(service, notices, channels);
  } finally {
    await service.closeAll();
  }
}

Deno.test("replay service: the worker starts on the first replay and stops after the last", async () => {
  await withService(async (service, notices, channels) => {
    assertEquals(service.running, false, "nothing starts until a replay is asked for");
    // Open, scrub once, then read the timeline and compare, as a page would.
    const opened = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(5))));
    assertEquals([opened.board, opened.changes], [BOARD, 6]);
    assertEquals(service.snapshot(opened.session), opened);
    assertEquals(service.running, true);
    await service.seek(opened.session, { index: 5 }, false);
    const frame = notices.find((notice) => notice.type === "replay.frame");
    assert(frame?.type === "replay.frame");
    assertEquals([frame.frame.session, frame.frame.full, frame.frame.blocks.length], [
      opened.session,
      true,
      5,
    ]);
    assert(!("id" in frame.frame) && !("type" in frame.frame), "the worker's request id stays");
    const page = await service.timeline(opened.session, 0, 3, null);
    assertEquals([page.total, page.entries.length], [6, 3]);
    const compared = await service.compare(opened.session, { index: -1 }, { index: 5 });
    assertEquals(compared.added.length, 5);
    // Closing tells the topic, stops the worker, and a second close does nothing.
    await service.close(opened.session);
    assertEquals(notices.at(-1), {
      type: "replay.closed",
      session: opened.session,
      reason: "asked",
    });
    assertEquals([service.size, service.running], [0, false]);
    await service.close(opened.session);
    assertEquals(notices.filter((notice) => notice.type === "replay.closed").length, 1);
    assertEquals(channels.length, 1);
  });
});

Deno.test("replay service: replays past the limit are refused, even opened all at once", async () => {
  await withService(async (service) => {
    const bytes = history(2);
    // Twice the limit at once: the slots are counted as each opening starts, not as it ends.
    const results = await Promise.allSettled(
      Array.from(
        { length: MAX_REPLAY_SESSIONS * 2 },
        () => service.open(BOARD, VAULT, () => Promise.resolve(copy(bytes))),
      ),
    );
    const refused = results.filter((result) => result.status === "rejected");
    assertEquals(service.size, MAX_REPLAY_SESSIONS);
    assertEquals(refused.length, MAX_REPLAY_SESSIONS);
    for (const result of refused) {
      assert(result.status === "rejected" && result.reason instanceof ReplayRefusal);
      assertEquals(result.reason.reason, "refused");
      assert(result.reason.message.includes(`at most ${MAX_REPLAY_SESSIONS}`));
    }
  });
});

Deno.test("replay service: security: unknown and prototype-named replays are refused by name", async () => {
  await withService(async (service) => {
    const opened = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
    await expectPrototypeUntouched(async () => {
      for (const word of [...PROTOTYPE_WORDS, "", "not-open"]) {
        assertEquals(service.snapshot(word), null);
        const error = await assertRejects(
          () => service.seek(word, { index: 0 }, false),
          ReplayRefusal,
        );
        assertEquals(error.message, "that replay is not open");
        await assertRejects(() => service.timeline(word, 0, 1, null), ReplayRefusal);
        await assertRejects(() => service.compare(word, { index: 0 }, { index: 0 }), ReplayRefusal);
        await service.close(word);
      }
    });
    assertEquals(service.size, 1, "closing a name that is not open leaves the others");
    assert(service.snapshot(opened.session) !== null);
  });
});

Deno.test("replay service: a history the worker cannot read is refused and frees its slot", async () => {
  await withService(async (service) => {
    const error = await assertRejects(
      () => service.open(BOARD, VAULT, () => Promise.resolve(copy(new Uint8Array([1, 2, 3])))),
      ReplayRefusal,
    );
    assertEquals(error.reason, "refused");
    // The vault failing to read the board refuses with its own reason and opens nothing.
    await assertRejects(
      () => service.open(BOARD, VAULT, () => Promise.reject(new Error("no board here"))),
      Error,
      "no board here",
    );
    assertEquals([service.size, service.running], [0, false]);
    const opened = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
    assertEquals(opened.changes, 2);
  });
});

Deno.test("replay service: a thousand seeks at once are all answered and the last one's frame is drawn", async () => {
  await withService(async (service, notices) => {
    const opened = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(30))));
    const started = performance.now();
    await Promise.all(
      Array.from(
        { length: 1_000 },
        (_unused, index) => service.seek(opened.session, { index: index % 31 }, false),
      ),
    );
    const elapsed = performance.now() - started;
    // How many seeks the worker folds together depends on how its turns fall, which the host's
    // own test pins down; here every seek is answered, frames stay in order, and the last
    // frame sent is the last seek's.
    const frames = notices.flatMap((notice) =>
      notice.type === "replay.frame" ? [notice.frame] : []
    );
    assert(frames.length >= 1 && frames.length <= 1_000, `${frames.length} frames`);
    assert(
      frames.every((frame, index) => index === 0 || frame.seq > (frames[index - 1]?.seq ?? 0)),
    );
    assertEquals(frames.at(-1)?.index, 999 % 31, "the last seek's frame is the last sent");
    assertFasterThan(elapsed, 10_000, `a thousand seeks took ${Math.round(elapsed)} ms`);
  });
});

/**
 * Waits for `done` to hold, a few milliseconds at a time for up to ten seconds: for work the
 * service finishes on its own (a close telling the worker), never for a time to pass.
 */
async function until(done: () => boolean): Promise<boolean> {
  for (let tries = 0; tries < 2_000 && !done(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return done();
}

Deno.test("replay service: an unused replay closes itself and says why", async () => {
  // The idle wait runs on a clock the test moves on, so machine load never closes one early.
  const clock = new FakeClock();
  await withService(async (service, notices) => {
    const opened = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
    const kept = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
    // Using a replay starts its wait again: each use comes 30 ms after the last, inside its 60.
    for (let step = 0; step < 4; step++) {
      clock.advance(30);
      await service.timeline(kept.session, 0, 1, null);
    }
    // The other one sat unused for 120 ms and closed when its 60 ran out.
    assert(await until(() => service.snapshot(opened.session) === null), "the unused one closed");
    assert(service.snapshot(kept.session) !== null);
    assert(
      notices.some((notice) =>
        notice.type === "replay.closed" && notice.session === opened.session &&
        notice.reason === "idle"
      ),
    );
    // The kept one closes once it too sits unused for 60 ms, and the worker stops with it.
    clock.advance(59);
    assert(service.snapshot(kept.session) !== null, "not before its wait runs out");
    clock.advance(1);
    assert(
      await until(() => service.size === 0 && !service.running),
      "the worker stops with the last",
    );
    assertEquals(clock.waiting, 0, "no wait is left behind");
  }, { idleMs: 60, clock });
});

Deno.test("replay service: closing a vault closes only that vault's replays", async () => {
  await withService(async (service, notices) => {
    const mine = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
    const theirs = await service.open(BOARD, OTHER_VAULT, () => Promise.resolve(copy(history(1))));
    await service.closeVault(VAULT);
    assertEquals(service.snapshot(mine.session), null);
    assert(service.snapshot(theirs.session) !== null);
    assertEquals(notices.at(-1), {
      type: "replay.closed",
      session: mine.session,
      reason: "vault_closed",
    });
  });
});

Deno.test("replay service: a worker that stops takes its replays with it and the next one starts afresh", async () => {
  await withService(async (service, notices, channels) => {
    const first = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
    const second = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
    // The worker's channel fails as it does when the thread dies.
    channels[0]?.close();
    const error = await assertRejects(
      () => service.seek(first.session, { index: 0 }, false),
      ReplayRefusal,
    );
    assertEquals(error.reason, "unavailable");
    const reasons = notices.flatMap((notice) =>
      notice.type === "replay.closed" ? [notice.reason] : []
    );
    assertEquals(reasons, ["worker_stopped", "worker_stopped"]);
    assertEquals([service.snapshot(second.session), service.running], [null, false]);
    const again = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(2))));
    assertEquals([again.changes, channels.length], [3, 2]);
  });
});

Deno.test("replay service: nothing opens once it is closed, even a worker still starting", async () => {
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  const notices: ReplayNotice[] = [];
  const started: WorkerChannel[] = [];
  let asked = false;
  const service = new ReplayService({
    notify: (notice) => notices.push(notice),
    startWorker: async () => {
      asked = true;
      await gate;
      const channel = (await startThread(HISTORY_THREAD, { vault: ".", searchIndex: "." }))
        .channel;
      started.push(channel);
      return channel;
    },
  });
  const opening = service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1))));
  // The service closes once the history is read and the worker is starting.
  assert(await until(() => asked), "the worker was asked for");
  await service.closeAll();
  release();
  const error = await assertRejects(() => opening, ReplayRefusal);
  assertEquals(error.reason, "closed");
  await assertRejects(() => service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1)))));
  assertEquals([service.size, service.running], [0, false]);
  // The worker that finished starting late was stopped rather than left running.
  await assertRejects(() => started[0]?.ping(100) ?? Promise.reject(new Error()), ProtocolError);
});

Deno.test("replay service: the worker stays up after the last replay, then stops (ADR-0143)", async () => {
  const clock = new FakeClock();
  await withService(async (service, _notices, channels) => {
    const state = history(5);
    const first = await service.open(BOARD, VAULT, () => Promise.resolve(copy(state)));
    await service.close(first.session);
    assertEquals([service.size, service.running], [0, true], "kept for the next replay");
    // A replay opened while it waits uses the same worker, and the wait starts again after it.
    clock.advance(HISTORY_LINGER_MS - 1);
    const second = await service.open(BOARD, VAULT, () => Promise.resolve(copy(state)));
    assertEquals(channels.length, 1, "one worker for both");
    clock.advance(HISTORY_LINGER_MS);
    assertEquals(service.running, true, "never stopped under an open replay");
    await service.close(second.session);
    clock.advance(HISTORY_LINGER_MS - 1);
    assertEquals(service.running, true);
    clock.advance(1);
    assertEquals(service.running, false, "stopped once the wait is over");
    assertEquals(clock.waiting, 0, "no wait left behind");
  }, { clock, lingerMs: HISTORY_LINGER_MS });
});

Deno.test("replay service: closing a vault stops the worker at once, and closing all leaves no wait", async () => {
  const clock = new FakeClock();
  await withService(async (service) => {
    const opened = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(2))));
    await service.closeVault(VAULT);
    assertEquals([service.size, service.running], [0, false], "a closed vault's history goes");
    const again = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(2))));
    await service.close(again.session);
    assertEquals(service.running, true);
    await service.closeAll();
    assertEquals([service.running, clock.waiting], [false, 0]);
    assert(opened.session !== again.session);
  }, { clock, lingerMs: HISTORY_LINGER_MS });
});

Deno.test("replay service: a replay reopened while the worker waits reads the same history", async () => {
  const clock = new FakeClock();
  await withService(async (service) => {
    // A board with four changes, opened and closed so the lingering worker keeps what it read.
    const board = Board.create();
    for (let index = 0; index < 4; index++) {
      board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 10, h: 10 });
      board.commit(`add ${index}`);
    }
    const first = await service.open(
      BOARD,
      VAULT,
      () => Promise.resolve(copy(board.document.exportSnapshot())),
    );
    await service.close(first.session);
    // One more change, then the same board opened again: the timeline holds every change.
    board.moveBlock("n0", 50, 50);
    board.commit("move n0");
    const second = await service.open(
      BOARD,
      VAULT,
      () => Promise.resolve(copy(board.document.exportSnapshot())),
    );
    assertEquals(second.changes, first.changes + 1);
    const page = await service.timeline(second.session, 0, 100, null);
    assertEquals(page.total, second.changes);
    assertEquals(page.entries.at(-1)?.note ?? null, null, "a plain commit message has no note");
  }, { clock, lingerMs: HISTORY_LINGER_MS });
});

/**
 * A read of a board's history that waits until the test answers it, as a vault worker reading
 * a large board does: `answer` hands it the bytes, `fail` makes it fail.
 */
interface HeldRead {
  readonly read: () => Promise<{ state: Uint8Array; archive: [] }>;
  readonly answer: (state: Uint8Array) => void;
  readonly fail: (error: Error) => void;
}

/**
 * A read held until the test answers it.
 */
function heldRead(): HeldRead {
  let answer: (state: Uint8Array) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const waiting = new Promise<Uint8Array>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { read: async () => copy(await waiting), answer, fail };
}

/**
 * What an open came to: its session when it opened, or the refusal's code and message.
 */
async function outcomeOf(
  opening: Promise<{ session: string }>,
): Promise<{ opened: string } | { code: string; message: string }> {
  try {
    return { opened: (await opening).session };
  } catch (error) {
    assert(error instanceof ReplayRefusal, `a readable refusal, not ${error}`);
    return { code: error.reason, message: error.message };
  }
}

/**
 * The refusal an open waiting on a vault that closed gets (#838).
 */
const VAULT_CLOSED = { code: "closed", message: "the vault closed while the replay was opening" };

Deno.test("replay service: a replay still opening when its vault closes is refused, not left open (#838)", async () => {
  const clock = new FakeClock();
  await withService(async (service, notices, channels) => {
    const held = heldRead();
    const opening = outcomeOf(service.open(BOARD, VAULT, held.read));
    // The vault closes while its board's history is still being read.
    await service.closeVault(VAULT);
    held.answer(history(3));
    assertEquals(await opening, VAULT_CLOSED);
    // Nothing reached the worker: it never started, no topic was told, and no wait is left.
    assertEquals([service.size, service.running, channels.length], [0, false, 0]);
    assertEquals(notices, []);
    assertEquals(clock.waiting, 0);
  }, { clock, lingerMs: HISTORY_LINGER_MS });
});

Deno.test("replay service: a vault closing while the worker opens its replay closes it as vault_closed (#838)", async () => {
  const clock = new FakeClock();
  let onSession = () => {};
  await withService(async (service, notices, channels) => {
    // The vault closes just as the worker is asked to open the replay, so the worker answers it.
    onSession = () => void service.closeVault(VAULT);
    const outcome = await outcomeOf(
      service.open(BOARD, VAULT, () => Promise.resolve(copy(history(2)))),
    );
    assertEquals(outcome, VAULT_CLOSED);
    const closed = notices.filter((notice) => notice.type === "replay.closed");
    assertEquals(closed.map((notice) => notice.type === "replay.closed" && notice.reason), [
      "vault_closed",
    ]);
    assertEquals(service.size, 0);
    // The history the worker kept for the closed vault (ADR-0143) goes with it, with no wait.
    assertEquals([service.running, clock.waiting, channels.length], [false, 0, 1]);
    // The vault opened again replays as before, on a fresh worker.
    onSession = () => {};
    const again = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(2))));
    assertEquals([again.changes, channels.length, service.size], [3, 2, 1]);
  }, {
    clock,
    lingerMs: HISTORY_LINGER_MS,
    newSession: () => {
      onSession();
      return crypto.randomUUID();
    },
  });
});

Deno.test("replay service: adversarial: opens across two vaults in flight, one vault closing", async () => {
  const clock = new FakeClock();
  await withService(async (service, notices) => {
    const mine = [heldRead(), heldRead(), heldRead()];
    const theirs = [heldRead(), heldRead()];
    const opening = [
      ...mine.map((held) => outcomeOf(service.open(BOARD, VAULT, held.read))),
      ...theirs.map((held) => outcomeOf(service.open(BOARD, OTHER_VAULT, held.read))),
    ];
    await service.closeVault(VAULT);
    // The reads answer out of order, the other vault's first.
    for (const held of [...theirs, ...mine].reverse()) held.answer(history(2));
    const outcomes = await Promise.all(opening);
    assertEquals(outcomes.slice(0, 3), [VAULT_CLOSED, VAULT_CLOSED, VAULT_CLOSED]);
    const opened = outcomes.slice(3).flatMap((outcome) =>
      "opened" in outcome ? [outcome.opened] : []
    );
    assertEquals([opened.length, service.size], [2, 2]);
    // The other vault's replays work, and closing this vault again touches neither.
    for (const session of opened) await service.seek(session, { index: 1 }, false);
    await service.closeVault(VAULT);
    assertEquals(service.size, 2);
    assertEquals(notices.filter((notice) => notice.type === "replay.closed"), []);
    assertEquals(service.running, true, "the other vault's replays keep the worker");
  }, { clock, lingerMs: HISTORY_LINGER_MS });
});

Deno.test("replay service: adversarial: a vault closed during an open and opened again replays", async () => {
  await withService(async (service) => {
    const held = heldRead();
    const first = outcomeOf(service.open(BOARD, VAULT, held.read));
    await service.closeVault(VAULT);
    // The vault opened again: a replay asked for now is the new vault's, and opens.
    const second = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(4))));
    held.answer(history(2));
    assertEquals(await first, VAULT_CLOSED);
    assertEquals([service.size, service.snapshot(second.session)], [1, second]);
    await service.seek(second.session, { index: 3 }, false);
    // A second close of the vault closes the new replay as any other.
    await service.closeVault(VAULT);
    assertEquals([service.size, service.running], [0, false]);
  });
});

Deno.test("replay service: adversarial: closing everything during an open refuses it as closing", async () => {
  let onSession = () => {};
  await withService(async (service, notices) => {
    // While the history is read.
    const held = heldRead();
    const reading = outcomeOf(service.open(BOARD, VAULT, held.read));
    await service.closeAll();
    held.answer(history(1));
    assertEquals(await reading, { code: "closed", message: "the core is closing" });
    assertEquals([service.size, service.running, notices.length], [0, false, 0]);
  });
  await withService(async (service, notices) => {
    // While the worker opens the replay: closing stops the worker under the request, and the
    // open says the core is closing rather than that the replay closed.
    onSession = () => void service.closeAll();
    const outcome = await outcomeOf(
      service.open(BOARD, VAULT, () => Promise.resolve(copy(history(1)))),
    );
    assertEquals(outcome, { code: "closed", message: "the core is closing" });
    assertEquals([service.size, service.running, notices.length], [0, false, 0]);
  }, {
    newSession: () => {
      onSession();
      return crypto.randomUUID();
    },
  });
});

Deno.test("replay service: a read that fails or never ends as its vault closes is refused as closed", async () => {
  await withService(async (service) => {
    // A read the closing vault's worker cuts short later says the vault closed.
    const cut = heldRead();
    const opening = outcomeOf(service.open(BOARD, VAULT, cut.read));
    await service.closeVault(VAULT);
    assertEquals(await opening, VAULT_CLOSED, "refused without waiting for the read");
    cut.fail(new Error("the vault worker stopped"));
    // A read that never ends is not waited for once its vault, or the service, closes.
    const endless = () => new Promise<never>(() => {});
    const stuck = outcomeOf(service.open(BOARD, VAULT, endless));
    await service.closeVault(VAULT);
    assertEquals(await stuck, VAULT_CLOSED);
    // A read that fails with its vault open fails as it did.
    const failed = heldRead();
    const failing = service.open(BOARD, VAULT, failed.read);
    failed.fail(new Error("no such board"));
    await assertRejects(() => failing, Error, "no such board");
    assertEquals([service.size, service.running], [0, false]);
    const stuckAtClose = outcomeOf(service.open(BOARD, VAULT, endless));
    await service.closeAll();
    assertEquals(await stuckAtClose, { code: "closed", message: "the core is closing" });
  });
});

Deno.test("replay service: boundary: opens refused as their vault closed free their slots", async () => {
  await withService(async (service) => {
    const held = Array.from({ length: MAX_REPLAY_SESSIONS }, () => heldRead());
    const opening = held.map((read) => outcomeOf(service.open(BOARD, VAULT, read.read)));
    // Every slot is taken by an open in flight, so one more is refused by the limit.
    const extra = await outcomeOf(
      service.open(BOARD, OTHER_VAULT, held[0]?.read ?? heldRead().read),
    );
    assertEquals("code" in extra && extra.code, "refused");
    await service.closeVault(VAULT);
    for (const read of held) read.answer(history(1));
    for (const outcome of await Promise.all(opening)) {
      assertEquals(outcome, VAULT_CLOSED);
    }
    // All the slots are free again.
    const bytes = history(1);
    const reopened = await Promise.all(
      held.map(() => service.open(BOARD, OTHER_VAULT, () => Promise.resolve(copy(bytes)))),
    );
    assertEquals([reopened.length, service.size], [MAX_REPLAY_SESSIONS, MAX_REPLAY_SESSIONS]);
  });
});

Deno.test("replay service: security: closing a prototype-named or other vault leaves opens alone", async () => {
  await withService(async (service) => {
    await expectPrototypeUntouched(async () => {
      const mine = heldRead();
      const hostile = heldRead();
      const opening = outcomeOf(service.open(BOARD, VAULT, mine.read));
      const hostileOpening = outcomeOf(service.open(BOARD, "__proto__", hostile.read));
      // Closing vaults by every prototype name but the open's own, by empty and other ids.
      for (const word of [...PROTOTYPE_WORDS, "", OTHER_VAULT, VAULT.toLowerCase()]) {
        if (word !== "__proto__") await service.closeVault(word);
      }
      mine.answer(history(1));
      assert("opened" in await opening, "an unrelated close leaves the open alone");
      // A vault named __proto__ closes like any other, and only its own open is refused.
      await service.closeVault("__proto__");
      hostile.answer(history(1));
      assertEquals(await hostileOpening, VAULT_CLOSED);
      assertEquals(service.size, 1);
    });
  });
});

Deno.test("replay service: a discard plan whose vault closes while it reads is refused as closed", async () => {
  await withService(async (service) => {
    let answer: (state: Uint8Array) => void = () => {};
    const waiting = new Promise<Uint8Array>((resolve) => (answer = resolve));
    // The refusal is caught as it comes, since it comes before the test reads it.
    const planning = service.discardPlan(BOARD, VAULT, () => waiting, "01JB8Q000000000000000THRD0")
      .then(() => null, (error: unknown) => error);
    await service.closeVault(VAULT);
    answer(history(2));
    const error = await planning;
    assert(error instanceof ReplayRefusal, `a readable refusal, not ${error}`);
    assertEquals([error.reason, error.message], [VAULT_CLOSED.code, VAULT_CLOSED.message]);
    assertEquals([service.size, service.running], [0, false]);
  });
});

/**
 * A history whose changes two devices made: the laptop adds `n0`, then the phone adds `n1`, each
 * under a peer tagged with its replica (ADR-0404 §4).
 */
function twoDevices(laptop: string, phone: string): Uint8Array {
  const first = Board.create(CrdtDocument.create(laptop));
  first.addBlock({ id: "n0", kind: "note", x: 0, y: 0, w: 10, h: 10, text: "1" });
  first.commit("laptop");
  const document = CrdtDocument.create(phone);
  document.import(first.document.exportSnapshot());
  const second = Board.open(document);
  second.addBlock({ id: "n1", kind: "note", x: 1, y: 0, w: 10, h: 10, text: "1" });
  second.commit("phone");
  return second.document.exportSnapshot();
}

Deno.test("replay service: each change names the device that signed it, as the vault's ledger says", async () => {
  const laptop = "01JB8Q00000000000000000AAA";
  const phone = "01JB8Q00000000000000000BBB";
  const asked: string[] = [];
  await withService(async (service) => {
    const opened = await service.open(
      BOARD,
      VAULT,
      () => Promise.resolve(copy(twoDevices(laptop, phone))),
    );
    const page = await service.timeline(opened.session, 0, 10, null);
    // The laptop made the board and its first note and is in the ledger by name; the phone's
    // peer names no device the ledger holds.
    assertEquals(page.entries.map((entry) => entry.device), [
      "Sam's laptop",
      "Sam's laptop",
      null,
    ]);
    assertEquals(page.entries.map((entry) => entry.thisDevice), [true, true, undefined]);
    assert(page.entries.every((entry) => !("writer" in entry)), "the page is not told the tag");
    assertEquals(asked, [VAULT]);
  }, {
    devicesOf: (vault) => {
      asked.push(vault);
      return Promise.resolve(
        new Map([[writerTagText(laptop), { name: "Sam's laptop", thisDevice: true }]]),
      );
    },
  });
});

Deno.test("replay service: a device with no name is told apart from this one and from an unknown one", async () => {
  const laptop = "01JB8Q00000000000000000AAA";
  const phone = "01JB8Q00000000000000000BBB";
  await withService(async (service) => {
    const opened = await service.open(
      BOARD,
      VAULT,
      () => Promise.resolve(copy(twoDevices(laptop, phone))),
    );
    const page = await service.timeline(opened.session, 0, 10, null);
    assertEquals(page.entries.map((entry) => [entry.device, entry.thisDevice]), [
      [null, true],
      [null, true],
      [null, false],
    ]);
  }, {
    devicesOf: () =>
      Promise.resolve(
        new Map([
          [writerTagText(laptop), { name: null, thisDevice: true }],
          [writerTagText(phone), { name: null, thisDevice: false }],
        ]),
      ),
  });
});

Deno.test("replay service: a ledger that cannot be read names no device, and the timeline is still shown", async () => {
  await withService(async (service) => {
    const opened = await service.open(BOARD, VAULT, () => Promise.resolve(copy(history(2))));
    const page = await service.timeline(opened.session, 0, 10, null);
    assertEquals(page.entries.length, 3);
    assert(page.entries.every((entry) => entry.device === null && !("thisDevice" in entry)));
  }, {
    devicesOf: () => Promise.reject(new IOError({ message: "the vault moved" })),
  });
});
