/**
 * A board's batches on their way to the vault worker (#268): kept until a save confirms them,
 * sent again to a new vault worker, and never dropped on a confirmation that does not add up.
 */
import { assertEquals } from "@std/assert";
import { BOARD_END } from "@notorious/protocol";
import { BoardSink, type SinkPort } from "../module.ts";

/**
 * A port that records what is sent on it and lets the test answer.
 */
class FakePort implements SinkPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  sent: unknown[] = [];
  postMessage(message: unknown): void {
    this.sent.push(message);
  }
  answer(data: unknown): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

const batch = (value: number) => new Uint8Array([value]);

Deno.test("sink: batches are kept until a save confirms them", () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  for (const value of [1, 2, 3]) sink.send(batch(value));
  assertEquals(port.sent.length, 3);
  assertEquals(sink.unconfirmed, 3);
  port.answer({ saved: 2 });
  assertEquals(sink.unconfirmed, 1);
  port.answer({ saved: 3 });
  assertEquals(sink.unconfirmed, 0);
});

Deno.test("sink: a new vault worker is sent every batch not yet confirmed, in order", () => {
  const first = new FakePort();
  const sink = new BoardSink(first);
  for (const value of [1, 2, 3, 4]) sink.send(batch(value));
  first.answer({ saved: 1 });
  const second = new FakePort();
  sink.attach(second);
  assertEquals(second.sent, [batch(2), batch(3), batch(4)]);
  // The old port is no longer heard; the new one counts from its own start.
  first.answer({ saved: 4 });
  assertEquals(sink.unconfirmed, 3);
  second.answer({ saved: 2 });
  assertEquals(sink.unconfirmed, 1);
  sink.send(batch(5));
  second.answer({ saved: 4 });
  assertEquals(sink.unconfirmed, 0);
});

Deno.test("sink: a confirmation that does not add up drops nothing", () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  sink.send(batch(1));
  sink.send(batch(2));
  for (
    const junk of [
      null,
      "saved",
      { saved: -1 },
      { saved: 0 },
      { saved: 1.5 },
      { saved: "2" },
      { saved: Number.NaN },
      JSON.parse('{"__proto__": {"saved": 2}}'),
      batch(9),
    ]
  ) {
    port.answer(junk);
  }
  assertEquals(sink.unconfirmed, 2);
  // More confirmed than was sent clears what there is, and no more.
  port.answer({ saved: 50 });
  assertEquals(sink.unconfirmed, 0);
  sink.send(batch(3));
  assertEquals(sink.unconfirmed, 1);
});

Deno.test("sink: closing the board sends the end marker", () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  sink.end();
  assertEquals(port.sent, [BOARD_END]);
});

Deno.test("sink: a fence is answered on its port after every batch sent before it", () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  sink.send(batch(1));
  sink.send(batch(2));
  port.answer({ fence: 7 });
  assertEquals(port.sent, [batch(1), batch(2), { fenced: 7 }]);
  // A fence is no confirmation: the batches are still kept.
  assertEquals(sink.unconfirmed, 2);
});

Deno.test("sink: what the vault worker holds and the board lacks is handed on, from the port in use alone", () => {
  const taken: Uint8Array[] = [];
  const first = new FakePort();
  const sink = new BoardSink(first, null, (update) => taken.push(update));
  sink.send(batch(1));
  first.answer({ lacked: batch(7) });
  assertEquals(taken, [batch(7)]);
  assertEquals(sink.unconfirmed, 1, "it confirms nothing");
  for (const junk of [{ lacked: "7" }, { lacked: null }, { lacked: [7] }, { lacked: 7 }]) {
    first.answer(junk);
  }
  first.answer(JSON.parse('{"__proto__": {"lacked": [7]}}'));
  sink.attach(new FakePort());
  first.answer({ lacked: batch(8) });
  assertEquals(taken, [batch(7)]);
  // A content worker's sink takes nothing in, and says nothing.
  const other = new FakePort();
  new BoardSink(other);
  other.answer({ lacked: batch(9) });
  assertEquals(other.sent, []);
});

Deno.test("sink: the vault worker is told while the board still lacks what it was handed", () => {
  const waiting: (() => void)[] = [];
  let typing = false;
  const first = new FakePort();
  const sink = new BoardSink(first, null, (_update, taken) => {
    if (typing) waiting.push(taken);
    else taken();
  });
  first.answer({ lacked: batch(1) });
  assertEquals(first.sent, [{ lacking: false }], "taken in at once");
  // The board waits with two of them, for the person who is typing.
  typing = true;
  first.answer({ lacked: batch(2) });
  first.answer({ lacked: batch(3) });
  assertEquals(first.sent.slice(1), [{ lacking: true }, { lacking: true }]);
  waiting.shift()?.();
  assertEquals(first.sent.length, 3, "one still waits");
  // A new vault worker holds something the board lacks too, and hears it from now on.
  const second = new FakePort();
  sink.attach(second);
  sink.takeIn(batch(4));
  assertEquals(second.sent, [{ lacking: true }]);
  for (const taken of waiting.splice(0)) taken();
  assertEquals([first.sent.length, second.sent], [3, [{ lacking: true }, { lacking: false }]]);
});

Deno.test("sink: hostile: a fence that is no whole number above zero is not answered", () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  sink.send(batch(1));
  for (
    const junk of [
      { fence: 0 },
      { fence: -3 },
      { fence: 1.5 },
      { fence: "4" },
      { fence: Number.NaN },
      { fence: 2 ** 53 },
      { fence: null },
      JSON.parse('{"__proto__": {"fence": 2}}'),
      { fence: 1, saved: 1 },
    ]
  ) {
    port.answer(junk);
  }
  // Only the last asks a fence that is a whole number; it carries no confirmation with it.
  assertEquals(port.sent, [batch(1), { fenced: 1 }]);
  assertEquals(sink.unconfirmed, 1);
});

Deno.test("sink: a fence asked on a port the sink has left is not answered there", () => {
  const first = new FakePort();
  const sink = new BoardSink(first);
  sink.send(batch(1));
  const second = new FakePort();
  sink.attach(second);
  first.answer({ fence: 1 });
  assertEquals(first.sent, [batch(1)]);
  second.answer({ fence: 1 });
  assertEquals(second.sent, [batch(1), { fenced: 1 }]);
});

/**
 * Whether `promise` has settled once pending callbacks have run.
 */
async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

Deno.test("sink: a batch's promise settles once the vault worker keeps it, not before (ADR-0317)", async () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  const first = sink.send(batch(1));
  const second = sink.send(batch(2));
  assertEquals(await settled(first), false, "sent is not kept");
  assertEquals(sink.unkept, 2);
  port.answer({ kept: 1 });
  assertEquals(await settled(first), true);
  assertEquals(await settled(second), false);
  // A save keeps a batch too, and drops it from those waiting to be confirmed.
  port.answer({ saved: 2 });
  assertEquals(await settled(second), true);
  assertEquals([sink.unkept, sink.unconfirmed], [0, 0]);
});

Deno.test("sink: kept is not saved: a kept batch is still sent to a new vault worker", () => {
  const first = new FakePort();
  const sink = new BoardSink(first);
  sink.send(batch(1));
  first.answer({ kept: 1 });
  assertEquals(sink.unconfirmed, 1);
  const second = new FakePort();
  sink.attach(second);
  assertEquals(second.sent, [batch(1)]);
});

Deno.test("sink: a new vault worker is sent one batch with every change past the version it loaded", async () => {
  const first = new FakePort();
  const asked: Uint8Array[] = [];
  const sink = new BoardSink(first, (version) => {
    asked.push(version);
    return batch(99);
  });
  const waiting = [sink.send(batch(1)), sink.send(batch(2))];
  first.answer({ saved: 1 });
  const second = new FakePort();
  sink.attach(second, new Uint8Array([7]));
  assertEquals(asked, [new Uint8Array([7])]);
  // The catch-up stands for every batch so far, the confirmed one's changes included.
  assertEquals(second.sent, [batch(99)]);
  assertEquals(sink.unconfirmed, 1);
  sink.send(batch(3));
  second.answer({ kept: 1 });
  for (const promise of waiting) assertEquals(await settled(promise), true);
  second.answer({ saved: 1 });
  assertEquals(sink.unconfirmed, 1, "the batch after the catch-up still waits");
  second.answer({ saved: 2 });
  assertEquals(sink.unconfirmed, 0);
});

Deno.test("sink: adversarial: a catch-up that cannot be worked out sends every batch waiting instead", () => {
  const first = new FakePort();
  const sink = new BoardSink(first, () => {
    throw new Error("history before the cut");
  });
  for (const value of [1, 2]) sink.send(batch(value));
  const second = new FakePort();
  sink.attach(second, new Uint8Array([1]));
  assertEquals(second.sent, [batch(1), batch(2)]);
  // Without a version, or without a way to catch up, the batches waiting are sent as before.
  const third = new FakePort();
  sink.attach(third, null);
  assertEquals(third.sent, [batch(1), batch(2)]);
  const plain = new BoardSink(new FakePort());
  plain.send(batch(5));
  const fourth = new FakePort();
  plain.attach(fourth, new Uint8Array([1]));
  assertEquals(fourth.sent, [batch(5)]);
});

Deno.test("sink: hostile: a kept count that does not add up keeps no writer waiting less", async () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  const first = sink.send(batch(1));
  for (
    const junk of [
      { kept: 0 },
      { kept: -1 },
      { kept: 0.5 },
      { kept: "1" },
      { kept: Number.NaN },
      { kept: Number.POSITIVE_INFINITY },
      JSON.parse('{"__proto__": {"kept": 1}}'),
      { fence: 1, kept: 1 },
    ]
  ) {
    port.answer(junk);
  }
  assertEquals(await settled(first), false);
  // More kept than was sent keeps what there is and no more: a later batch still waits.
  port.answer({ kept: 40 });
  assertEquals(await settled(first), true);
  const second = sink.send(batch(2));
  assertEquals(await settled(second), false);
  port.answer({ kept: 41 });
  assertEquals(await settled(second), true);
});

Deno.test("sink: a kept count on a port the sink has left answers no writer", async () => {
  const first = new FakePort();
  const sink = new BoardSink(first);
  const waiting = sink.send(batch(1));
  const second = new FakePort();
  sink.attach(second);
  first.answer({ kept: 1 });
  assertEquals(await settled(waiting), false);
  second.answer({ kept: 1 });
  assertEquals(await settled(waiting), true);
});

Deno.test("sink: boundary: ten thousand batches kept and saved in steps leave nothing waiting", async () => {
  const port = new FakePort();
  const sink = new BoardSink(port);
  const waiting: Promise<void>[] = [];
  for (let index = 0; index < 10_000; index++) {
    waiting.push(sink.send(batch(index % 256)));
    if (index % 100 === 99) {
      port.answer({ kept: index + 1 });
      port.answer({ saved: index + 1 });
    }
  }
  await Promise.all(waiting);
  assertEquals([sink.unkept, sink.unconfirmed], [0, 0]);
});
