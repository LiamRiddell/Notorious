/**
 * @module
 * The measuring run's return from the tray (#1225): it hides and shows the window, times the show
 * to the page's next frame, and tells a page kept as it was from one that started again; a page
 * that cannot be asked, or answers nonsense, reads as nothing measured, never a crash.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  HIDDEN_FOR_MS,
  measureReopen,
  NEXT_FRAME_SCRIPT,
  PAGE_START_SCRIPT,
  pageStart,
  type ReopenClock,
  type ReopenWindow,
} from "../reopenMeasure.ts";

/**
 * A window whose page answers as the test says, and a clock the test moves.
 */
function fakeWindow(answers: { readonly starts: unknown[]; readonly frameMs: number }) {
  let now = 1_000;
  const calls: string[] = [];
  const clock: ReopenClock = {
    now: () => now,
    wait: (milliseconds) => {
      calls.push(`wait ${milliseconds}`);
      return Promise.resolve();
    },
  };
  const starts = [...answers.starts];
  const window: ReopenWindow = {
    evaluate: (script) => {
      calls.push(
        script === PAGE_START_SCRIPT ? "start?" : script === NEXT_FRAME_SCRIPT ? "frame?" : script,
      );
      if (script === NEXT_FRAME_SCRIPT) now += answers.frameMs;
      return Promise.resolve(script === PAGE_START_SCRIPT ? starts.shift() : 1);
    },
    hide: () => void calls.push("hide"),
    show: () => void calls.push("show"),
  };
  return { window, clock, calls };
}

Deno.test("reopen: hides, waits, shows and times the show to the next frame of the same page", async () => {
  const { window, clock, calls } = fakeWindow({
    starts: [{ ok: true, value: 5.5 }, 5.5],
    frameMs: 9.6,
  });
  assertEquals(await measureReopen(window, clock), {
    reopenFirstFrameMs: 10,
    reopenKeptPage: true,
  });
  assertEquals(calls, ["start?", "hide", `wait ${HIDDEN_FOR_MS}`, "show", "frame?", "start?"]);
});

Deno.test("reopen: a page that started again is reported, not taken for a quick return", async () => {
  const { window, clock } = fakeWindow({ starts: [5.5, 9_000.25], frameMs: 3 });
  assertEquals(await measureReopen(window, clock), {
    reopenFirstFrameMs: 3,
    reopenKeptPage: false,
  });
});

Deno.test("reopen: a page that cannot say when it started leaves whether it was kept unknown", async () => {
  for (const start of [null, undefined, "5.5", Number.NaN, Infinity, { ok: false, value: 5 }, []]) {
    const { window, clock } = fakeWindow({ starts: [start, start], frameMs: 4 });
    assertEquals(await measureReopen(window, clock), {
      reopenFirstFrameMs: 4,
      reopenKeptPage: null,
    });
  }
});

Deno.test("reopen: a window that fails mid-way reads as nothing measured", async () => {
  const clock: ReopenClock = { now: () => 0, wait: () => Promise.resolve() };
  const failing: ReopenWindow = {
    evaluate: () => Promise.reject(new Error("the page is gone")),
    hide: () => {},
    show: () => {},
  };
  assertEquals(await measureReopen(failing, clock), {
    reopenFirstFrameMs: null,
    reopenKeptPage: null,
  });
  const throwing: ReopenWindow = {
    evaluate: () => Promise.resolve(1),
    hide: () => {
      throw new Error("closed");
    },
    show: () => {},
  };
  assertEquals(await measureReopen(throwing, clock), {
    reopenFirstFrameMs: null,
    reopenKeptPage: null,
  });
});

Deno.test("reopen: a clock that runs backwards or breaks gives no time rather than a false one", async () => {
  for (const frameMs of [-5, Number.NaN]) {
    const { window, clock } = fakeWindow({ starts: [1, 1], frameMs });
    assertEquals((await measureReopen(window, clock)).reopenFirstFrameMs, null);
  }
});

Deno.test("pageStart: only a finite number, plain or wrapped as the runtime wraps it", () => {
  assertEquals(pageStart(12.5), 12.5);
  assertEquals(pageStart({ ok: true, value: 12.5 }), 12.5);
  for (const answer of [null, "12", { ok: true, value: "12" }, { value: 1 }, ...PROTOTYPE_WORDS]) {
    assertEquals(pageStart(answer), null);
  }
});
