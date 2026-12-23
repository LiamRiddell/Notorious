/**
 * @module
 * The painter of previews for boards nobody opens (#160, ADR-0280): when it paints and when it
 * waits (editing, the render window busy, battery saver, a window that shows the board), the order
 * and the limits (one at a time, a bounded session, three failures in a row), and the paths real
 * people take: a board that changes or is deleted while it is painted, a vault shown elsewhere, a
 * full disk, a render window that will not start, a flood of changes, a vault of thousands of
 * boards. The rules run on a fake clock and fake ports; no window is opened.
 */
import { assert, assertEquals } from "@std/assert";
import {
  type PaintedPreview,
  type PainterPause,
  type PainterTiming,
  PreviewPainter,
  type PreviewPainterPorts,
} from "../src/previewPainter.ts";

const VAULT = "V1";
const TIMING: Partial<PainterTiming> = {
  idleMs: 1_000,
  startDelayMs: 100,
  busyRetryMs: 500,
  powerRetryMs: 2_000,
  gapMs: 50,
  checkGapMs: 1,
  rescanMs: 10_000,
  maxAttempts: 5,
  maxFailures: 3,
  maxHints: 3,
};

const PICTURE: PaintedPreview = {
  png: new Uint8Array([1, 2, 3]),
  width: 64,
  height: 32,
  area: { x: 0, y: 0, w: 100, h: 50 },
};

/**
 * Ports over a fake clock: `advance` runs the timers that fall due, letting each step finish.
 */
class Harness {
  time = 1_000_000;
  readonly timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  boards: string[] = ["b1", "b2", "b3"];
  followed = new Set<string>();
  busy = false;
  stamps = new Map<string, string>();
  kept = new Map<string, string>();
  paintResult: (board: string) => PaintedPreview | "empty" | null = () => PICTURE;
  paintDelay: ((board: string) => void) | null = null;
  stampRead: ((board: string) => void) | null = null;
  saveResult = true;
  stampThrows = new Set<string>();
  readonly painted: string[] = [];
  readonly saved: string[] = [];
  readonly told: string[] = [];
  readonly painter: PreviewPainter;

  constructor(timing: Partial<PainterTiming> = {}) {
    // The ports read and change this harness: the clock, the boards and what was kept.
    const ports: PreviewPainterPorts = {
      now: () => this.time,
      later: (run, ms) => {
        const timer = { at: this.time + ms, run, live: true };
        this.timers.push(timer);
        return () => {
          timer.live = false;
        };
      },
      boards: (vault) => vault === VAULT ? this.boards : [],
      followed: (board) => this.followed.has(board),
      renderBusy: () => this.busy,
      stamp: (_vault, board) => {
        this.stampRead?.(board);
        if (this.stampThrows.has(board)) return Promise.reject(new Error("gone"));
        return Promise.resolve(this.stamps.get(board) ?? "s0");
      },
      needsPaint: (_vault, board, _look, stamp) => Promise.resolve(this.kept.get(board) !== stamp),
      paint: (_vault, board) => {
        this.painted.push(board);
        this.paintDelay?.(board);
        return Promise.resolve(this.paintResult(board));
      },
      save: (_vault, board, _look, _painted, stamp) => {
        if (!this.saveResult) return Promise.resolve(false);
        this.kept.set(board, stamp);
        this.saved.push(board);
        return Promise.resolve(true);
      },
      saved: (_vault, board) => void this.told.push(board),
    };
    this.painter = new PreviewPainter(ports, { ...TIMING, ...timing });
  }

  /**
   * Moves the clock forward by `ms`, running each timer that falls due in order.
   */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      const due = this.timers.filter((timer) => timer.live && timer.at <= end)
        .sort((first, second) => first.at - second.at)[0];
      if (due === undefined) break;
      due.live = false;
      this.time = Math.max(this.time, due.at);
      due.run();
      await settle();
    }
    this.time = end;
  }

  get pause(): PainterPause {
    return this.painter.status.pause;
  }
}

/**
 * Lets the painter's promises finish.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 4; turn++) await new Promise((done) => setTimeout(done, 0));
}

/**
 * A harness with the vault shown and the app long idle.
 */
function shown(timing: Partial<PainterTiming> = {}): Harness {
  const harness = new Harness(timing);
  harness.painter.vaultOpened(VAULT);
  return harness;
}

Deno.test("painter: a board with no picture is painted once the start delay passes, and kept", async () => {
  const h = shown();
  await h.advance(50);
  assertEquals(h.painted, []);
  await h.advance(2_000);
  assertEquals(h.painted, ["b1", "b2", "b3"]);
  assertEquals(h.saved, ["b1", "b2", "b3"]);
  assertEquals(h.told, ["b1", "b2", "b3"]);
  assertEquals(h.painter.status.painted, 3);
});

Deno.test("painter: a board whose picture is for its stamp is left alone, a changed one is painted", async () => {
  const h = shown();
  h.kept.set("b1", "s0");
  h.kept.set("b2", "old");
  await h.advance(3_000);
  assertEquals(h.painted, ["b2", "b3"]);
  // Looked at again after the rest, a board changed elsewhere in the meantime is painted.
  h.stamps.set("b1", "s9");
  await h.advance(20_000);
  assertEquals(h.painted, ["b2", "b3", "b1"]);
});

Deno.test("painter: nothing is painted while something is being edited, and one board follows the quiet", async () => {
  const h = shown();
  h.painter.noteActivity();
  await h.advance(600);
  assertEquals(h.painted, []);
  assertEquals(h.pause, "editing");
  await h.advance(5_000);
  assertEquals(h.saved.length, 3);
});

Deno.test("painter: a flood of changes keeps it waiting, and it paints in the first quiet", async () => {
  const h = shown();
  for (let second = 0; second < 120; second++) {
    h.painter.noteActivity();
    await h.advance(500);
  }
  assertEquals(h.painted, []);
  await h.advance(5_000);
  assertEquals(h.saved.length, 3);
});

Deno.test("painter: an edit while it paints stops the next board until the app is quiet again", async () => {
  const h = shown();
  h.paintDelay = (board) => {
    if (board === "b1") h.painter.noteActivity();
  };
  await h.advance(300);
  assertEquals(h.painted, ["b1"]);
  await h.advance(600);
  assertEquals(h.painted, ["b1"], "the next board waits for the quiet");
  await h.advance(4_000);
  assertEquals(h.painted.length, 3);
});

Deno.test("painter: a person who acts while a board's stamp is read is not made to share the core with a picture (#1469)", async () => {
  const h = shown();
  let acted = false;
  h.stampRead = () => {
    if (acted) return;
    acted = true;
    h.painter.noteActivity();
  };
  await h.advance(300);
  assertEquals(h.painted, [], "the board found stale waits for the quiet");
  assertEquals(h.pause, "editing");
  await h.advance(5_000);
  assertEquals(h.painted, ["b1", "b2", "b3"], "the same board comes first once it is quiet");
});

Deno.test("painter: the first board stays first however often a person acts before the quiet", async () => {
  const h = shown();
  let acts = 0;
  h.stampRead = () => {
    if (acts++ < 3) h.painter.noteActivity();
  };
  await h.advance(10_000);
  assertEquals(h.painted, ["b1", "b2", "b3"]);
  assertEquals(h.painter.status.failures, 0);
});

Deno.test("painter: battery saver holds everything back and lifting it resumes", async () => {
  const h = shown();
  h.painter.setLowPower(true);
  await h.advance(5_000);
  assertEquals(h.painted, []);
  assertEquals(h.pause, "power");
  h.painter.setLowPower(false);
  await h.advance(4_000);
  assertEquals(h.saved.length, 3);
});

Deno.test("painter: a render window busy with someone's picture is waited for", async () => {
  const h = shown();
  h.busy = true;
  await h.advance(3_000);
  assertEquals(h.painted, []);
  assertEquals(h.pause, "busy");
  h.busy = false;
  await h.advance(1_000);
  assertEquals(h.saved.length > 0, true);
});

Deno.test("painter: a board a window shows is left to that window", async () => {
  const h = shown();
  h.followed.add("b2");
  await h.advance(3_000);
  assertEquals(h.painted, ["b1", "b3"]);
});

Deno.test("painter: one at a time, apart by the gap, within the session's limit", async () => {
  const h = shown();
  h.boards = Array.from({ length: 50 }, (_, index) => `x${index}`);
  let inFlight = 0;
  let most = 0;
  h.paintDelay = () => {
    inFlight++;
    most = Math.max(most, inFlight);
    queueMicrotask(() => inFlight--);
  };
  await h.advance(60_000);
  assertEquals(most, 1);
  assertEquals(h.painted.length, 5, "maxAttempts");
  assertEquals(h.pause, "stopped");
});

Deno.test("painter: a vault of 1,500 boards is bounded by the session's limit", async () => {
  const h = shown({ maxAttempts: 40, gapMs: 1 });
  h.boards = Array.from({ length: 1_500 }, (_, index) => `y${index}`);
  await h.advance(300_000);
  assert(h.painted.length <= 40, `painted ${h.painted.length}`);
  assertEquals(h.painted.length, 40);
});

Deno.test("painter: three failures in a row stop the session, a success in between does not", async () => {
  const h = shown();
  h.boards = ["a", "b", "c", "d", "e"];
  h.paintResult = (board) => board === "c" ? PICTURE : null;
  await h.advance(10_000);
  assertEquals(h.painted, ["a", "b", "c", "d", "e"].slice(0, 5));
  assertEquals(h.saved, ["c"]);
  const stopped = shown();
  stopped.paintResult = () => null;
  await stopped.advance(30_000);
  assertEquals(stopped.painted.length, 3);
  assertEquals(stopped.pause, "stopped");
  assertEquals(stopped.painter.status.failures, 3);
});

Deno.test("painter: a full disk (the save refused) counts as a failure and ends in a stop, never a loop", async () => {
  const h = shown();
  h.saveResult = false;
  await h.advance(60_000);
  assertEquals(h.painted.length, 3);
  assertEquals(h.saved, []);
  assertEquals(h.told, []);
  assertEquals(h.pause, "stopped");
});

Deno.test("painter: a render window that will not start (nothing painted) ends in a stop", async () => {
  const h = shown();
  h.paintResult = () => null;
  await h.advance(60_000);
  assertEquals(h.pause, "stopped");
  // A stopped session takes no hints and paints nothing more.
  assertEquals(h.painter.hint("b1"), false);
  const before = h.painted.length;
  await h.advance(60_000);
  assertEquals(h.painted.length, before);
});

Deno.test("painter: a board that changes while it is painted is not kept", async () => {
  const h = shown();
  h.boards = ["b1"];
  h.paintDelay = () => h.stamps.set("b1", "changed");
  await h.advance(3_000);
  assertEquals(h.painted.length >= 1, true);
  assertEquals(h.saved, []);
  assertEquals(h.told, []);
  assertEquals(h.painter.status.failures, 0);
});

Deno.test("painter: a board deleted while it is painted is dropped without a crash", async () => {
  const h = shown();
  h.boards = ["b1", "b2"];
  h.paintDelay = (board) => {
    if (board === "b1") h.stampThrows.add("b1");
  };
  await h.advance(5_000);
  assertEquals(h.saved, ["b2"]);
  assertEquals(h.painted, ["b1", "b2"]);
});

Deno.test("painter: a board that cannot be read (a vault moved away) is skipped and counted", async () => {
  const h = shown();
  h.boards = ["b1", "b2", "b3", "b4"];
  for (const board of h.boards) h.stampThrows.add(board);
  await h.advance(10_000);
  assertEquals(h.painted, []);
  assertEquals(h.pause, "stopped");
});

Deno.test("painter: an empty board is not a failure and is not asked again", async () => {
  const h = shown();
  h.boards = ["e1", "e2", "e3", "e4"];
  h.paintResult = () => "empty";
  await h.advance(5_000);
  assertEquals(h.painted, ["e1", "e2", "e3", "e4"]);
  assertEquals(h.painter.status.failures, 0);
  await h.advance(30_000);
  assertEquals(h.painted.length, 4, "each board once a session");
});

Deno.test("painter: a board found empty is painted once something is put on it (#1223)", async () => {
  const h = shown();
  h.boards = ["e1", "b2"];
  h.paintResult = (board) => board === "e1" && !h.stamps.has("e1") ? "empty" : PICTURE;
  await h.advance(2_000);
  assertEquals(h.painted, ["e1", "b2"]);
  assertEquals(h.saved, ["b2"]);
  // An agent fills the board while no window shows it: its stamp moves on.
  h.stamps.set("e1", "s1");
  await h.advance(10_000);
  assertEquals(h.painted, ["e1", "b2", "e1"]);
  assertEquals(h.saved, ["b2", "e1"]);
  assertEquals(h.painter.status.failures, 0);
});

Deno.test("painter: an empty board at the same stamp is never asked again, whatever its name", async () => {
  const h = shown();
  h.boards = ["__proto__", "constructor", "toString", "hasOwnProperty"];
  h.paintResult = () => "empty";
  await h.advance(2_000);
  assertEquals(h.painted, h.boards);
  // Several passes later, with nothing changed, none is painted again.
  await h.advance(50_000);
  assertEquals(h.painted.length, 4);
  assertEquals(h.pause, "resting");
});

Deno.test("painter: a board that is emptied and refilled over and over still ends at the session's bound", async () => {
  const h = shown();
  h.boards = ["e1"];
  let edits = 0;
  h.paintResult = () => "empty";
  for (let round = 0; round < 20; round++) {
    // A new stamp each pass, as an agent that keeps changing an empty board would make.
    h.stamps.set("e1", `s${++edits}`);
    await h.advance(10_000);
  }
  assertEquals(h.painted.length, 5, "maxAttempts paints at most");
  assertEquals(h.pause, "stopped");
});

Deno.test("painter: the vault closing or another vault opening ends the session; nothing is kept for the old one", async () => {
  const h = shown();
  h.paintDelay = () => h.painter.vaultClosed();
  await h.advance(3_000);
  assertEquals(h.saved, []);
  assertEquals(h.pause, "stopped");
  h.paintDelay = null;
  h.painter.vaultOpened("OTHER");
  await h.advance(5_000);
  assertEquals(h.painted.length, 1, "another vault holds no boards the ports list");
});

Deno.test("painter: hints go first, are bounded, and refuse boards the vault does not hold", async () => {
  const h = shown();
  assertEquals(h.painter.hint("nope"), false);
  assertEquals(h.painter.hint("b3"), true);
  assertEquals(h.painter.hint("b3"), true);
  assertEquals(h.painter.hint("b2"), true);
  assertEquals(h.painter.hint("b1"), false, "the fourth hint is past maxHints");
  await h.advance(3_000);
  assertEquals(h.painted.slice(0, 2), ["b2", "b3"]);
});

Deno.test("painter: a new look starts over; pictures kept for the other look say nothing", async () => {
  const h = shown({ maxAttempts: 40 });
  await h.advance(3_000);
  assertEquals(h.saved.length, 3);
  h.kept.clear();
  h.painter.setLook("dark");
  await h.advance(3_000);
  assertEquals(h.saved.length, 6);
  h.painter.setLook("dark");
  await h.advance(3_000);
  assertEquals(h.saved.length, 6, "the same look changes nothing");
});

Deno.test("painter: ports that throw never throw into the core", async () => {
  const h = shown();
  h.paintResult = () => {
    throw new Error("boom");
  };
  await h.advance(10_000);
  assertEquals(h.saved, []);
  assertEquals(h.pause, "stopped");
});

Deno.test("painter: stop ends it for good, and a stopped painter takes no vault", async () => {
  const h = shown();
  h.painter.stop();
  h.painter.vaultOpened(VAULT);
  await h.advance(10_000);
  assertEquals(h.painted, []);
  assertEquals(h.painter.hint("b1"), false);
});

Deno.test("painter: hostile board names (prototype words) are listed and painted like any other", async () => {
  const h = shown();
  h.boards = ["__proto__", "constructor", "toString"];
  await h.advance(5_000);
  assertEquals(h.saved, ["__proto__", "constructor", "toString"]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("painter: rests once every board is fresh, and looks again later", async () => {
  const h = shown();
  await h.advance(3_000);
  await h.advance(1_000);
  assertEquals(h.pause, "resting");
  h.stamps.set("b2", "elsewhere");
  await h.advance(11_000);
  assertEquals(h.saved.length, 4);
});

Deno.test("painter: a board whose first paint failed once is painted in the next pass, not given up for the session", async () => {
  // A paint can fail by bad luck: the render window opened late, or its answer came too late. A
  // hosted runner met this, and the board then had no picture until the app was restarted.
  const h = shown();
  h.boards = ["a", "b"];
  let failedOnce = false;
  h.paintResult = (board) => {
    if (board === "a" && !failedOnce) {
      failedOnce = true;
      return null;
    }
    return PICTURE;
  };
  await h.advance(3_000);
  assertEquals(h.saved, ["b"]);
  assertEquals(h.pause, "resting");
  await h.advance(11_000);
  assertEquals(h.saved, ["b", "a"]);
  assertEquals(h.painter.status.failures, 0);
});

Deno.test("painter: a board that always fails is tried again each pass until three failures in a row stop the session", async () => {
  const h = shown();
  h.boards = ["a"];
  h.paintResult = () => null;
  await h.advance(120_000);
  assertEquals(h.painted, ["a", "a", "a"]);
  assertEquals(h.pause, "stopped");
});

Deno.test("painter: a board edited while it rests is painted after the idle wait, not at the next pass (#3973)", async () => {
  // An agent makes a board while no window shows it: the board has no picture until the painter
  // looks, and the next pass is minutes away.
  const h = shown({ rescanMs: 100_000 });
  await h.advance(3_000);
  assertEquals(h.pause, "resting");
  h.boards = [...h.boards, "made"];
  h.painter.noteActivity("made");
  await h.advance(500);
  assertEquals(h.painted.includes("made"), false);
  await h.advance(1_500);
  assertEquals(h.saved.at(-1), "made");
  assertEquals(h.pause, "resting");
});

Deno.test("painter: a board edited again while it rests waits for the quiet, and is painted once", async () => {
  const h = shown({ rescanMs: 100_000 });
  await h.advance(3_000);
  const before = h.saved.length;
  h.stamps.set("b2", "second");
  for (let edit = 0; edit < 5; edit++) {
    h.painter.noteActivity("b2");
    await h.advance(600);
    assertEquals(h.saved.length, before);
  }
  await h.advance(2_000);
  assertEquals(h.saved.slice(before), ["b2"]);
});

Deno.test("painter: a board found empty is looked at again when it is edited, at once if it rests (#3973)", async () => {
  const h = shown({ rescanMs: 100_000 });
  h.paintResult = (board) => board === "b2" ? "empty" : PICTURE;
  await h.advance(3_000);
  assertEquals(h.pause, "resting");
  assertEquals(h.saved.includes("b2"), false);
  h.paintResult = () => PICTURE;
  h.painter.noteActivity("b2");
  await h.advance(3_000);
  assertEquals(h.saved.includes("b2"), true);
});

Deno.test("painter: an edit to a board a pass has already gone by puts it back in that pass", async () => {
  const h = shown({ rescanMs: 100_000 });
  h.boards = ["a", "b", "c"];
  h.paintDelay = (board) => {
    // While "b" is painted, "a" (already done in this pass) is edited.
    if (board === "b") {
      h.stamps.set("a", "again");
      h.painter.noteActivity("a");
    }
  };
  await h.advance(10_000);
  assertEquals(h.saved.filter((board) => board === "a").length, 2);
});

Deno.test("painter: an edit to a board that is not in the vault, to a stopped session or to no vault changes nothing", async () => {
  const h = shown({ rescanMs: 100_000 });
  await h.advance(3_000);
  const before = h.saved.length;
  h.painter.noteActivity("__proto__");
  h.painter.noteActivity("elsewhere");
  h.painter.noteActivity();
  await h.advance(5_000);
  assertEquals(h.saved.length, before);
  h.painter.vaultClosed();
  h.painter.noteActivity("b1");
  await h.advance(5_000);
  assertEquals(h.pause, "stopped");
  assertEquals(h.saved.length, before);
});

Deno.test("painter: edits to a board never make the painter paint more than the session allows", async () => {
  const h = shown({ rescanMs: 100_000, maxAttempts: 5 });
  h.boards = ["a"];
  await h.advance(3_000);
  for (let edit = 0; edit < 30; edit++) {
    h.stamps.set("a", `stamp${edit}`);
    h.painter.noteActivity("a");
    await h.advance(2_000);
  }
  assert(h.painted.length <= 5);
  assertEquals(h.pause, "stopped");
});
