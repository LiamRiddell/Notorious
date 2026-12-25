/**
 * The watch over a check's work (ADR-0723), on readings the test gives it: waiting is never counted,
 * work is, a check gets one answer, and a watch that cannot run says so. What it does in a real
 * child, with real readings, is in semanticChecker.test.ts.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import {
  watchChecks,
  type WatchedCheck,
  type WatchThread,
  WorkWatch,
} from "../src/checker/workWatch.ts";

/**
 * A watch on a thread that is not one: `used` is what the process has used and `looks` counts how
 * often the watch read it.
 */
class Watched {
  used = 0;
  looks = 0;
  readonly answers: string[] = [];
  readonly said: string[] = [];
  readonly ended = new Int32Array(new SharedArrayBuffer(4));
  readonly #thread: WatchThread = {
    onmessage: null,
    postMessage: (message) => this.said.push(message),
  };

  constructor() {
    const usedMs = () => {
      this.looks += 1;
      return this.used;
    };
    watchChecks(this.#thread, usedMs, (line) => this.answers.push(line));
  }

  /**
   * Tells the watch a check begins, with a limit of 20 ms.
   */
  begin(id: number, usedBefore: number): void {
    const check: WatchedCheck = { id, limitMs: 20, usedBefore, ended: this.ended };
    this.#thread.onmessage?.(new MessageEvent("message", { data: check }));
  }
}

/**
 * Waits until `done` holds, for ten seconds at most.
 */
async function until(done: () => boolean): Promise<void> {
  for (let look = 0; look < 1_000 && !done(); look += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

Deno.test("work watch: a check that waits is looked at again and again, and is over once it has worked its limit", async () => {
  const watched = new Watched();
  assertEquals(watched.said, ["ready"]);
  // The process had used 5,000 ms before this check, which are not this check's.
  watched.used = 5_000;
  watched.begin(7, 5_000);
  await until(() => watched.looks >= 4);
  assertEquals(watched.answers, [], "a check that did no work was ended");
  watched.used = 5_019;
  const looked = watched.looks;
  await until(() => watched.looks >= looked + 2);
  assertEquals(watched.answers, [], "a check under its limit was ended");
  watched.used = 5_020;
  await until(() => watched.answers.length > 0);
  assertEquals(watched.answers.map((line) => JSON.parse(line)), [
    { id: 7, errors: [], overLimit: true },
  ]);
  // Whoever ends a check says so to the other thread, which then says nothing.
  assertEquals(Atomics.load(watched.ended, 0), 1);
});

Deno.test("work watch: a check that is done is never told over, whatever the process uses after it", async () => {
  const watched = new Watched();
  watched.begin(1, 0);
  Atomics.store(watched.ended, 0, 1);
  watched.used = 1e9;
  await new Promise((resolve) => setTimeout(resolve, 80));
  assertEquals(watched.answers, []);
  assertEquals(watched.looks, 0);
});

Deno.test("work watch: a thread that cannot run says why, so its process can end", async () => {
  const reason = await new Promise<string>((resolve) => {
    void WorkWatch.start(resolve, "throw new Error('no watch today');");
  });
  assertStringIncludes(reason, "no watch today");
});
