/**
 * @module
 * The timer's setup (#1908): the fields read as typed (whole minutes 0 to 360, seconds 0 to 59, a
 * length from 10 seconds to 6 hours), each problem is named in words, the presets are 1, 3, 5, 10
 * and 15 minutes, the chime choice is kept on the device and reads on for anything unreadable, the
 * setup draws on the island's material with its fields, chips, switch and Start, and the minute
 * left is said once as the time crosses it. Hostile: fractions, signs, exponents, markup, huge
 * numbers, a storage that throws and a value that is not the shape.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { DeviceStorage } from "@notorious/app/plugin";
import { MINUTE_LEFT_MS, timerStep } from "../src/boardTimerCard.tsx";
import { type ShownTimer, startTimer } from "../src/boardTimer.ts";
import { islandKeyProps, islandSpace } from "../src/timerIslandKeys.ts";
import { escapeCloses, submitSetup, TimerSetup } from "../src/timerSetup.tsx";
import {
  CHIME_KEY,
  keepChime,
  readChime,
  readSetup,
  TIMER_PRESETS,
} from "../src/timerSetupModel.ts";
import { TimerSetupStore } from "../src/timerSetupStore.ts";

/**
 * A device storage in memory, or one that throws.
 */
function storage(initial: Record<string, string> = {}, throws = false): DeviceStorage {
  const held = new Map(Object.entries(initial));
  return {
    getItem: (key) => {
      if (throws) throw new DOMException("blocked", "SecurityError");
      return held.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (throws) throw new DOMException("full", "QuotaExceededError");
      held.set(key, value);
    },
  };
}

Deno.test("setup: a length of 1 minute 30 seconds, from the presets or the fields", () => {
  assertEquals(readSetup("1", "30"), { ok: true, minutes: 1, seconds: 30 });
  assertEquals(readSetup("", "45"), { ok: true, minutes: 0, seconds: 45 });
  assertEquals(readSetup(" 5 ", ""), { ok: true, minutes: 5, seconds: 0 });
  assertEquals(readSetup("360", "0"), { ok: true, minutes: 360, seconds: 0 });
  assertEquals([...TIMER_PRESETS], [1, 3, 5, 10, 15]);
  for (const count of TIMER_PRESETS) assertEquals(readSetup(String(count), "0").ok, true);
});

Deno.test("setup: 5 seconds and 6 hours 1 second are refused, each with its reason", () => {
  assertEquals(readSetup("0", "5"), { ok: false, problem: "short" });
  assertEquals(readSetup("0", "0"), { ok: false, problem: "short" });
  assertEquals(readSetup("", ""), { ok: false, problem: "short" });
  assertEquals(readSetup("360", "1"), { ok: false, problem: "long" });
  assertEquals(readSetup("361", "0"), { ok: false, problem: "minutes" });
  assertEquals(readSetup("1", "60"), { ok: false, problem: "seconds" });
});

Deno.test("setup: hostile field text reads as a problem and never throws", () => {
  const hostile = [
    "1.5",
    "-1",
    "+3",
    "1e2",
    "0x10",
    "Infinity",
    "NaN",
    "٣",
    "<b>1</b>",
    "9".repeat(5_000),
  ];
  for (const text of [...hostile, ...PROTOTYPE_WORDS]) {
    assertEquals(readSetup(text, "0"), { ok: false, problem: "minutes" }, text.slice(0, 20));
    assertEquals(readSetup("1", text), { ok: false, problem: "seconds" }, text.slice(0, 20));
  }
});

Deno.test("setup: the chime is on until turned off, and the choice is kept on the device", () => {
  const kept = storage();
  assertEquals(readChime(kept), true);
  keepChime(kept, false);
  assertEquals(kept.getItem(CHIME_KEY), '{"on":false}');
  assertEquals(readChime(kept), false);
  keepChime(kept, true);
  assertEquals(readChime(kept), true);
  assertEquals(readChime(null), true);
});

Deno.test("setup: an unreadable kept chime reads as on, and a storage that refuses is survived", () => {
  const unreadable = [
    "",
    "{",
    "null",
    "[]",
    '{"on":"no"}',
    '{"on":0}',
    '{"off":true}',
    "x".repeat(100),
  ];
  for (const raw of unreadable) {
    assertEquals(readChime(storage({ [CHIME_KEY]: raw })), true, raw);
  }
  const refusing = storage({}, true);
  assertEquals(readChime(refusing), true);
  keepChime(refusing, false);
});

Deno.test("setup: draws as a floating island form with fields, presets, a chime switch and Start", () => {
  const markup = renderToStaticMarkup(
    <TimerSetup onStart={() => {}} onClose={() => {}} chime onChime={() => {}} />,
  );
  assertStringIncludes(markup, "data-timer-setup");
  assertStringIncludes(markup, "nui-float");
  assertStringIncludes(markup, "rounded-[var(--radius-island)]");
  assertStringIncludes(markup, "p-[var(--space-3)]");
  assertStringIncludes(markup, 'aria-label="Timer setup"');
  for (const words of ["Minutes", "Seconds", "Chime", "Start"]) assertStringIncludes(markup, words);
  for (const preset of ["1 minute", "3 minutes", "5 minutes", "10 minutes", "15 minutes"]) {
    assertStringIncludes(markup, preset);
  }
  // The 5 minute preset is the one pressed at first.
  assertEquals(markup.match(/aria-pressed="true"/g)?.length, 1);
  assertStringIncludes(markup, 'type="submit"');
  assert(!markup.includes("at least 10 seconds"), "no problem shown at first");
});

/**
 * The setup drawn to markup with the fields starting at `minutes`.
 */
function setupMarkup(minutes: string): string {
  return renderToStaticMarkup(
    <TimerSetup
      onStart={() => {}}
      onClose={() => {}}
      chime
      onChime={() => {}}
      initial={{ minutes, seconds: "0" }}
    />,
  );
}

Deno.test("setup: the dialog holds the form, which holds the fields and Start, so Enter submits", () => {
  const markup = setupMarkup("5");
  // A form may not take the dialog role (axe aria-allowed-role), so the dialog is a div that holds it.
  assert(!/<form[^>]*role="dialog"/.test(markup), "no role on the form");
  assert(/<div[^>]*role="dialog"[^>]*data-timer-setup/.test(markup), "the dialog is a div");
  const dialog = markup.indexOf('role="dialog"');
  const open = markup.indexOf("<form");
  const close = markup.indexOf("</form>");
  assert(dialog >= 0 && dialog < open && open < close, "the form sits inside the dialog");
  const inside = markup.slice(open, close);
  // Both fields and the submit button are in the form, so a key press in a field submits it.
  assertEquals(inside.match(/<input/g)?.length, 2);
  assertEquals(inside.match(/type="submit"/g)?.length, 1);
});

Deno.test("setup: Start is the one primary button and the last of its row, whichever chip is pressed", () => {
  for (const minutes of ["5", "10", "7", ""]) {
    const markup = setupMarkup(minutes);
    const buttons = [...markup.matchAll(/<button[^>]*>/g)].map((match) => match[0]);
    const primary = buttons.filter((tag) => tag.includes('data-variant="default"'));
    assertEquals(primary.length, 1, `one primary button at ${minutes}`);
    assert(buttons.at(-1)?.includes('type="submit"') === true, `Start last at ${minutes}`);
    // Every chip is an outline Button, so none comes before the primary as a primary itself.
    for (const chip of buttons.filter((tag) => tag.includes("aria-pressed"))) {
      assertStringIncludes(chip, 'data-variant="outline"');
    }
    assertEquals(buttons.filter((tag) => tag.includes("aria-pressed")).length, 5);
  }
});

Deno.test("setup: the chip that matches the fields is the one pressed, and none when no chip does", () => {
  assertEquals(setupMarkup("5").match(/aria-pressed="true"/g)?.length, 1);
  assertEquals(setupMarkup("15").match(/aria-pressed="true"/g)?.length, 1);
  assertEquals(setupMarkup("7").match(/aria-pressed="true"/g)?.length ?? 0, 0);
  assertEquals(setupMarkup("<b>").match(/aria-pressed="true"/g)?.length ?? 0, 0);
});

Deno.test("setup: Enter starts a length that reads, and says the problem of one that does not", () => {
  const started: [number, number][] = [];
  const start = (minutes: number, seconds: number) => void started.push([minutes, seconds]);
  assertEquals(submitSetup("1", "30", start), null);
  assertEquals(started, [[1, 30]]);
  assertEquals(submitSetup("0", "5", start), "short");
  assertEquals(submitSetup("360", "1", start), "long");
  assertEquals(submitSetup("abc", "0", start), "minutes");
  assertEquals(submitSetup("361", "0", start), "minutes");
  assertEquals(submitSetup("__proto__", "constructor", start) !== null, true);
  assertEquals(started.length, 1, "nothing started for a length that does not read");
});

Deno.test("setup: Escape closes and takes the key; no other key does", () => {
  let closed = 0;
  const taken: string[] = [];
  const event = (key: string) => ({
    key,
    preventDefault: () => void taken.push("prevent"),
    stopPropagation: () => void taken.push("stop"),
  });
  assertEquals(escapeCloses(event("Escape"), () => closed++), true);
  assertEquals([closed, taken], [1, ["prevent", "stop"]]);
  for (const key of ["Enter", "escape", "Esc", "", " ", "Tab"]) {
    assertEquals(escapeCloses(event(key), () => closed++), false, key);
  }
  assertEquals(closed, 1);
  assertEquals(taken.length, 2);
});

Deno.test("setup: the chime switch shows its state, and a field's text is only text", () => {
  const off = renderToStaticMarkup(
    <TimerSetup onStart={() => {}} onClose={() => {}} chime={false} onChime={() => {}} />,
  );
  assertStringIncludes(off, 'aria-checked="false"');
  const odd = renderToStaticMarkup(
    <TimerSetup
      onStart={() => {}}
      onClose={() => {}}
      chime
      onChime={() => {}}
      initial={{ minutes: "<script>alert(1)</script>", seconds: "0" }}
    />,
  );
  assert(!odd.includes("<script>"), "the field text is escaped");
});

Deno.test("setup store: open and close, and each focus ask counts again", () => {
  const store = new TimerSetupStore();
  let heard = 0;
  const stop = store.subscribe(() => heard++);
  store.setOpen(true);
  store.setOpen(true);
  assertEquals(store.state, { open: true, focusAsked: 0 });
  store.askFocus();
  assertEquals(store.state, { open: false, focusAsked: 1 });
  store.askFocus();
  assertEquals(store.state.focusAsked, 2);
  assertEquals(heard, 3);
  stop();
  store.setOpen(true);
  assertEquals(heard, 3);
});

Deno.test("one minute left is said once, as the time crosses it, and time up clears when it runs again", () => {
  assertEquals(timerStep(61_000, 60_000, false), "minute");
  assertEquals(timerStep(MINUTE_LEFT_MS + 1, MINUTE_LEFT_MS - 999, false), "minute");
  // Already under a minute, or still over it: nothing.
  assertEquals(timerStep(60_000, 59_000, false), null);
  assertEquals(timerStep(120_000, 119_000, false), null);
  assertEquals(timerStep(30_000, 29_000, false), null);
  // The end.
  assertEquals(timerStep(1_000, 0, false), "end");
  assertEquals(timerStep(0, 0, true), null);
  assertEquals(timerStep(0, 60_000, true), "clear");
  // Crossing straight to the end says the end, not the minute.
  assertEquals(timerStep(61_000, 0, false), "end");
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    assert([null, "end", "minute", "clear"].includes(timerStep(value, value, false)));
  }
});

Deno.test("island: Space on the focused island pauses a running own timer and resumes a paused one", () => {
  const running: ShownTimer = { timer: startTimer(5, 0), owner: "s1", name: "Sam", own: true };
  const paused: ShownTimer = {
    ...running,
    timer: { left: 20_000, length: 60_000, paused: true, at: 0 },
  };
  assertEquals(islandSpace(" ", true, running, 30_000), { command: "app.timer.pause", input: {} });
  assertEquals(islandSpace(" ", true, paused, 20_000), { command: "app.timer.resume", input: {} });
  // A press on a button of the island, another key, someone else's timer and an ended one run nothing.
  assertEquals(islandSpace(" ", false, running, 30_000), null);
  for (const key of ["Enter", "Escape", "Space", "", "p", "ArrowRight"]) {
    assertEquals(islandSpace(key, true, running, 30_000), null, key);
  }
  assertEquals(islandSpace(" ", true, { ...running, own: false }, 30_000), null);
  assertEquals(islandSpace(" ", true, running, 0), null);
  assertEquals(islandSpace(" ", true, running, Number.NaN), null);
});

Deno.test("island: the card takes focus by script and keeps its own keys", () => {
  const shown: ShownTimer = { timer: startTimer(5, 0), owner: "s1", name: "Sam", own: true };
  const runs: string[] = [];
  const props = islandKeyProps(shown, 30_000, (call) => void runs.push(call.command));
  assertEquals(props.tabIndex, -1);
  const island = {};
  let prevented = 0;
  const press = (key: string, target: object) =>
    props.onKeyDown({ key, target, currentTarget: island, preventDefault: () => prevented++ });
  press(" ", island);
  press(" ", {});
  press("a", island);
  assertEquals(runs, ["app.timer.pause"]);
  assertEquals(prevented, 1);
});
