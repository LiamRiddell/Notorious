/**
 * @module
 * The one tooltip controller (design specification 4.6, #1698): the delay, the grace shared by
 * every controller, one tooltip on screen, and the hides on leave, press, key, pan, Escape and an
 * open surface; hostile ids and events change nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  hearDismissals,
  TOOLTIP_DELAY_MS,
  TOOLTIP_GRACE_MS,
  type TooltipClock,
  TooltipController,
  TooltipGroup,
} from "../module.ts";

/**
 * A clock a test steps by hand.
 */
function steppedClock(): TooltipClock & { advance(ms: number): void } {
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  return {
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => void (timers = timers.filter((entry) => entry !== timer));
    },
    advance(ms) {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      for (const timer of due) timer.run();
    },
  };
}

/**
 * A key press as the page's listeners hear it (a Deno test has no KeyboardEvent).
 */
function keydown(key: string): Event {
  return Object.assign(new Event("keydown"), { key });
}

/**
 * A controller, what it told, and its clock, in a group of its own.
 */
function setup(group = new TooltipGroup(), clock = steppedClock()) {
  const shown: (string | null)[] = [];
  const controller = new TooltipController((id) => shown.push(id), clock, group);
  return { shown, controller, clock, group };
}

Deno.test("tooltip controller: the kit's delay, the next trigger at once within the grace, a key focus at once", () => {
  const { shown, controller, clock } = setup();
  // The kit's one delay and grace: the reference whiteboard's measured 318 to 357 ms, and 300
  // (fiveStars 02).
  assertEquals([TOOLTIP_DELAY_MS, TOOLTIP_GRACE_MS], [357, 300]);
  controller.hover("select");
  clock.advance(TOOLTIP_DELAY_MS - 1);
  assertEquals(shown, [], "not before the delay");
  clock.advance(1);
  assertEquals(shown, ["select"]);
  controller.hover("note");
  assertEquals(shown.at(-1), "note", "the next at once");
  controller.leave();
  clock.advance(TOOLTIP_GRACE_MS - 1);
  controller.hover("sticky");
  assertEquals(shown.at(-1), "sticky", "within the grace");
  controller.leave();
  clock.advance(TOOLTIP_GRACE_MS + 1);
  controller.hover("frame");
  assertEquals(shown.at(-1), null, "after the grace it waits again");
  clock.advance(TOOLTIP_DELAY_MS);
  assertEquals(shown.at(-1), "frame");
  controller.leave();
  clock.advance(10_000);
  controller.focus("line");
  assertEquals(shown.at(-1), "line", "a key focus shows at once");
});

Deno.test("tooltip controller: an open surface hides it and keeps it hidden", () => {
  const { shown, controller, clock } = setup();
  controller.focus("line");
  controller.block(true);
  assertEquals(shown.at(-1), null);
  controller.hover("select");
  controller.focus("select");
  clock.advance(10_000);
  assertEquals(shown.at(-1), null, "none while it is open");
  controller.block(false);
  controller.hover("select");
  clock.advance(TOOLTIP_DELAY_MS);
  assertEquals(shown.at(-1), "select", "and again once it is shut");
});

Deno.test("tooltip controller: a press, Escape, a key and a pan hide it; a pressed trigger stays quiet until the pointer leaves", () => {
  const { shown, controller, clock } = setup();
  controller.hover("a");
  clock.advance(TOOLTIP_DELAY_MS);
  controller.press();
  assertEquals(shown.at(-1), null, "a press hides it");
  controller.hover("a");
  clock.advance(10_000);
  assertEquals(shown.at(-1), null, "the pressed trigger shows nothing while the pointer rests");
  controller.leave();
  controller.hover("a");
  clock.advance(TOOLTIP_DELAY_MS);
  assertEquals(shown.at(-1), "a", "after the pointer left it shows again");
  controller.escape();
  assertEquals(shown.at(-1), null, "Escape hides it");
  controller.focus("a");
  assertEquals(shown.at(-1), null, "and its trigger stays quiet");
  controller.focus("b");
  assertEquals(shown.at(-1), "b", "another trigger shows at once");
  controller.key();
  assertEquals(shown.at(-1), null, "a key hides it");
  controller.hover("c");
  clock.advance(TOOLTIP_DELAY_MS);
  controller.pan();
  assertEquals(shown.at(-1), null, "a pan hides it");
  // A press before the delay ends keeps that trigger from showing at all.
  controller.leave();
  clock.advance(10_000);
  controller.hover("d");
  controller.press();
  clock.advance(TOOLTIP_DELAY_MS);
  assertEquals(shown.at(-1), null, "a press mid-delay cancels it");
});

Deno.test("tooltip controller: one tooltip on screen across controllers, one grace for all", () => {
  const group = new TooltipGroup();
  const clock = steppedClock();
  const rail = setup(group, clock);
  const island = setup(group, clock);
  rail.controller.hover("rail");
  clock.advance(TOOLTIP_DELAY_MS);
  assertEquals(rail.shown.at(-1), "rail");
  island.controller.hover("island");
  assertEquals(island.shown.at(-1), "island", "at once, within the grace of the rail's");
  assertEquals(rail.shown.at(-1), null, "the rail's is hidden for it");
  assertEquals([rail.controller.shown, island.controller.shown], [null, "island"], "one shows");
  island.controller.close();
  rail.controller.close();
});

Deno.test("tooltip controller: hostile ids show nothing", () => {
  const { shown, controller, clock } = setup();
  for (const value of VALUE_EDGES) {
    if (typeof value === "string") continue;
    Reflect.apply(controller.hover, controller, [value]);
    Reflect.apply(controller.focus, controller, [value]);
  }
  clock.advance(10_000);
  assertEquals(controller.shown, null, "a hostile id shows nothing");
  assertEquals(shown, []);
  // A prototype name is an id like any other, shown and hidden as one.
  for (const word of PROTOTYPE_WORDS) {
    controller.hover(word);
    clock.advance(TOOLTIP_DELAY_MS);
    assertEquals(controller.shown, word);
    controller.leave();
  }
});

Deno.test("tooltip controller: the dismissals are heard on the target and stop when told", () => {
  const { shown, controller, clock } = setup();
  const target = new EventTarget();
  const stop = hearDismissals(controller, target);
  // Each case shows one tooltip afresh, sends one event and expects it hidden.
  const showOne = () => {
    controller.leave();
    clock.advance(10_000);
    controller.hover("x");
    clock.advance(TOOLTIP_DELAY_MS);
    assertEquals(shown.at(-1), "x");
  };
  showOne();
  target.dispatchEvent(new Event("pointerdown"));
  assertEquals(shown.at(-1), null, "a press");
  showOne();
  target.dispatchEvent(keydown("a"));
  assertEquals(shown.at(-1), null, "a key");
  showOne();
  target.dispatchEvent(keydown("Escape"));
  assertEquals(shown.at(-1), null, "Escape");
  controller.hover("x");
  controller.focus("x");
  assertEquals(shown.at(-1), null, "Escape leaves the trigger quiet");
  showOne();
  target.dispatchEvent(new Event("wheel"));
  assertEquals(shown.at(-1), null, "a wheel");
  showOne();
  target.dispatchEvent(new Event("scroll"));
  assertEquals(shown.at(-1), null, "a scroll");
  // Stopped, the target's events reach nothing.
  stop();
  showOne();
  target.dispatchEvent(new Event("pointerdown"));
  assert(shown.at(-1) === "x", "nothing is heard after stopping");
});
