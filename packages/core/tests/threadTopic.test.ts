/**
 * @module
 * A thread through the Core API (#351, ADR-0056): the page posts the person's messages with
 * `thread.post`, reads pages back with `thread.read`, and follows `thread/<id>`, whose
 * snapshot is the thread's latest messages and whose events are each message posted, by the
 * person or an agent. Hostile text, thread ids and retried requests are refused by name or
 * kept as text.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  type CoreEvent,
  THREAD_MESSAGE,
  THREAD_MESSAGE_POSTED,
  THREAD_PAGE,
  THREAD_SNAPSHOT,
  THREAD_SNAPSHOT_PAGE,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { routeOf } from "../src/pageEventRoutes.ts";
import { ask, cursorNow, follow, nextEvent, refusalOf, send } from "../testing.ts";

const SCOUT = { kind: "agent", name: "Scout" } as const;

/**
 * A core with a vault open (unless `open` is false), and a bridge to it.
 */
async function withThreads(
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
  open = true,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-thread-topic-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    if (open) await core.createVault("Threads", join(root, "Documents"));
    await run(core, bridge);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A `thread.post` request from the page.
 */
function post(thread: string, text: string, kind = "message") {
  return { type: "thread.post", thread, text, kind };
}

/**
 * Every event the bridge holds after `cursor`, without waiting.
 */
async function eventsAfter(bridge: PageBridge, cursor: number): Promise<CoreEvent[]> {
  const now = await cursorNow(bridge);
  return now === cursor ? [] : (await bridge.next(cursor)).events;
}

Deno.test("thread topic: the snapshot carries the latest messages, and each post follows", async () => {
  await withThreads(async (core, bridge) => {
    const thread = newId();
    await core.personPost(thread, "Lay out Q3 by week", "request");
    const cursor = await cursorNow(bridge);
    await follow(bridge, `thread/${thread}`);
    const snapshot = THREAD_SNAPSHOT.read(
      (await nextEvent(bridge, cursor, "thread.snapshot")).data,
      "answer",
    );
    assertEquals(snapshot.thread, thread);
    assertEquals(snapshot.messages.map((message) => [message.kind, message.text]), [
      ["request", "Lay out Q3 by week"],
    ]);
    // The page posts as the person; the reply is the message as kept, and the topic hears it.
    const after = await cursorNow(bridge);
    const kept = THREAD_MESSAGE.read(
      await ask(bridge, post(thread, "  Week one first\r\n ")),
      "answer",
    );
    assertEquals([kept.author, kept.text], [{ kind: "person", name: "Sam" }, "Week one first"]);
    const heard = THREAD_MESSAGE_POSTED.read(
      (await nextEvent(bridge, after, "thread.message")).data,
      "answer",
    );
    assertEquals(heard, { thread, message: kept });
    // An agent's post reaches the same topic.
    const mark = await cursorNow(bridge);
    await core.threadPost({ thread, text: "Moved week one", kind: "message", author: SCOUT }, null);
    const agent = THREAD_MESSAGE_POSTED.read(
      (await nextEvent(bridge, mark, "thread.message")).data,
      "answer",
    );
    assertEquals([agent.message.author, agent.message.text], [SCOUT, "Moved week one"]);
  });
});

Deno.test("thread topic: thread.read pages back, and a snapshot holds only the latest page", async () => {
  await withThreads(async (core, bridge) => {
    const thread = newId();
    for (let index = 0; index < THREAD_SNAPSHOT_PAGE + 3; index++) {
      await core.personPost(thread, `Step ${index}`, "message");
    }
    // Posted many to a millisecond, they still read back in the order they were posted.
    const all = await core.threadRead(thread, null, 200, null);
    const texts = all.messages.map((message) => message.text);
    assertEquals(texts, texts.map((_text, index) => `Step ${index}`));
    const latest = THREAD_PAGE.read(
      await ask(bridge, { type: "thread.read", thread, before: null, limit: 2 }),
      "answer",
    );
    assertEquals(latest.messages.map((message) => message.text), [
      `Step ${THREAD_SNAPSHOT_PAGE + 1}`,
      `Step ${THREAD_SNAPSHOT_PAGE + 2}`,
    ]);
    assertEquals(latest.more, true);
    const before = latest.messages[0]?.id ?? null;
    const earlier = THREAD_PAGE.read(
      await ask(bridge, { type: "thread.read", thread, before, limit: 1 }),
      "answer",
    );
    assertEquals(earlier.messages.map((message) => message.text), [`Step ${THREAD_SNAPSHOT_PAGE}`]);
    const cursor = await cursorNow(bridge);
    await follow(bridge, `thread/${thread}`);
    const snapshot = THREAD_SNAPSHOT.read(
      (await nextEvent(bridge, cursor, "thread.snapshot")).data,
      "answer",
    );
    assertEquals([snapshot.messages.length, snapshot.more], [THREAD_SNAPSHOT_PAGE, true]);
    assertEquals(snapshot.messages.at(-1)?.text, `Step ${THREAD_SNAPSHOT_PAGE + 2}`);
  });
});

Deno.test("thread topic: a retried post is one message, and other threads hear nothing", async () => {
  await withThreads(async (core, bridge) => {
    const [thread, other] = [newId(), newId()];
    await follow(bridge, `thread/${other}`);
    const cursor = await cursorNow(bridge);
    const params = { thread, text: "hi", kind: "message" };
    const request = { type: "request", id: 77, method: "thread.post", params };
    const first = await bridge.receive(request);
    assert(first.ok, refusalOf(first));
    const again = await bridge.receive(request);
    assertEquals(again, first, "a retry is answered with the first answer");
    assertEquals((await core.threadRead(thread, null, 50, null)).messages.length, 1);
    const reused = await bridge.receive({
      ...request,
      params: { ...params, text: "something else" },
    });
    assert(!reused.ok, "an id reused for another post is refused");
    assertEquals(await eventsAfter(bridge, cursor), [], "the other thread's topic stays quiet");
  });
});

Deno.test("thread topic: empty text, odd threads and no vault are refused by name", async () => {
  await withThreads(async (_core, bridge) => {
    const thread = newId();
    const blank = await send(bridge, post(thread, " ​‮\n"));
    assertEquals(refusalOf(blank), "a message must say something");
    for (const bad of [post(thread, ""), post(thread, "hi", "system"), post("t-planner", "hi")]) {
      const reply = await send(bridge, bad);
      assert(!reply.ok && reply.error.code === "invalid_message", JSON.stringify(bad));
    }
    // A thread whose id is not a vault id holds no messages: its topic is refused, not empty.
    const named = await bridge.receive({ type: "subscribe", id: 5, topic: "thread/t-planner" });
    assert(!named.ok, "a thread without a vault id has no messages to follow");
    assertEquals(bridge.topics, []);
  });
  await withThreads(async (_core, bridge) => {
    const reply = await send(bridge, post(newId(), "hi"));
    assert(!reply.ok && reply.error.code === "refused", refusalOf(reply));
    const topic = await bridge.receive({ type: "subscribe", id: 6, topic: `thread/${newId()}` });
    assert(!topic.ok, "no vault is open");
  }, false);
});

Deno.test("thread topic: security: prototype words, markup and text edges stay text", async () => {
  await withThreads(async (_core, bridge) => {
    const thread = newId();
    await expectPrototypeUntouched(async () => {
      for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
        const text = `${word} <script>alert(1)</script>`;
        const reply = await send(bridge, post(thread, text));
        // Either kept with the text as cleaned, or refused by name; never a crash.
        assert(reply.ok || reply.error.message.length > 0, word);
        const topic = await bridge.receive({ type: "subscribe", id: 9, topic: `thread/${word}` });
        assert(!topic.ok, word);
      }
    });
    const page = THREAD_PAGE.read(
      await ask(bridge, { type: "thread.read", thread, before: null, limit: 200 }),
      "answer",
    );
    assert(page.messages.every((message) => message.text.endsWith("<script>alert(1)</script>")));
    assertEquals(bridge.topics, []);
  });
});

Deno.test("routeOf: a thread's message goes to that thread's topic", () => {
  const message = {
    id: "01JB8Q00000000000000000MSG",
    author: SCOUT,
    at: 1,
    kind: "message",
    text: "hi",
  } as const;
  const routed = routeOf({ type: "thread.message", vault: "v", thread: "t1", message });
  assertEquals(routed, {
    topic: "thread/t1",
    name: "thread.message",
    data: { thread: "t1", message },
  });
});
