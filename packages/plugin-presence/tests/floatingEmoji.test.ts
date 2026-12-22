/**
 * @module
 * Floating emoji on the person's board (#984, ADR-0237). Ordinary: the sender counts up, the
 * watcher hears a new count once, the commands reach the board's part. Boundary: exactly the gap
 * passes, a join sets a baseline and shows nothing, the count starting again, the shown cap. Hostile:
 * an agent, an emoji outside the set, a pointer off the board, prototype names as sessions, a
 * clock that goes backwards, a thousand people at once, and a quicker command refused by name.
 */
import "#plugin-words";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import {
  FLOAT_GAP_MS,
  type Floating,
  FLOATING_EMOJI,
  MAX_FLOATING_SHOWN,
  MAX_FLOATS,
} from "@notorious/protocol";
import {
  driftFor,
  FLOAT_DRIFT,
  type Floater,
  FloatingSender,
  FloatingWatcher,
} from "../src/floatingEmoji.ts";
import { PageCommandError, type PresenceEntry } from "@notorious/app/plugin";
import { emojiName, flightFrames } from "../src/floatingEmojiLayer.tsx";
import { PRESENCE_HANDLERS } from "../src/presenceHandlers.ts";
import { PresenceShownStore } from "../src/presenceShown.ts";
import { type StandInPart, standInPart } from "./presenceHost.ts";

/**
 * A string of the code points given, so a look-alike is written as numbers and no glyph.
 */
function codes(...points: number[]): string {
  return String.fromCodePoint(...points);
}

/**
 * Someone on the board who last floated `floating`, pointing at `cursor`.
 */
function entry(
  session: string,
  floating?: Floating,
  kind: PresenceEntry["kind"] = "person",
  cursor: PresenceEntry["cursor"] = { x: 10, y: 20 },
): PresenceEntry {
  return { session, name: session, kind, cursor, selection: [], ...(floating ? { floating } : {}) };
}

Deno.test("sender: counts up from 1 and refuses one inside the gap", () => {
  const sender = new FloatingSender();
  assertEquals(sender.send("thumbs_up", 1_000), { emoji: "thumbs_up", count: 1 });
  assertEquals(sender.send("fire", 1_000 + FLOAT_GAP_MS - 1), null);
  assertEquals(sender.send("fire", 1_000 + FLOAT_GAP_MS), { emoji: "fire", count: 2 });
  assertEquals(
    sender.send("fire", 1_000 + 2 * FLOAT_GAP_MS),
    { emoji: "fire", count: 3 },
    "same twice",
  );
});

Deno.test("sender: a clock that goes back or is not a number opens nothing", () => {
  const sender = new FloatingSender();
  assertEquals(sender.send("thumbs_up", 5_000)?.count, 1);
  assertEquals(sender.send("thumbs_up", 4_000), null);
  for (const now of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(sender.send("thumbs_up", now), null);
  }
  assertEquals(sender.send("thumbs_up", 5_000 + FLOAT_GAP_MS)?.count, 2);
});

Deno.test("watcher: a join sets the baseline, a new count shows once", () => {
  const watcher = new FloatingWatcher();
  assertEquals(watcher.heard([entry("a", { emoji: "party", count: 7 })], 0), [], "joined: nothing");
  assertEquals(watcher.heard([entry("a", { emoji: "party", count: 7 })], 10), [], "unchanged");
  const heard = watcher.heard([entry("a", { emoji: "surprised", count: 8 })], 1_000);
  assertEquals(heard, [{ session: "a", emoji: "surprised", at: { x: 10, y: 20 } }]);
  assertEquals(
    watcher.heard([entry("a", { emoji: "surprised", count: 8 })], 1_100),
    [],
    "heard once",
  );
});

Deno.test("watcher: a count that starts again, in either direction, is a new emoji", () => {
  const watcher = new FloatingWatcher();
  watcher.heard([entry("a", { emoji: "thumbs_up", count: MAX_FLOATS })], 0);
  assertEquals(watcher.heard([entry("a", { emoji: "thumbs_up", count: 1 })], 1_000).length, 1);
});

Deno.test("watcher: the gap is kept per person, and exactly the gap passes", () => {
  const watcher = new FloatingWatcher();
  watcher.heard([entry("a", { emoji: "thumbs_up", count: 1 }), entry("b")], 0);
  const first = watcher.heard([entry("a", { emoji: "thumbs_up", count: 2 }), entry("b")], 1_000);
  assertEquals(first.length, 1);
  const soon = watcher.heard(
    [entry("a", { emoji: "applause", count: 3 }), entry("b")],
    1_000 + 399,
  );
  assertEquals(soon, [], "too soon is passed over");
  const later = watcher.heard(
    [entry("a", { emoji: "applause", count: 4 }), entry("b", { emoji: "fire", count: 1 })],
    1_000 + FLOAT_GAP_MS,
  );
  assertEquals(later.map((one) => one.session), ["a", "b"]);
});

Deno.test("watcher: agents, off-board pointers and emoji outside the set are not shown", () => {
  const watcher = new FloatingWatcher();
  watcher.heard([entry("agent", undefined, "agent"), entry("away", undefined, "person", null)], 0);
  const forged = (count: number): PresenceEntry =>
    Object.assign(entry("odd"), { floating: { emoji: codes(0x1F44D, 0x1F3FD), count } });
  watcher.heard([forged(1)], 0);
  const heard = watcher.heard([
    entry("agent", { emoji: "thumbs_up", count: 1 }, "agent"),
    entry("away", { emoji: "thumbs_up", count: 1 }, "person", null),
    forged(2),
  ], 5_000);
  assertEquals(heard, []);
});

Deno.test("watcher: whoever left is forgotten, so coming back is a join", () => {
  const watcher = new FloatingWatcher();
  watcher.heard([entry("a", { emoji: "thumbs_up", count: 1 })], 0);
  watcher.heard([], 100);
  assertEquals(watcher.heard([entry("a", { emoji: "thumbs_up", count: 9 })], 200), []);
});

Deno.test("watcher: prototype names as sessions, and a thousand people at once", async () => {
  await expectPrototypeUntouched(() => {
    const watcher = new FloatingWatcher();
    const people = (count: number) =>
      [...PROTOTYPE_WORDS].map((word) => entry(word, { emoji: "fire", count }));
    watcher.heard(people(1), 0);
    assertEquals(watcher.heard(people(2), 1_000).length, PROTOTYPE_WORDS.length);
  });
  const watcher = new FloatingWatcher();
  const crowd = (count: number) =>
    Array.from({ length: 1_000 }, (_, i) => entry(`s${i}`, { emoji: "party", count }));
  watcher.heard(crowd(1), 0);
  assertEquals(watcher.heard(crowd(2), 1_000).length, 1_000);
});

Deno.test("drift: stays within the range, the same for the same number, never NaN", () => {
  for (let id = -50; id < 500; id++) {
    const drift = driftFor(id);
    assertEquals(Math.abs(drift) <= FLOAT_DRIFT, true, String(id));
    assertEquals(driftFor(id), drift);
  }
  for (const id of [Number.NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER]) {
    assertEquals(Math.abs(driftFor(id)) <= FLOAT_DRIFT, true, String(id));
  }
});

Deno.test("flight: with motion it rises, without it only fades", () => {
  const moving = flightFrames(10, false);
  assertEquals(moving.at(-1)?.opacity, 0);
  assertEquals(moving.some((frame) => String(frame.transform).includes("-120px")), true);
  const still = flightFrames(10, true);
  assertEquals(still.every((frame) => frame.transform === undefined), true);
  assertEquals(still.at(-1)?.opacity, 0);
  assertEquals(FLOATING_EMOJI.map(emojiName), [
    "Thumbs up",
    "Applause",
    "Celebration",
    "Laughing",
    "Surprised",
    "Thinking",
    "Fire",
    "Idea",
  ]);
});

Deno.test("shown: at most MAX_FLOATING_SHOWN rise at once, the oldest dropped; ending removes one", () => {
  const store = new PresenceShownStore();
  const by = {};
  const make = (id: number): Floater => ({ id, emoji: "fire", x: 0, y: 0, drift: 0, session: "s" });
  for (let id = 1; id <= MAX_FLOATING_SHOWN + 5; id++) store.addFloater(by, make(id));
  const shown = store.shown.floaters;
  assertEquals(shown.length, MAX_FLOATING_SHOWN);
  assertEquals(shown[0]?.id, 6);
  store.endFloater(6);
  store.endFloater(9_999);
  assertEquals(store.shown.floaters.length, MAX_FLOATING_SHOWN - 1);
  for (const floater of store.shown.floaters) store.endFloater(floater.id);
  assertEquals(store.shown.floaters, []);
});

/**
 * Runs presence command `name` with `input` through its handler on `port`.
 */
function run(name: string, input: unknown, port: StandInPart["port"]): void {
  const handler = PRESENCE_HANDLERS[name];
  if (handler === undefined) throw new RangeError(`no handler for ${name}`);
  handler.run(input, port);
}

Deno.test("commands: float_emoji reaches the board's part, a quicker one is refused by name", () => {
  const { board, port, part, shown } = standInPart();
  run("app.view.float_emoji", { emoji: "party" }, port);
  assertEquals(shown.shown.floaters.map((one) => one.emoji), ["party"]);
  assertEquals(part.presence().floating, { emoji: "party", count: 1 });
  run("app.view.emoji_picker", {}, port);
  assertEquals(shown.shown.emojiPickerOpen, true);
  run("app.view.emoji_picker", {}, port);
  assertEquals(shown.shown.emojiPickerOpen, false, "the picker key closes it again");
  assertThrows(() => run("app.view.float_emoji", { emoji: "party" }, port), PageCommandError);
  board.clock += FLOAT_GAP_MS;
  run("app.view.float_emoji", { emoji: "fire" }, port);
  assertEquals(shown.shown.floaters.length, 2);
  part.close();
});

Deno.test("commands: look-alike, unknown and malformed emoji are refused and nothing runs", () => {
  const { port, shown, part } = standInPart();
  // Each of these must fail the schema before the part is reached.
  const bad: unknown[] = [
    codes(0x1F44D),
    codes(0x1F44D, 0x1F3FD),
    codes(0x1F44D, 0x200B),
    codes(0x430),
    "THUMBS_UP",
    "",
    "<script>",
    ...PROTOTYPE_WORDS,
    7,
    null,
    ["thumbs_up"],
  ];
  for (const emoji of bad) {
    assertThrows(() => run("app.view.float_emoji", { emoji }, port), InputError);
  }
  assertThrows(() => run("app.view.float_emoji", {}, port), InputError);
  assertThrows(
    () => run("app.view.float_emoji", { emoji: "thumbs_up", extra: 1 }, port),
    InputError,
  );
  assertEquals(shown.shown.floaters, [], "nothing rose");
  assertEquals(part.presence().floating, undefined, "nothing was sent");
  part.close();
});
