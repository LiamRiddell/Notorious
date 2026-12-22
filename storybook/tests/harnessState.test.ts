/// <reference lib="dom" />
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  announceHarness,
  HARNESS_MARKER,
  HARNESS_PROPERTY,
  HARNESS_STARTING_PROPERTY,
  type MarkedState,
  publishHarness,
  readHarness,
  waitForHarness,
} from "../harness/harnessState.ts";

/**
 * A state with only the marker, which is all publishing and reading look at; a full state
 * needs the page's canvas, which a test without a page does not have.
 */
function stubState(): MarkedState {
  return { marker: HARNESS_MARKER };
}

Deno.test("harness state: published, read and taken back", () => {
  const target = {};
  const state = stubState();
  const unpublish = publishHarness(target, state);
  assertEquals(readHarness(target), state);
  // It does not show up when the window's properties are listed.
  assertEquals(Object.keys(target), []);
  unpublish();
  assertEquals(readHarness(target), undefined);
});

Deno.test("harness state: an earlier harness never takes back a later one", () => {
  const target = {};
  const first = publishHarness(target, stubState());
  const later = stubState();
  publishHarness(target, later);
  first();
  assertEquals(readHarness(target), later);
});

Deno.test("harness state: a value without the marker, or inherited, is never read", () => {
  for (const value of VALUE_EDGES) {
    const target = { [HARNESS_PROPERTY]: value };
    assertEquals(readHarness(target), undefined);
  }
  const inherited = Object.create({ [HARNESS_PROPERTY]: stubState() });
  assertEquals(readHarness(inherited), undefined);
  assertEquals(Reflect.apply(readHarness, undefined, [null]), undefined);
});

Deno.test("harness state: waiting finds a harness published later", async () => {
  const target = {};
  setTimeout(() => publishHarness(target, stubState()), 30);
  const state = await waitForHarness(target, 2_000);
  assertEquals(state.marker, HARNESS_MARKER);
});

Deno.test("harness state: waiting refuses after its time, whatever the time asked", async () => {
  for (const timeout of [0, -5, Number.NaN, 20]) {
    await assertRejects(
      () => waitForHarness({}, timeout),
      Error,
      "no story harness",
    );
  }
  assert(true);
});

Deno.test("harness state: hostile: a marker under another name, or a look-alike, is never read", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const target = JSON.parse(`{"${word}": {"marker": "${HARNESS_MARKER}"}}`);
      assertEquals(readHarness(target), undefined, word);
      const lookAlike = {
        [HARNESS_PROPERTY]: { marker: `${HARNESS_MARKER}\u200b` },
      };
      assertEquals(readHarness(lookAlike), undefined);
    }
    // A state published on an object with inherited names is still read as itself.
    const target = Object.create(null);
    const state = stubState();
    publishHarness(target, state);
    assertEquals(readHarness(target), state);
  });
});

Deno.test("harness state: a mount under way is waited for past the time, not cut off", async () => {
  const target = {};
  const settle = announceHarness(target);
  // The mount takes longer than the wait's time, as a renderer does on a loaded machine.
  setTimeout(() => {
    publishHarness(target, stubState());
    settle();
  }, 120);
  const state = await waitForHarness(target, 20);
  assertEquals(state.marker, HARNESS_MARKER);
  // Settled, the mark is gone.
  assertEquals(Object.hasOwn(target, HARNESS_STARTING_PROPERTY), false);
});

Deno.test("harness state: a mount that fails is refused with its own reason", async () => {
  const target = {};
  const settle = announceHarness(target);
  setTimeout(() => settle(new Error("no WebGL")), 10);
  await assertRejects(() => waitForHarness(target, 2_000), Error, "no WebGL");
  // With nothing under way any more, a later wait refuses after its time.
  await assertRejects(
    () => waitForHarness(target, 20),
    Error,
    "no story harness",
  );
});

Deno.test("harness state: an earlier mount's mark never takes back a later one's", async () => {
  const target = {};
  const first = announceHarness(target);
  const later = announceHarness(target);
  first();
  assertEquals(Object.hasOwn(target, HARNESS_STARTING_PROPERTY), true);
  setTimeout(() => {
    publishHarness(target, stubState());
    later();
  }, 30);
  assertEquals((await waitForHarness(target, 10)).marker, HARNESS_MARKER);
});

Deno.test("harness state: hostile: a mark that is not a mount's is never waited on", async () => {
  for (
    const value of [...VALUE_EDGES, { marker: HARNESS_MARKER }, {
      done: Promise.resolve(),
    }]
  ) {
    const target = { [HARNESS_STARTING_PROPERTY]: value };
    await assertRejects(
      () => waitForHarness(target, 20),
      Error,
      "no story harness",
    );
  }
  const inherited = Object.create({
    [HARNESS_STARTING_PROPERTY]: {
      marker: HARNESS_MARKER,
      done: new Promise(() => {}),
    },
  });
  await assertRejects(
    () => waitForHarness(inherited, 20),
    Error,
    "no story harness",
  );
});

Deno.test("harness state: a mount that never finishes, replaced by one that does, is passed over", async () => {
  const target = {};
  // The first mount hangs, as one taken down mid start can; the second publishes.
  announceHarness(target);
  const waiting = waitForHarness(target, 50);
  const later = announceHarness(target);
  setTimeout(() => {
    publishHarness(target, stubState());
    later();
  }, 80);
  assertEquals((await waiting).marker, HARNESS_MARKER);
});

Deno.test("harness state: a dropped mount's mark, settled again and then failed, takes back nothing later", async () => {
  // A mount dropped for the next story is settled by its cleanup and again when it finishes, or
  // fails after it was dropped; the next mount's mark stays (#1403).
  const target = {};
  const old = announceHarness(target);
  old();
  const next = announceHarness(target);
  old();
  old(new Error("the old mount failed after it was dropped"));
  assertEquals(Object.hasOwn(target, HARNESS_STARTING_PROPERTY), true);
  setTimeout(() => {
    publishHarness(target, stubState());
    next();
  }, 30);
  assertEquals((await waitForHarness(target, 10)).marker, HARNESS_MARKER);
  assertEquals(Object.hasOwn(target, HARNESS_STARTING_PROPERTY), false);
});

Deno.test("harness state: an earlier mount that publishes after a later one takes both away (#1403)", () => {
  // Why a dropped mount must not publish: its state goes over the later one's, and taking its
  // own back leaves the page with none, so the later story's play finds no harness.
  const target = {};
  const later = stubState();
  publishHarness(target, later);
  const unpublishEarlier = publishHarness(target, stubState());
  unpublishEarlier();
  assertEquals(readHarness(target), undefined);
});
