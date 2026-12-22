/**
 * @module
 * The fence on a loaded board's port (`boardFence.ts`): an answer lets go of its fence and every
 * one asked before it; the wait runs out on a board worker that never answers; the port's end
 * lets go of every fence and of any asked later. Hostile: answers that are no whole number, name
 * no fence or carry prototype words, and a port that throws when posted to.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BoardFence, FENCE_WAIT_MS } from "../module.ts";

/**
 * A fence whose port records what was posted on it.
 */
function fenceWithPort(waitMs = 5_000): { fence: BoardFence; posted: unknown[] } {
  const posted: unknown[] = [];
  return { fence: new BoardFence((message) => posted.push(message), waitMs), posted };
}

/**
 * Whether `promise` has settled after the queue has had a turn.
 */
async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

Deno.test("board fence: an answer lets go of its fence and every one asked before", async () => {
  const { fence, posted } = fenceWithPort();
  const first = fence.ask();
  const second = fence.ask();
  const third = fence.ask();
  assertEquals(posted, [{ fence: 1 }, { fence: 2 }, { fence: 3 }]);
  assertEquals(fence.heard({ fenced: 2 }), true);
  assertEquals([await settled(first), await settled(second), await settled(third)], [
    true,
    true,
    false,
  ]);
  assertEquals(fence.waiting, 1);
  fence.heard({ fenced: 3 });
  assert(await settled(third));
  assertEquals(fence.waiting, 0);
});

Deno.test("board fence: a board worker that never answers is waited for no longer than the wait", async () => {
  assertEquals(FENCE_WAIT_MS, 1_000);
  const { fence } = fenceWithPort(20);
  const started = performance.now();
  await fence.ask();
  assert(performance.now() - started >= 15);
  assertEquals(fence.waiting, 0);
  // An answer after the wait ran out lets go of nothing and changes nothing.
  assertEquals(fence.heard({ fenced: 1 }), true);
});

Deno.test("board fence: the port's end lets go of every fence, and of any asked after", async () => {
  const { fence, posted } = fenceWithPort();
  const waiting = [fence.ask(), fence.ask()];
  fence.release();
  for (const ask of waiting) assert(await settled(ask));
  assert(await settled(fence.ask()));
  // Nothing more is asked on a port that has ended.
  assertEquals(posted.length, 2);
});

Deno.test("board fence: hostile: answers that name no fence let go of nothing", async () => {
  const { fence } = fenceWithPort();
  const asked = fence.ask();
  const hostile: unknown[] = [
    { fenced: "1" },
    { fenced: 0.5 },
    { fenced: Number.NaN },
    { fenced: -1 },
    { fenced: 0 },
    { fenced: 2 ** 53 },
    { fenced: null },
    ...PROTOTYPE_WORDS.map((word) => ({ fenced: word })),
  ];
  for (const answer of hostile) assertEquals(fence.heard(answer), true, JSON.stringify(answer));
  assertEquals(await settled(asked), false);
  // What is no answer at all is not taken as one.
  for (const other of [null, 7, "fenced", new Uint8Array([1]), { saved: 1 }, { fence: 1 }]) {
    assertEquals(fence.heard(other), false);
  }
  // An inherited `fenced` is no answer either.
  assertEquals(fence.heard(Object.create({ fenced: 1 })), false);
  assertEquals(await settled(asked), false);
  fence.heard({ fenced: 1 });
  assert(await settled(asked));
  await expectPrototypeUntouched(() => fence.heard({ fenced: "__proto__" }));
});

Deno.test("board fence: hostile: a port that throws when asked is not waited on", async () => {
  const fence = new BoardFence(() => {
    throw new Error("the port is closed");
  });
  assert(await settled(fence.ask()));
  assertEquals(fence.waiting, 0);
});

Deno.test("board fence: edge: many fences asked at once settle with one answer", async () => {
  const { fence } = fenceWithPort();
  const asks = Array.from({ length: 10_000 }, () => fence.ask());
  fence.heard({ fenced: 10_000 });
  await Promise.all(asks);
  assertEquals(fence.waiting, 0);
});
