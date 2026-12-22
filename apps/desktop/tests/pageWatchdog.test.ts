/**
 * The host's watchdog over a window's page (#1275, ADR-0324): a shown page that stops beating is
 * reloaded after 5 seconds, a page that reports it can no longer run is reloaded, a fourth
 * recovery reload in a minute is not made and `page.looping` is written instead, a hidden page is
 * never reloaded for its silence, and a report is acted on by its registered code alone. Hostile
 * messages (forged codes, prototype names, oversized text, wrong shapes) are refused, never acted
 * on, and the watchdog is fault injected: a page broken over and over never reloads more than
 * three times a minute.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { HeadlessShell } from "@notorious/shell";
import {
  PAGE_FIRST_LOAD_MS,
  PAGE_FIRST_LOAD_TRIES,
  PAGE_HIDDEN_SILENT_MS,
  PAGE_WATCH_BINDING,
} from "@notorious/protocol/pageWatch";
import type { CrashAction } from "@notorious/protocol/crashLog";
import type { NotoriousError } from "@notorious/validation/errors";
import { PageWatchdog, watchedPage } from "../pageWatchdog.ts";
import { pageNotLoadingNotice } from "../pageNotLoadingNotice.ts";
import { windowOpener } from "../window.ts";
import { PageSource } from "../ui/pageSource.ts";

/**
 * A watchdog on a clock the test moves, with the reloads and crash log entries it made.
 */
function harness() {
  let time = 1_000_000;
  const reloads: number[] = [];
  const recorded: { code: string; did: CrashAction; part: string }[] = [];
  let gaveUp = 0;
  const dog = new PageWatchdog({
    reload: () => reloads.push(time),
    giveUp: () => gaveUp++,
    record: (error: NotoriousError, did) =>
      recorded.push({ code: error.code, did, part: error.part }),
    now: () => time,
  });
  return {
    dog,
    reloads,
    recorded,
    pass: (milliseconds: number) => (time += milliseconds),
    gaveUp: () => gaveUp,
  };
}

/**
 * An error's wire form as the page sends it.
 */
function wire(code: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: "notorious.error", name: "TypeError", code, part: "page", message: "x", ...extra };
}

Deno.test("page watchdog: a shown page that stops beating for 5 seconds is reloaded", () => {
  const { dog, reloads, recorded, pass } = harness();
  dog.check();
  assertEquals(reloads.length, 0, "nothing is watched before the first beat");
  assertEquals(dog.hear({ kind: "beat", visible: true }), { recovered: false, stopped: false });
  pass(4_999);
  dog.check();
  assertEquals(reloads.length, 0, "under 5 seconds is not silence");
  pass(1);
  dog.check();
  assertEquals(reloads.length, 1);
  assertEquals(recorded, [{ code: "page.silent", did: "reload-page", part: "page" }]);
  // Reloaded, the watch waits for the new page's first beat (a reloaded page that never loads is
  // loaded again after 45 seconds), and tells it once it was recovered.
  pass(40_000);
  dog.check();
  assertEquals(reloads.length, 1);
  assertEquals(dog.hear({ kind: "beat", visible: true }), { recovered: true, stopped: false });
  assertEquals(dog.hear({ kind: "beat", visible: true }), { recovered: false, stopped: false });
});

Deno.test("page watchdog: a hidden page gets 3 minutes, since its timers slow", () => {
  const { dog, reloads, recorded, pass } = harness();
  dog.hear({ kind: "beat", visible: true });
  // The window went to the tray or was minimized: its timers slow, and that is no hang.
  dog.hear({ kind: "beat", visible: false });
  pass(65_000);
  dog.check();
  dog.hear({ kind: "beat", visible: false });
  pass(179_999);
  dog.check();
  assertEquals(reloads.length, 0, "a beat a minute or two apart is a hidden page, not a hang");
  // A page that hung while hidden, or just before, is still reloaded in the end.
  pass(1);
  dog.check();
  assertEquals(reloads.length, 1);
  assertEquals(recorded.at(-1)?.code, "page.silent");
  // Shown again, the watch is back to 5 seconds.
  dog.hear({ kind: "beat", visible: true });
  pass(5_000);
  dog.check();
  assertEquals(reloads.length, 2);
});

Deno.test("page watchdog: a page leaving by its own choice is not watched until it beats again", () => {
  const { dog, reloads, pass } = harness();
  dog.hear({ kind: "beat", visible: true });
  assertEquals(dog.hear({ kind: "leaving" }), null);
  pass(30_000);
  dog.check();
  assertEquals(reloads.length, 0);
});

Deno.test("page watchdog: each report is acted on by its code's recovery", () => {
  const { dog, reloads, recorded } = harness();
  assertEquals(dog.hear({ kind: "report", error: wire("region.failed", { part: "region" }) }), {
    did: "retry",
  });
  assertEquals(dog.hear({ kind: "report", error: wire("page.unhandled") }), { did: "none" });
  assertEquals(reloads.length, 0, "a region and an error the page ran on reload nothing");
  assertEquals(dog.hear({ kind: "report", error: wire("page.failed") }), { did: "reload-page" });
  assertEquals(reloads.length, 1);
  assertEquals(recorded.map((entry) => [entry.code, entry.did]), [
    ["region.failed", "retry"],
    ["page.unhandled", "none"],
    ["page.failed", "reload-page"],
  ]);
});

Deno.test("page watchdog: a fourth recovery in a minute stops the reloads, and Reload starts over", () => {
  const { dog, reloads, recorded, pass } = harness();
  for (let round = 0; round < 3; round++) {
    assertEquals(dog.hear({ kind: "report", error: wire("page.failed") }), { did: "reload-page" });
    pass(1_000);
  }
  assertEquals(dog.hear({ kind: "report", error: wire("page.failed") }), { did: "stopped" });
  assertEquals(reloads.length, 3);
  assert(dog.stopped);
  // The crash is written once, as page.looping, with the failure as its cause.
  assertEquals(recorded.at(-1), { code: "page.looping", did: "stopped", part: "page" });
  assertEquals(recorded.filter((entry) => entry.code === "page.failed").length, 3);
  // A page that answers again while stopped is told so, and is never reloaded for its silence.
  assertEquals(dog.hear({ kind: "beat", visible: true }), { recovered: true, stopped: true });
  pass(10_000);
  dog.check();
  assertEquals(reloads.length, 3);
  // The person's Reload on the crash screen leaves the page: the next load runs normally.
  dog.hear({ kind: "leaving" });
  assert(!dog.stopped);
  // Still within the minute, the next failure stops at once rather than looping again.
  assertEquals(dog.hear({ kind: "report", error: wire("page.failed") }), { did: "stopped" });
  // A minute on, a recovery reload is allowed again.
  dog.hear({ kind: "leaving" });
  pass(60_000);
  assertEquals(dog.hear({ kind: "report", error: wire("page.failed") }), { did: "reload-page" });
});

Deno.test("page watchdog: fault injection, a page broken over and over, never loops", () => {
  const { dog, reloads, recorded, pass } = harness();
  // Ten minutes of a page that hangs or fails every few seconds, every way it can.
  for (let step = 0; step < 300; step++) {
    if (step % 3 === 0) dog.hear({ kind: "beat", visible: true });
    if (step % 7 === 0) dog.hear({ kind: "report", error: wire("page.failed") });
    if (step % 5 === 0) dog.hear({ kind: "report", error: wire("page.unhandled") });
    if (step % 11 === 0) dog.hear({ kind: "leaving" });
    pass(2_000);
    dog.check();
  }
  // No minute holds more than three recovery reloads.
  for (const at of reloads) {
    const inMinute = reloads.filter((other) => other >= at && other - at < 60_000);
    assert(inMinute.length <= 3, `${inMinute.length} reloads in the minute from ${at}`);
  }
  assert(reloads.length > 3, "it kept recovering the page, minute after minute");
  // Every reload was written, and a stop was written as page.looping.
  const written = recorded.filter((entry) => entry.did === "reload-page").length;
  assertEquals(written, reloads.length);
  assert(recorded.some((entry) => entry.code === "page.looping"));
});

Deno.test("page watchdog: a report claiming a code a page may not report is refused", () => {
  const { dog, reloads, recorded } = harness();
  for (
    const code of ["core.failed", "process.ended", "worker.stopped", "page.looping", "page.silent"]
  ) {
    assertEquals(dog.hear({ kind: "report", error: wire(code) }), { did: "none" }, code);
  }
  // A forged wire form reads as wire.unreadable, a refusal: logged, never a crash.
  for (
    const error of [
      null,
      "page.failed",
      { kind: "notorious.error" },
      wire("page.failed", { name: "lowercase" }),
    ]
  ) {
    assertEquals(dog.hear({ kind: "report", error }), { did: "none" });
  }
  assertEquals(reloads.length, 0);
  assertEquals(recorded.length, 0);
});

Deno.test("page watchdog: hostile messages are refused, and leave the prototype alone", async () => {
  const { dog, reloads, recorded } = harness();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(dog.hear({ kind: word }), null, word);
      assertEquals(dog.hear(JSON.parse(`{"kind":"beat","visible":true,"${word}":1}`)), null, word);
    }
    for (const value of VALUE_EDGES) assertEquals(dog.hear(value), null);
    assertEquals(dog.hear({ kind: "beat", visible: "yes" }), null);
    assertEquals(dog.hear({ kind: "beat" }), null);
    // An oversized message or stack reads as unreadable: a refusal, not a reload.
    const huge = wire("page.failed", { message: "x".repeat(100_000), stack: "y".repeat(100_000) });
    assertEquals(dog.hear({ kind: "report", error: huge }), { did: "none" });
    // Script-shaped and look-alike text in a readable report is only written, never run.
    const shaped = wire("page.unhandled", { message: "<script>alert(1)</script>‮exe.txt" });
    assertEquals(dog.hear({ kind: "report", error: shaped }), { did: "none" });
  });
  assertEquals(reloads.length, 0);
  assertEquals(recorded.map((entry) => entry.code), ["page.unhandled"]);
});

Deno.test("watched page: refuses messages before it is attached, and stops when the window closes", async () => {
  const recorded: string[] = [];
  const page = watchedPage((error) => recorded.push(error.code));
  // Before it is attached the watch answers nothing, then a beat and a report are answered.
  assertEquals(await page.binding({ kind: "beat", visible: true }), null);
  let reloads = 0;
  let close = () => {};
  const closed = new Promise<void>((resolve) => (close = resolve));
  page.attach({
    reload: () => reloads++,
    closed,
    loaded: new Promise(() => {}),
    evaluate: () => Promise.resolve(null),
    showNotice() {},
  });
  assertEquals(await page.binding({ kind: "beat", visible: true }), {
    recovered: false,
    stopped: false,
  });
  assertEquals(await page.binding({ kind: "report", error: wire("page.failed") }), {
    did: "reload-page",
  });
  assertEquals(reloads, 1);
  assertEquals(recorded, ["page.failed"]);
  close();
  await closed;
  await Promise.resolve();
  assertEquals(await page.binding({ kind: "beat", visible: true }), null, "closed, it is gone");
});

Deno.test("window: a shown window binds the watchdog and a render window does not", async () => {
  const source = await PageSource.open({
    read: () => Promise.resolve({ script: "", second: "", styles: "" }),
    make: () => Promise.resolve("<!doctype html><p>page</p>"),
  });
  const shell = new HeadlessShell();
  const core = {
    receive: () => Promise.resolve(null),
    next: () => Promise.resolve(null),
    announceBuild: () => {},
  };
  // A window opener whose watchdogs write to a list, one shown window and one render window.
  const recorded: string[] = [];
  const open = windowOpener(shell, core, source, undefined, null, {
    record: (error) => recorded.push(error.code),
  });
  const shown = open();
  open(undefined, undefined, { hidden: true });
  const [first, render] = shell.windows;
  const binding = first?.specification.bindings?.[PAGE_WATCH_BINDING];
  assert(binding !== undefined, "the shown window's page can reach its watchdog");
  assertEquals(render?.specification.bindings?.[PAGE_WATCH_BINDING], undefined);
  // The page reports it can no longer run: the host reloads it through the shell.
  assertEquals(await binding({ kind: "report", error: wire("page.failed") }), {
    did: "reload-page",
  });
  assertEquals(first?.reloads, 1, "the shell reloaded the page without asking it");
  assertEquals(recorded, ["page.failed"]);
  shown.close();
  render?.close();
  await shown.closed;
  await source.close();
});

Deno.test("first load: a page that never loads is loaded again after the limit, and written", () => {
  const { dog, reloads, recorded, pass } = harness();
  dog.expectLoad();
  pass(PAGE_FIRST_LOAD_MS - 1);
  dog.check();
  assertEquals(reloads.length, 0, "a slow page just under the limit is left alone");
  pass(1);
  dog.check();
  assertEquals(reloads.length, 1);
  assertEquals(recorded, [{ code: "page.first-load", did: "reload-page", part: "page" }]);
  // The new load gets its own full limit, not the rest of the old one.
  pass(PAGE_FIRST_LOAD_MS - 1);
  dog.check();
  assertEquals(reloads.length, 1);
});

Deno.test("first load: a page that loads late, just before the limit, and beats is never loaded again", () => {
  const { dog, reloads, recorded, pass, gaveUp } = harness();
  dog.expectLoad();
  pass(PAGE_FIRST_LOAD_MS - 1);
  assertEquals(dog.hear({ kind: "beat", visible: true }), { recovered: false, stopped: false });
  pass(3_000);
  dog.hear({ kind: "beat", visible: true });
  dog.check();
  assertEquals([reloads.length, recorded.length, gaveUp()], [0, 0, 0]);
});

Deno.test("first load: a missing load event is no failure when the beat arrives", () => {
  const { dog, reloads, pass } = harness();
  dog.expectLoad();
  pass(20_000);
  dog.hear({ kind: "beat", visible: true });
  // Far past the limit, beats keep coming, so the page is watched as any other.
  for (let beat = 0; beat < 100; beat++) {
    pass(1_000);
    dog.hear({ kind: "beat", visible: true });
    dog.check();
  }
  assertEquals(reloads.length, 0);
});

Deno.test("first load: a page that loaded but never beats gets the hidden window's time, then a try", () => {
  const { dog, reloads, pass } = harness();
  dog.expectLoad();
  pass(30_000);
  dog.loaded();
  pass(PAGE_FIRST_LOAD_MS + 1_000);
  dog.check();
  assertEquals(reloads.length, 0, "loaded, it is not loaded again for the first limit");
  pass(PAGE_HIDDEN_SILENT_MS);
  dog.check();
  assertEquals(reloads.length, 1);
});

Deno.test("first load: a load event of an earlier try does not stretch a later one", () => {
  const { dog, reloads, pass } = harness();
  dog.expectLoad();
  pass(PAGE_FIRST_LOAD_MS);
  dog.check();
  dog.loaded();
  pass(PAGE_FIRST_LOAD_MS);
  dog.check();
  assertEquals(reloads.length, 2);
});

Deno.test("first load: repeated failure stops after the tries, writes it and shows the notice once", () => {
  const { dog, reloads, recorded, pass, gaveUp } = harness();
  dog.expectLoad();
  for (let turn = 0; turn < PAGE_FIRST_LOAD_TRIES + 3; turn++) {
    pass(PAGE_FIRST_LOAD_MS);
    dog.check();
  }
  assertEquals(reloads.length, PAGE_FIRST_LOAD_TRIES - 1, "the first load and two more");
  assertEquals(recorded.map((entry) => entry.code), [
    "page.first-load",
    "page.first-load",
    "page.not-loading",
  ]);
  assertEquals(recorded.at(-1)?.did, "stopped");
  assertEquals(gaveUp(), 1);
  // The notice's Try again loads the page afresh; its beat is watched as any page's, and not
  // told the reloads stopped.
  assertEquals(dog.hear({ kind: "beat", visible: true }), { recovered: true, stopped: false });
  pass(5_000);
  dog.check();
  assertEquals(reloads.length, PAGE_FIRST_LOAD_TRIES, "then the silence watch reloads it");
});

Deno.test("first load: the reloads in a minute are shared, so a page cannot be loaded in a loop", () => {
  const { dog, reloads, recorded, pass, gaveUp } = harness();
  // Three silent reloads in under a minute use up the budget.
  for (let turn = 0; turn < 3; turn++) {
    dog.hear({ kind: "beat", visible: true });
    pass(5_000);
    dog.check();
  }
  assertEquals(reloads.length, 3);
  dog.expectLoad();
  pass(PAGE_FIRST_LOAD_MS);
  dog.check();
  assertEquals(reloads.length, 3, "not loaded again");
  assertEquals(recorded.at(-1)?.code, "page.looping");
  assertEquals(gaveUp(), 1);
});

Deno.test("first load: a page that leaves by its own choice is waited for as a load", () => {
  const { dog, reloads, pass } = harness();
  dog.hear({ kind: "beat", visible: true });
  dog.hear({ kind: "leaving" });
  pass(PAGE_FIRST_LOAD_MS);
  dog.check();
  assertEquals(reloads.length, 1);
});

Deno.test("watched page: a first page that never loads is loaded again, and the notice is shown at the end", async () => {
  let time = 5_000_000;
  const reloads: number[] = [];
  const notices: unknown[] = [];
  const recorded: string[] = [];
  let gaveUp = 0;
  const page = watchedPage((error) => recorded.push(error.code), () => time, () => gaveUp++);
  const closed = new Promise<void>(() => {});
  page.attach({
    reload: () => reloads.push(time),
    closed,
    loaded: new Promise<void>(() => {}),
    evaluate: () => Promise.resolve(null),
    showNotice: (notice) => notices.push(notice),
  });
  // The timer of the real watch ticks every second; the clock is the test's, so a tick sees it.
  for (let turn = 0; turn < 4; turn++) {
    time += PAGE_FIRST_LOAD_MS;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
  }
  assertEquals(reloads.length, 2);
  assertEquals(notices.length, 1);
  assertEquals(gaveUp, 1);
  assertEquals(recorded.at(-1), "page.not-loading");
});

Deno.test("watched page: a window closed while waiting is never loaded again", async () => {
  let time = 7_000_000;
  const reloads: number[] = [];
  const notices: unknown[] = [];
  const page = watchedPage(() => {}, () => time);
  let close = () => {};
  const closed = new Promise<void>((resolve) => (close = resolve));
  page.attach({
    reload: () => reloads.push(time),
    closed,
    loaded: new Promise<void>(() => {}),
    evaluate: () => Promise.resolve(null),
    showNotice: (notice) => notices.push(notice),
  });
  close();
  await closed;
  time += PAGE_FIRST_LOAD_MS * 5;
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  assertEquals([reloads.length, notices.length], [0, 0]);
});

Deno.test("window: a shown window that never loads is loaded again by the shell, and --measure ends honestly", async () => {
  const source = await PageSource.open({
    read: () => Promise.resolve({ script: "", second: "", styles: "" }),
    make: () => Promise.resolve("<!doctype html><p>page</p>"),
  });
  const shell = new HeadlessShell();
  const core = {
    receive: () => Promise.resolve(null),
    next: () => Promise.resolve(null),
    announceBuild: () => {},
  };
  let gaveUp = 0;
  const open = windowOpener(shell, core, source, undefined, null, {
    record: () => {},
    gaveUp: () => gaveUp++,
  });
  const shown = open();
  const first = shell.windows[0];
  const binding = first?.specification.bindings?.[PAGE_WATCH_BINDING];
  assert(binding !== undefined);
  // A first beat is the page proving it runs: the watch moves on and does not reload it.
  assertEquals(await binding({ kind: "beat", visible: true }), {
    recovered: false,
    stopped: false,
  });
  assertEquals([first?.reloads, first?.notices.length, gaveUp], [0, 0, 0]);
  shown.close();
  await shown.closed;
  await source.close();
});

Deno.test("not loading notice: says the work is safe first, and names a way out that exists on each system", () => {
  for (const os of ["windows", "darwin", "linux", "freebsd", ""]) {
    const notice = pageNotLoadingNotice(os);
    assert(notice.lines[0]?.startsWith("Your work is safe"), "the work is safe comes first");
    assertEquals(notice.retry, "Try again");
    const text = notice.lines.join(" ");
    assert(!text.includes("\u2014") && !text.includes(" - "), "no dashes as punctuation");
  }
  assert(pageNotLoadingNotice("windows").lines.join(" ").includes("system tray"));
  assert(pageNotLoadingNotice("windows").lines.join(" ").includes("Quit Notorious"));
  assert(pageNotLoadingNotice("darwin").lines.join(" ").includes("menu bar"));
  assert(pageNotLoadingNotice("linux").lines.join(" ").includes("close this window"));
});

Deno.test("watched page: a load that is a blank page's does not stretch the wait, a real page's does", async () => {
  for (const [protocol, reloads] of [["about:", 1], ["http:", 0], [null, 1]] as const) {
    let time = 9_000_000;
    let count = 0;
    const page = watchedPage(() => {}, () => time);
    page.attach({
      reload: () => count++,
      closed: new Promise<void>(() => {}),
      loaded: Promise.resolve(),
      evaluate: () => Promise.resolve({ ok: true, value: protocol }),
      showNotice() {},
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    time += PAGE_FIRST_LOAD_MS + 1_000;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    assertEquals(count, reloads, `${protocol}`);
  }
});
