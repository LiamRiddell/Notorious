/**
 * How long a toast stays (design specification §4.10.1, #1714): `duration-toast-hold`, twice that
 * with an action; a held timer stops and goes on keeping the time it has left, runs once, and
 * takes a hostile length as none; the whole stack holds and lets go every timer at once.
 */
import { assertEquals } from "@std/assert";
import { DURATION } from "@notorious/ui/motion";
import { HeldTimer, type HoldClock, holdFor, holdStack, startToastHold } from "../src/toastHold.ts";
import { exportToastHold, undoToastHold } from "../src/homeToastHold.ts";

/**
 * A clock a test moves by hand.
 */
function handClock(): HoldClock & { advance(milliseconds: number): void } {
  let now = 0;
  const due: { at: number; run: () => void; live: boolean }[] = [];
  return {
    now: () => now,
    later: (run, milliseconds) => {
      const entry = { at: now + milliseconds, run, live: true };
      due.push(entry);
      return () => {
        entry.live = false;
      };
    },
    advance(milliseconds) {
      now += milliseconds;
      for (const entry of due) {
        if (entry.live && entry.at <= now) {
          entry.live = false;
          entry.run();
        }
      }
    },
  };
}

Deno.test("toast hold: the token's hold, twice with an action", () => {
  assertEquals(holdFor(false), DURATION["duration-toast-hold"]);
  assertEquals(holdFor(true), DURATION["duration-toast-hold"] * 2);
});

Deno.test("toast hold: a paused timer keeps the time it has left, and runs once", () => {
  const clock = handClock();
  let runs = 0;
  const timer = new HeldTimer(1_000, () => runs++, false, clock);
  clock.advance(400);
  timer.pause();
  assertEquals(timer.left(), 600);
  clock.advance(5_000);
  assertEquals(runs, 0, "nothing runs while held");
  timer.resume();
  timer.resume();
  clock.advance(599);
  assertEquals(runs, 0);
  clock.advance(1);
  assertEquals(runs, 1);
  timer.resume();
  clock.advance(5_000);
  assertEquals(runs, 1, "once only");
});

Deno.test("toast hold: started paused, canceled, or given a hostile length", () => {
  const clock = handClock();
  let runs = 0;
  const held = new HeldTimer(100, () => runs++, true, clock);
  clock.advance(1_000);
  assertEquals(runs, 0, "a timer made while the stack is held waits");
  held.resume();
  clock.advance(100);
  assertEquals(runs, 1);
  const gone = new HeldTimer(100, () => runs++, false, clock);
  gone.cancel();
  gone.resume();
  clock.advance(1_000);
  assertEquals(runs, 1, "a canceled timer never runs");
  for (const length of [Number.NaN, -5, Number.NEGATIVE_INFINITY]) {
    const odd = new HeldTimer(length, () => runs++, false, clock);
    assertEquals(odd.left(), 0, String(length));
    clock.advance(0);
  }
  assertEquals(runs, 4, "a hostile length runs at once");
});

const HOLD = DURATION["duration-toast-hold"];

Deno.test("Home's export toast expires: the hold for a failure, twice it with Show in folder", () => {
  holdStack(false);
  for (
    const [exported, canShow, wanted] of [
      [{ failed: true }, true, HOLD],
      [{}, false, HOLD],
      [{}, true, HOLD * 2],
    ] as const
  ) {
    const clock = handClock();
    const { shown, withAction } = exportToastHold(exported, false, canShow);
    let cleared = 0;
    const stop = startToastHold(shown, withAction, () => cleared++, clock);
    clock.advance(wanted - 1);
    assertEquals(cleared, 0, "not before its time");
    clock.advance(1);
    assertEquals(cleared, 1, "it goes by itself");
    stop?.();
  }
  assertEquals(exportToastHold(null, false, true).shown, false);
});

Deno.test("Home's Undo toast stays twice the hold, and the held stack waits it out", () => {
  holdStack(false);
  const clock = handClock();
  const { shown, withAction } = undoToastHold(true, false);
  assertEquals(holdFor(withAction), holdFor(false) * 2);
  let cleared = 0;
  const stop = startToastHold(shown, withAction, () => cleared++, clock);
  clock.advance(holdFor(false) + 1);
  assertEquals(cleared, 0, "not at the plain hold");
  holdStack(true);
  clock.advance(HOLD * 10);
  assertEquals(cleared, 0, "not while the pointer holds the stack");
  holdStack(false);
  clock.advance(HOLD);
  assertEquals(cleared, 1, "once the stack lets go, after the time left");
  stop?.();
});

Deno.test("a dialog shelves the toast and its hold starts again from the full length", () => {
  holdStack(false);
  const clock = handClock();
  let cleared = 0;
  // Shown, then shelved after most of the hold: the first timer is stopped.
  const first = startToastHold(undoToastHold(true, false).shown, true, () => cleared++, clock);
  clock.advance(HOLD * 2 - 10);
  first?.();
  const shelved = undoToastHold(true, true);
  assertEquals(shelved.shown, false);
  assertEquals(
    startToastHold(shelved.shown, shelved.withAction, () => cleared++, clock),
    undefined,
  );
  clock.advance(HOLD * 5);
  assertEquals(cleared, 0, "nothing runs under the dialog");
  // The dialog closes: a new hold of the full length, not the 10 ms that were left.
  const again = startToastHold(undoToastHold(true, false).shown, true, () => cleared++, clock);
  clock.advance(HOLD * 2 - 1);
  assertEquals(cleared, 0);
  clock.advance(1);
  assertEquals(cleared, 1);
  again?.();
  assertEquals(undoToastHold(false, false).shown, false);
});
