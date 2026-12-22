/**
 * @module
 * The peek asked for with a glide (#771): nothing opens while the camera is still moving, the peek
 * opens once the camera has landed on the view it was sent to, and it is dropped when the camera
 * landed anywhere else. Boundary: the tolerance to a hundredth of a unit and a millionth of a
 * zoom. Hostile: ids named like inherited properties, a view that is not a number, a wait
 * replaced and called off, and the peek intent's `show`.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { ArrivalPeek, PeekIntent, type PeekTimers } from "../src/peekIntent.ts";

const VIEW = { x: 10, y: 20, zoom: 1 };

Deno.test("arrival peek: nothing opens while the camera glides, and the wait is kept", () => {
  const arrival = new ArrivalPeek();
  arrival.expect("card", VIEW);
  assertEquals(arrival.arrive(VIEW, true), null);
  assert(arrival.waiting);
  assertEquals(arrival.arrive(VIEW, false), "card");
  assert(!arrival.waiting);
});

Deno.test("arrival peek: opens once and then asks for nothing", () => {
  const arrival = new ArrivalPeek();
  arrival.expect("card", VIEW);
  assertEquals(arrival.arrive(VIEW, false), "card");
  assertEquals(arrival.arrive(VIEW, false), null);
});

Deno.test("arrival peek: a camera that landed elsewhere ends the wait with nothing opened", () => {
  const arrival = new ArrivalPeek();
  arrival.expect("card", VIEW);
  assertEquals(arrival.arrive({ x: 400, y: 20, zoom: 1 }, false), null);
  assert(!arrival.waiting);
  assertEquals(arrival.arrive(VIEW, false), null);
});

Deno.test("arrival peek: the tolerance is a hundredth of a unit and a millionth of a zoom", () => {
  const near = new ArrivalPeek();
  near.expect("card", VIEW);
  assertEquals(near.arrive({ x: 10.009, y: 19.991, zoom: 1.0000009 }, false), "card");
  const far = new ArrivalPeek();
  far.expect("card", VIEW);
  assertEquals(far.arrive({ x: 10.02, y: 20, zoom: 1 }, false), null);
  const zoomed = new ArrivalPeek();
  zoomed.expect("card", VIEW);
  assertEquals(zoomed.arrive({ x: 10, y: 20, zoom: 1.00001 }, false), null);
});

Deno.test("arrival peek: a second wait replaces the first and cancel drops it", () => {
  const arrival = new ArrivalPeek();
  arrival.expect("one", VIEW);
  arrival.expect("two", { x: 0, y: 0, zoom: 2 });
  assertEquals(arrival.arrive(VIEW, false), null);
  arrival.expect("three", VIEW);
  arrival.cancel();
  assert(!arrival.waiting);
  assertEquals(arrival.arrive(VIEW, false), null);
});

Deno.test("arrival peek: a view that is not a number never matches and never throws", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const arrival = new ArrivalPeek();
    arrival.expect("card", { x: bad, y: 0, zoom: 1 });
    assertEquals(arrival.arrive({ x: bad, y: 0, zoom: 1 }, false), null);
    arrival.expect("card", VIEW);
    assertEquals(arrival.arrive({ x: bad, y: 0, zoom: 1 }, false), null);
  }
});

Deno.test("arrival peek: ids named like inherited properties come back as given", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const arrival = new ArrivalPeek();
      arrival.expect(word, VIEW);
      assertEquals(arrival.arrive(VIEW, false), word);
    }
  });
});

/**
 * An intent whose timers never run, with a log of what it told the scene.
 */
function silent(): { intent: PeekIntent; log: string[] } {
  const log: string[] = [];
  const timers: PeekTimers = { after: () => () => {} };
  const intent = new PeekIntent(timers, {
    open: (id) => void log.push(`open ${id}`),
    close: () => void log.push("close"),
  });
  return { intent, log };
}

Deno.test("peek intent show: opens at once, replaces another peek and leaves the same card alone", () => {
  const { intent, log } = silent();
  intent.show("a");
  intent.show("a");
  assertEquals(intent.open, "a");
  intent.show("b");
  assertEquals(intent.open, "b");
  assertEquals(log, ["open a", "close", "open b"]);
  assert(intent.close());
  assertEquals(intent.open, null);
});

Deno.test("peek intent show: calls off a wait that was running for another card", () => {
  const log: string[] = [];
  let canceled = 0;
  const timers: PeekTimers = { after: () => () => void canceled++ };
  const intent = new PeekIntent(timers, {
    open: (id) => void log.push(`open ${id}`),
    close: () => void log.push("close"),
  });
  intent.hover("waiting");
  intent.show("shown");
  assertEquals(canceled, 1);
  assertEquals(log, ["open shown"]);
});
