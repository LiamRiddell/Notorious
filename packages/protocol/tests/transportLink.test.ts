/**
 * The transport link (ADR-0032, #1444): many connections over one MessagePort, a message the
 * board worker sends to several of them in one task crossing once for all of them, each
 * connection's own messages in order, and every close, closed link and malformed frame met
 * with a closed connection or a logged refusal, never a crash.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import {
  eventually,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import { ownField } from "@notorious/validation";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  LINK_FRAMES,
  readServerMessage,
  type Transport,
  TransportLink,
  TransportLinkServer,
} from "../module.ts";

/**
 * Both ends of a link over a real MessageChannel, every connection the server end accepts in
 * `accepted` with what it heard from the moment it opened in `serverHeard`, and a way to close
 * both ends after the test.
 */
function linked(): {
  readonly client: TransportLink;
  readonly server: TransportLinkServer;
  readonly accepted: Transport[];
  readonly serverHeard: Map<Transport, unknown[]>;
  readonly close: () => void;
} {
  const channel = new MessageChannel();
  const accepted: Transport[] = [];
  const serverHeard = new Map<Transport, unknown[]>();
  const client = new TransportLink(channel.port1);
  const server = new TransportLinkServer(channel.port2, (transport) => {
    accepted.push(transport);
    serverHeard.set(transport, heard(transport));
  });
  return {
    client,
    server,
    accepted,
    serverHeard,
    close: () => {
      client.close();
      server.close();
    },
  };
}

/**
 * Runs `body` with the error log routed away from the terminal, and answers its lines.
 */
async function quietly(body: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await body();
  } finally {
    restore();
  }
  return lines;
}

/**
 * Every message a transport hears, in order.
 */
function heard(transport: Transport): unknown[] {
  const messages: unknown[] = [];
  transport.onMessage((message) => messages.push(message));
  return messages;
}

Deno.test("link: each connection's messages reach its own end, both ways, in order", async () => {
  const { client, accepted, serverHeard, close } = linked();
  try {
    const first = client.connect();
    const second = client.connect();
    const firstHeard = heard(first);
    const secondHeard = heard(second);
    // Both connections speak at once over the one port; each server end hears only its own.
    first.send({ type: "hello", id: 1 });
    second.send({ type: "hello", id: 1 });
    first.send({ type: "subscribe", id: 2 });
    await eventually(() => accepted.length === 2, "two connections");
    const [one, two] = accepted;
    assert(one !== undefined && two !== undefined);
    const oneHeard = present(serverHeard.get(one));
    const twoHeard = present(serverHeard.get(two));
    await eventually(() => oneHeard.length === 2, "the first two messages");
    assertEquals(oneHeard, [{ type: "hello", id: 1 }, { type: "subscribe", id: 2 }]);
    await eventually(() => twoHeard.length === 1, "the second's hello");
    one.send("welcome one");
    two.send("welcome two");
    await eventually(() => firstHeard.length + secondHeard.length === 2, "replies");
    assertEquals([firstHeard, secondHeard], [["welcome one"], ["welcome two"]]);
    assertEquals(client.connections, 2);
  } finally {
    close();
  }
});

Deno.test("link: one message sent to fifty connections in a task crosses once for all of them", async () => {
  const { client, server, accepted, close } = linked();
  try {
    const ends = Array.from({ length: 50 }, () => client.connect());
    const heardBy = ends.map(heard);
    await eventually(() => accepted.length === 50, "fifty connections");
    const before = client.counts;
    const postedBefore = server.counts.posted;
    // As the board actor flushes a batch: the same changes, locks and presence to every member.
    const changes = { type: "changes", board: "b", seq: 1, update: new Uint8Array(4096) };
    const locks = { type: "locks", board: "b", set: [], released: [] };
    const presence = { type: "presence", board: "b", presence: [] };
    for (const end of accepted) for (const message of [changes, locks, presence]) end.send(message);
    await eventually(() => heardBy.every((messages) => messages.length === 3), "the batch");
    assertEquals(server.counts.posted - postedBefore, 1, "one batch posted");
    assertEquals(client.counts.received - before.received, 3, "three frames, not 150");
    assertEquals(client.counts.delivered - before.delivered, 150);
    // Every connection holds the one copy, so it is read once (readServerMessage keeps its read).
    const first = heardBy[0]?.[0];
    for (const messages of heardBy) {
      assertStrictEquals(messages[0], first);
      assertEquals(messages.map((message) => ownField(message, "type")), [
        "changes",
        "locks",
        "presence",
      ]);
    }
  } finally {
    close();
  }
});

Deno.test("link: a shared message never jumps ahead of what a connection was sent before it", async () => {
  const { client, accepted, close } = linked();
  try {
    const [left, right] = [client.connect(), client.connect()];
    const leftHeard = heard(left);
    const rightHeard = heard(right);
    await eventually(() => accepted.length === 2, "two connections");
    const [one, two] = accepted;
    assert(one !== undefined && two !== undefined);
    const shared = { type: "presence", board: "b", presence: [] };
    // The right connection is sent a reply of its own first, then the shared message, then the
    // shared one is sent to it again: each keeps its own order.
    one.send(shared);
    two.send({ type: "done", id: 9, seq: null });
    two.send(shared);
    one.send({ type: "done", id: 3, seq: null });
    two.send(shared);
    await eventually(() => leftHeard.length === 2 && rightHeard.length === 3, "all five");
    assertEquals(leftHeard, [shared, { type: "done", id: 3, seq: null }]);
    assertEquals(rightHeard, [{ type: "done", id: 9, seq: null }, shared, shared]);
  } finally {
    close();
  }
});

Deno.test("link: a connection closed from either end is closed at both, once", async () => {
  const { client, accepted, serverHeard, close } = linked();
  try {
    const fromClient = client.connect();
    const fromServer = client.connect();
    let clientClosed = 0;
    fromServer.onClose(() => clientClosed++);
    fromClient.send({ type: "hello" });
    fromServer.send({ type: "hello" });
    await eventually(() => accepted.length === 2, "two connections");
    const [serverOfFirst, serverOfSecond] = accepted;
    assert(serverOfFirst !== undefined && serverOfSecond !== undefined);
    let serverClosed = 0;
    serverOfFirst.onClose(() => serverClosed++);
    const late = present(serverHeard.get(serverOfFirst));
    const before = late.length;
    fromClient.close();
    fromClient.close();
    serverOfSecond.close();
    await eventually(() => serverClosed === 1 && clientClosed === 1, "closes");
    // What is sent on a closed connection goes nowhere, and nothing is heard on it again.
    fromClient.send({ type: "late" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assertEquals(late.length, before);
    assertEquals([serverClosed, clientClosed, client.connections], [1, 1, 0]);
  } finally {
    close();
  }
});

Deno.test("link: a link closed, or let go, ends or silences its connections and refuses new ones", async () => {
  const { client, server, close } = linked();
  try {
    const open = client.connect();
    let ended = 0;
    open.onClose(() => ended++);
    client.close();
    assertEquals(ended, 1);
    // A connection made on a closed link is told closed as soon as it listens.
    const late = client.connect();
    let lateEnded = 0;
    late.onClose(() => lateEnded++);
    await eventually(() => lateEnded === 1, "the late connection closed");
    late.send({ type: "hello" });
    assertEquals(server.connections, 0);
  } finally {
    close();
  }
  const other = linked();
  try {
    const held = other.client.connect();
    let ended = 0;
    held.onClose(() => ended++);
    // Let go: the worker behind it is gone, and the holder closes the connection in its words.
    other.client.detach();
    held.send({ type: "hello" });
    assertEquals(ended, 0);
    held.close();
    assertEquals(ended, 1);
  } finally {
    other.close();
  }
});

Deno.test("link: a message the port cannot clone ends only its own connection", async () => {
  const { client, accepted, close } = linked();
  try {
    const [good, bad] = [client.connect(), client.connect()];
    const goodHeard = heard(good);
    let badClosed = 0;
    bad.onClose(() => badClosed++);
    await eventually(() => accepted.length === 2, "two connections");
    const [one, two] = accepted;
    assert(one !== undefined && two !== undefined);
    const lines = await quietly(async () => {
      one.send({ type: "done", id: 1, seq: null });
      two.send({ type: "done", run: () => 1 });
      await eventually(() => goodHeard.length === 1 && badClosed === 1, "one sent, one closed");
    });
    assert(lines.length >= 1, "the message that could not be cloned is logged");
    assertEquals(goodHeard, [{ type: "done", id: 1, seq: null }]);
  } finally {
    close();
  }
});

/**
 * The values of every type that a port can carry: all but functions and symbols.
 */
const CLONEABLE_EDGES = VALUE_EDGES.filter((value) =>
  typeof value !== "function" && typeof value !== "symbol"
);

/**
 * Frames no link sends: wrong shapes, numbers that name no connection, kinds that do not exist.
 */
function hostileFrames(): unknown[] {
  return [
    ...CLONEABLE_EDGES,
    ...PROTOTYPE_WORDS,
    [],
    [1],
    [1, 0],
    [1, 0, "x", "extra"],
    ...NUMERIC_EDGES.map((id) => [id, LINK_FRAMES.message, { type: "hello" }]),
    ...PROTOTYPE_WORDS.map((word) => [word, LINK_FRAMES.open, null]),
    [1, 7, null],
    [1, -1, null],
    [[1], LINK_FRAMES.open, null],
    [["__proto__"], LINK_FRAMES.message, null],
    [[1, 2.5], LINK_FRAMES.message, null],
  ];
}

Deno.test("link: hostile: malformed batches and frames from either side are logged and dropped", async () => {
  await expectPrototypeUntouched(async () => {
    // Speaking to the server end by hand, as a faulty core would.
    const toServer = new MessageChannel();
    const accepted: Transport[] = [];
    const server = new TransportLinkServer(toServer.port2, (transport) => accepted.push(transport));
    // Speaking to the client end by hand, as a faulty board worker would.
    const toClient = new MessageChannel();
    const client = new TransportLink(toClient.port2);
    const end = client.connect();
    const endHeard = heard(end);
    try {
      const lines = await quietly(async () => {
        for (const batch of [...CLONEABLE_EDGES, "batch", { length: 1 }]) {
          toServer.port1.postMessage(batch);
          toClient.port1.postMessage(batch);
        }
        toServer.port1.postMessage(hostileFrames());
        toClient.port1.postMessage(hostileFrames());
        // Opened twice, or out of order, a connection is opened once.
        toServer.port1.postMessage([[5, LINK_FRAMES.open, null], [5, LINK_FRAMES.open, null]]);
        toServer.port1.postMessage([[3, LINK_FRAMES.open, null]]);
        await eventually(() => accepted.length === 1, "connection 5 opened");
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      assert(lines.length > 10, `each malformed batch or frame is logged (${lines.length})`);
      assertEquals(accepted.length, 1);
      assertEquals(endHeard, []);
      // A message for a connection that was never opened, or closed, is dropped.
      toServer.port1.postMessage([[4, LINK_FRAMES.message, { type: "hello" }], [
        9,
        LINK_FRAMES.close,
        null,
      ]]);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assertEquals(server.connections, 1);
    } finally {
      client.close();
      server.close();
      toServer.port1.close();
      toClient.port1.close();
    }
  });
});

Deno.test("link: oversized: a 16 MB message and a batch of 10,000 frames cross whole", async () => {
  const { client, accepted, close } = linked();
  try {
    const end = client.connect();
    const endHeard = heard(end);
    await eventually(() => {
      end.send({ type: "ping" });
      return accepted.length === 1;
    }, "a connection");
    const [one] = accepted;
    assert(one !== undefined);
    const big = { type: "changes", update: new Uint8Array(16 * 1024 * 1024) };
    one.send(big);
    for (let index = 0; index < 10_000; index++) one.send({ type: "done", id: index, seq: null });
    await eventually(() => endHeard.length === 10_001, "every message");
    const first = endHeard[0];
    assert(typeof first === "object" && first !== null && "update" in first);
    assertEquals(endHeard.at(-1), { type: "done", id: 9_999, seq: null });
  } finally {
    close();
  }
});

Deno.test("readServerMessage: the same message object read twice is read once, the same value", () => {
  const message = { type: "done", id: 1, seq: 4 };
  const first = readServerMessage(message);
  assert(first.ok);
  assertStrictEquals(readServerMessage(message), first);
  // A message that does not read is refused the same way again, and a copy is read on its own.
  const bad = { type: "done", id: -1, seq: null };
  const refused = readServerMessage(bad);
  assert(!refused.ok);
  assertStrictEquals(readServerMessage(bad), refused);
  assert(readServerMessage({ ...message }) !== first);
  // Values that are not objects are read each time and keep nothing.
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS]) assert(!readServerMessage(value).ok);
});

Deno.test("link: a batch of slow messages is delivered in slices with the thread's other work between, and in order", async () => {
  const { client, accepted, close } = linked();
  try {
    const end = client.connect();
    const messages: number[] = [];
    // Each message costs 3 ms to take in, as an import of a part of a bulk update does.
    end.onMessage((message) => {
      messages.push(Number(ownField(message, "number")));
      const until = performance.now() + 3;
      while (performance.now() < until);
    });
    await eventually(() => accepted.length === 1, "one connection");
    const [server] = accepted;
    assert(server !== undefined);
    // Thirty messages sent in one task cross as one batch.
    for (let number = 0; number < 30; number++) server.send({ type: "changes", number });
    let turnsBetween = 0;
    const tick = setInterval(() => {
      if (messages.length > 0 && messages.length < 30) turnsBetween++;
    }, 0);
    await eventually(() => messages.length === 30, "every message");
    clearInterval(tick);
    assertEquals(
      messages,
      Array.from({ length: 30 }, (_value, number) => number),
      "in the order sent",
    );
    assert(turnsBetween > 0, "other work ran before the last message was delivered");
    // A batch that arrives while the link rests joins the end of what waits.
    for (let number = 30; number < 60; number++) server.send({ type: "changes", number });
    await new Promise((done) => setTimeout(done, 0));
    for (let number = 60; number < 70; number++) server.send({ type: "changes", number });
    await eventually(() => messages.length === 70, "the later batches");
    assertEquals(messages, Array.from({ length: 70 }, (_value, number) => number));
  } finally {
    close();
  }
});

Deno.test("link: closing the link while it rests drops what waits and throws nothing", async () => {
  const { client, accepted, close } = linked();
  try {
    const end = client.connect();
    let count = 0;
    end.onMessage(() => {
      count++;
      const until = performance.now() + 3;
      while (performance.now() < until);
    });
    await eventually(() => accepted.length === 1, "one connection");
    const [server] = accepted;
    assert(server !== undefined);
    for (let number = 0; number < 40; number++) server.send({ type: "changes", number });
    await eventually(() => count > 0, "the first slice");
    client.close();
    await new Promise((done) => setTimeout(done, 100));
    assert(count < 40, `${count} delivered`);
  } finally {
    close();
  }
});

Deno.test("link: a queue of small port messages is a stall too, so the budget is counted across them", async () => {
  const { client, accepted, close } = linked();
  try {
    const end = client.connect();
    const messages: number[] = [];
    // Each message costs 3 ms to take in, and each crosses the port as a batch of its own.
    end.onMessage((message) => {
      messages.push(Number(ownField(message, "number")));
      const until = performance.now() + 3;
      while (performance.now() < until);
    });
    await eventually(() => accepted.length === 1, "one connection");
    const [server] = accepted;
    assert(server !== undefined);
    let timerRanAt = -1;
    setTimeout(() => {
      timerRanAt = messages.length;
    }, 0);
    // A microtask between sends makes each its own batch, so thirty port messages queue at once.
    for (let number = 0; number < 30; number++) {
      server.send({ type: "changes", number });
      await Promise.resolve();
    }
    await eventually(() => messages.length === 30, "every message");
    assertEquals(messages, Array.from({ length: 30 }, (_value, number) => number), "in order");
    assert(timerRanAt >= 0 && timerRanAt < 30, `a timer ran after ${timerRanAt} of 30 messages`);
  } finally {
    close();
  }
});
