/**
 * @module
 * Holding Shift hides the context toolbar (#101): Shift alone held past the delay hides it and
 * its release shows it; Shift tapped, Shift with a click or another key, an open editor and a
 * window losing focus never leave it hidden. Hostile: repeated keys, a release never heard.
 */
import { assertEquals } from "@std/assert";
import { PEEK_DELAY_MS, type PeekKey, ShiftPeek } from "../src/shiftPeek.ts";

/**
 * A peek over a fake clock, recording every hide and show.
 */
function peek(editing = false) {
  // Timers run when the clock passes them; each peek call is recorded.
  const calls: boolean[] = [];
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  let now = 0;
  const made = new ShiftPeek({
    later: (run, ms) => {
      const timer = { at: now + ms, run, live: true };
      timers.push(timer);
      return () => void (timer.live = false);
    },
    peek: (hidden) => void calls.push(hidden),
    editing: () => editing,
  });
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers.filter((one) => one.live && one.at <= now)) {
      timer.live = false;
      timer.run();
    }
  };
  return { made, calls, advance };
}

/**
 * A key press with no modifiers but those given.
 */
function key(name: string, fields: Partial<PeekKey> = {}): PeekKey {
  return { key: name, ctrlKey: false, altKey: false, metaKey: false, repeat: false, ...fields };
}

Deno.test("shift peek: held past the delay hides the toolbar, and the release shows it", () => {
  const { made, calls, advance } = peek();
  made.keydown(key("Shift"));
  advance(PEEK_DELAY_MS - 1);
  assertEquals(calls, [], "not before the delay");
  advance(1);
  assertEquals(calls, [true]);
  assertEquals(made.hidden, true);
  // Held, the key repeats; nothing more happens.
  made.keydown(key("Shift", { repeat: true }));
  made.keyup(key("Shift"));
  assertEquals(calls, [true, false]);
  assertEquals(made.hidden, false);
});

Deno.test("shift peek: tapped, or used with a click or a key, it hides nothing", () => {
  const tapped = peek();
  tapped.made.keydown(key("Shift"));
  tapped.advance(50);
  tapped.made.keyup(key("Shift"));
  tapped.advance(500);
  assertEquals(tapped.calls, []);
  const clicked = peek();
  clicked.made.keydown(key("Shift"));
  clicked.advance(40);
  clicked.made.pointerdown();
  clicked.advance(500);
  assertEquals(clicked.calls, [], "Shift and a click is a modifier");
  const chord = peek();
  chord.made.keydown(key("Shift"));
  chord.made.keydown(key("A", { ctrlKey: true }));
  chord.advance(500);
  assertEquals(chord.calls, [], "Shift in a chord");
  // Shift pressed while Ctrl is held is a chord too.
  const ctrl = peek();
  ctrl.made.keydown(key("Shift", { ctrlKey: true }));
  ctrl.advance(500);
  assertEquals(ctrl.calls, []);
});

Deno.test("shift peek: a click after the toolbar hid keeps it hidden until Shift comes up", () => {
  const { made, calls, advance } = peek();
  made.keydown(key("Shift"));
  advance(PEEK_DELAY_MS);
  made.pointerdown();
  assertEquals(calls, [true]);
  made.keyup(key("Shift"));
  assertEquals(calls, [true, false]);
});

Deno.test("shift peek: an editor keeps the keys; blur and Escape bring the toolbar back", () => {
  const editing = peek(true);
  editing.made.keydown(key("Shift"));
  editing.advance(500);
  assertEquals(editing.calls, [], "typing a capital letter hides nothing");
  const blurred = peek();
  blurred.made.keydown(key("Shift"));
  blurred.advance(PEEK_DELAY_MS);
  // The window loses focus with Shift down: its release will never be heard.
  blurred.made.blur();
  assertEquals(blurred.calls, [true, false]);
  blurred.made.keyup(key("Shift"));
  assertEquals(blurred.calls, [true, false], "a late release changes nothing");
  const escaped = peek();
  escaped.made.keydown(key("Shift"));
  escaped.advance(PEEK_DELAY_MS);
  escaped.made.keydown(key("Escape"));
  assertEquals(escaped.calls, [true, false]);
  // Other keys up do nothing; a wait blurred away never fires.
  const waiting = peek();
  waiting.made.keydown(key("Shift"));
  waiting.made.keyup(key("a"));
  waiting.made.blur();
  waiting.advance(500);
  assertEquals(waiting.calls, []);
});
