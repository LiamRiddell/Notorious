/**
 * @module
 * The drawing that follows a Mermaid source as it is typed (liveDrawing.ts, #1412), on a stand-in
 * clock and renderer: a keystroke only sets a timer and reads nothing; the source is drawn once
 * typing rests, only as it is then; one drawing at a time, the text typed meanwhile drawn after;
 * the pause grows with a slow layout and stops at its longest; the last good drawing stays beside
 * a problem; closing draws nothing more. Hostile: a source of several megabytes is read once per
 * drawing, never per keystroke, and a thousand keystrokes make one drawing.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import type { SourceDrawing } from "@notorious/app/plugin";
import { LiveDrawing, LONGEST_REST_MS, REST_MS, restAfter } from "../src/liveDrawing.ts";

/**
 * A stand-in clock: timers that run when the test moves time on, and the time now.
 */
function clock() {
  let now = 0;
  let timers: { at: number; run: () => void; live: boolean }[] = [];
  return {
    now: () => now,
    wait: (delay: number, run: () => void) => {
      const timer = { at: now + delay, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    /**
     * Moves time on by `by` milliseconds, running every timer due.
     */
    async pass(by: number) {
      now += by;
      const due = timers.filter((timer) => timer.live && timer.at <= now);
      timers = timers.filter((timer) => timer.live && timer.at > now);
      for (const timer of due) timer.run();
      for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    },
    /**
     * Sets the time without running timers: a drawing that took that long.
     */
    spend(by: number) {
      now += by;
    },
    pending: () => timers.filter((timer) => timer.live).length,
  };
}

/**
 * A renderer that draws every source but one ending in `-->`, recording what it drew, taking
 * `took` milliseconds of the clock each time.
 */
function drawer(time: ReturnType<typeof clock>, took = 10) {
  const drawn: string[] = [];
  const draw = (source: string): Promise<SourceDrawing> => {
    drawn.push(source);
    time.spend(took);
    if (source.trimEnd().endsWith("-->")) {
      return Promise.resolve({
        ok: false,
        problem: { message: "Expecting 'NODE'", line: 2, column: 7 },
      });
    }
    return Promise.resolve({ ok: true, url: `blob:${drawn.length}`, width: 200, height: 100 });
  };
  return { draw, drawn };
}

Deno.test("live drawing: a keystroke sets a timer; the source is drawn once typing rests", async () => {
  const time = clock();
  const made = drawer(time);
  const live = new LiveDrawing({ draw: made.draw, wait: time.wait, now: time.now });
  let reads = 0;
  let text = "flowchart LR";
  const read = () => {
    reads += 1;
    return text;
  };
  for (const typed of ["flowchart LR\n", "flowchart LR\n  a", "flowchart LR\n  a --> b"]) {
    text = typed;
    live.typed(read);
    // A quick typist: 80 ms between keys.
    await time.pass(80);
  }
  await time.pass(REST_MS - 81);
  assertEquals([reads, made.drawn.length], [0, 0]);
  assert(live.state().waiting);
  await time.pass(1);
  assertEquals(made.drawn, ["flowchart LR\n  a --> b"]);
  assertEquals(reads, 1);
  assertEquals(live.state(), {
    drawing: { url: "blob:1", width: 200, height: 100 },
    problem: null,
    waiting: false,
  });
});

Deno.test("live drawing: the first source is drawn at once, then every change after its pause", async () => {
  const time = clock();
  const made = drawer(time);
  const live = new LiveDrawing({ draw: made.draw, wait: time.wait, now: time.now });
  live.typed(() => "pie", true);
  await time.pass(0);
  assertEquals(made.drawn, ["pie"]);
});

Deno.test("live drawing: one drawing at a time, the text typed meanwhile drawn after", async () => {
  const time = clock();
  let finish: (made: SourceDrawing) => void = () => {};
  const drawn: string[] = [];
  const live = new LiveDrawing({
    draw: (source) => {
      drawn.push(source);
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    wait: time.wait,
    now: time.now,
  });
  live.typed(() => "graph TD", true);
  await time.pass(0);
  live.typed(() => "graph TD\n a");
  live.typed(() => "graph TD\n a-->b");
  await time.pass(REST_MS * 4);
  assertEquals(drawn, ["graph TD"]);
  time.spend(40);
  finish({ ok: true, url: "blob:a", width: 1, height: 1 });
  await time.pass(0);
  assert(live.state().waiting, "typed meanwhile");
  // The drawing took 1,040 ms of the clock, so the next waits the longest pause.
  await time.pass(LONGEST_REST_MS - 1);
  assertEquals(drawn, ["graph TD"]);
  await time.pass(1);
  assertEquals(drawn, ["graph TD", "graph TD\n a-->b"]);
});

Deno.test("live drawing: a source that cannot be drawn keeps the last good drawing", async () => {
  const time = clock();
  const made = drawer(time);
  const live = new LiveDrawing({ draw: made.draw, wait: time.wait, now: time.now });
  live.typed(() => "flowchart LR\n  a --> b", true);
  await time.pass(0);
  const good = live.state().drawing;
  live.typed(() => "flowchart LR\n  a -->");
  await time.pass(LONGEST_REST_MS);
  assertEquals(live.state().drawing, good);
  assertEquals(live.state().problem, { message: "Expecting 'NODE'", line: 2, column: 7 });
  live.typed(() => "flowchart LR\n  a --> c");
  await time.pass(LONGEST_REST_MS);
  assertEquals([live.state().problem, live.state().drawing?.url], [null, "blob:3"]);
});

Deno.test("live drawing: the pause grows with a slow layout and stops at its longest", async () => {
  assertEquals(restAfter(0), REST_MS);
  assertEquals(restAfter(100), REST_MS);
  assertEquals(restAfter(400), 800);
  assertEquals(restAfter(60_000), LONGEST_REST_MS);
  for (const took of [Number.NaN, -5, Number.POSITIVE_INFINITY]) {
    assertEquals(restAfter(took), REST_MS);
  }
  // A diagram that takes 600 ms to lay out is drawn again only after typing rests 1.2 seconds.
  const time = clock();
  const made = drawer(time, 600);
  const live = new LiveDrawing({ draw: made.draw, wait: time.wait, now: time.now });
  live.typed(() => "graph TD", true);
  await time.pass(0);
  live.typed(() => "graph TD\n a");
  await time.pass(1_199);
  assertEquals(made.drawn.length, 1);
  await time.pass(1);
  assertEquals(made.drawn.length, 2);
});

Deno.test("live drawing: someone who pauses between keys is drawn for once they stop", async () => {
  // Twice the middle of the latest gaps; a gap past the longest pause is a pause, not a rhythm.
  assertEquals(restAfter(0, [300, 310, 290]), 600);
  assertEquals(restAfter(0, [80, 90, 3_000]), REST_MS);
  assertEquals(restAfter(0, [1_500, 1_500]), LONGEST_REST_MS);
  assertEquals(restAfter(0, [Number.NaN, -1, 0]), REST_MS);
  const time = clock();
  const made = drawer(time, 100);
  const live = new LiveDrawing({ draw: made.draw, wait: time.wait, now: time.now });
  live.typed(() => "graph TD", true);
  await time.pass(0);
  // Keys 300 ms apart, past the least pause: once two gaps show the rhythm, none of them
  // lands on a drawing.
  let text = "graph TD\n a";
  const typeKey = async () => {
    text += "x";
    const typed = text;
    live.typed(() => typed);
    await time.pass(300);
  };
  for (let key = 0; key < 2; key++) await typeKey();
  const learned = made.drawn.length;
  for (let key = 0; key < 6; key++) await typeKey();
  assertEquals(made.drawn.length, learned, "nothing drawn between two keys");
  await time.pass(300);
  assertEquals(made.drawn.at(-1), text, "drawn once they stopped");
});

Deno.test("live drawing: closed, it draws nothing more and tells no one", async () => {
  const time = clock();
  const made = drawer(time);
  const live = new LiveDrawing({ draw: made.draw, wait: time.wait, now: time.now });
  let told = 0;
  live.subscribe(() => told += 1);
  live.typed(() => "pie");
  live.close();
  await time.pass(REST_MS * 2);
  live.typed(() => "pie");
  await time.pass(REST_MS * 2);
  assertEquals([made.drawn.length, told, time.pending()], [0, 0, 0]);
});

Deno.test("hostile: a source of megabytes is read per drawing, never per keystroke", async () => {
  const time = clock();
  const made = drawer(time);
  const live = new LiveDrawing({ draw: made.draw, wait: time.wait, now: time.now });
  const huge = `graph TD\n${"  a --> b\n".repeat(400_000)}`;
  let reads = 0;
  for (let key = 0; key < 1_000; key++) {
    live.typed(() => {
      reads += 1;
      return huge;
    });
  }
  // Only one timer is ever waiting, however many keys arrive.
  assertEquals(time.pending(), 1);
  await time.pass(REST_MS);
  assertEquals([reads, made.drawn.length], [1, 1]);
  assert(huge.length > 4_000_000);
});
