/**
 * @module
 * Adversarial tests for the page bridge's topics (#254): the page follows only what is on
 * screen, so a board it stopped following, a vault it switched away from and a board an agent
 * edits off screen send it nothing; a person switching boards many times a second ends on the
 * board shown with every topic numbered in order; and a hostile page cannot grow the core's
 * routing without end, follow what does not exist, or reach Object.prototype.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import type { CoreEvent } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { MAX_SUBSCRIPTIONS, PageBridge } from "../src/pageBridge.ts";
import { routeOf } from "../src/pageEventRoutes.ts";
import { cursorNow, follow, nextEvent, refusalOf } from "../testing.ts";

/**
 * A core with a vault open and `boards` boards in it, and a bridge to it.
 */
async function withBoards(
  boards: number,
  run: (core: AppCore, bridge: PageBridge, made: string[], root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-topics-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Topics", join(root, "Documents"));
    const made: string[] = [];
    for (let index = 0; index < boards; index++) {
      const created = await boardInProject(core, `Board ${index}`);
      assert(created.board !== null);
      made.push(created.board);
    }
    await run(core, bridge, made, root);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * A note added at the top left of a board.
 */
function addNote(id: string) {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: "1" } },
  };
}

let messageId = 1;

/**
 * Sends a subscribe or an unsubscribe without waiting for its reply.
 */
function topicMessage(type: "subscribe" | "unsubscribe", topic: string) {
  return type === "subscribe"
    ? { type, id: messageId++, topic, after: null }
    : { type, id: messageId++, topic };
}

/**
 * Every event the bridge holds after `cursor`, without waiting.
 */
async function eventsAfter(bridge: PageBridge, cursor: number): Promise<CoreEvent[]> {
  const now = await cursorNow(bridge);
  return now === cursor ? [] : (await bridge.next(cursor)).events;
}

Deno.test("topics: a board the page stopped following sends it nothing more", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `board/${board}`);
    const left = await bridge.receive(topicMessage("unsubscribe", `board/${board}`));
    assert(left.ok);
    const cursor = await cursorNow(bridge);
    await core.run(board, [addNote("n1")], null);
    assertEquals(await eventsAfter(bridge, cursor), []);
    assertEquals(bridge.topics, []);
    // Unsubscribing again, or from a topic never followed, is answered and changes nothing.
    assert((await bridge.receive(topicMessage("unsubscribe", `board/${board}`))).ok);
    assert((await bridge.receive(topicMessage("unsubscribe", "app"))).ok);
  });
});

Deno.test("topics: an agent's edit on a board off screen never reaches the page", async () => {
  await withBoards(2, async (core, bridge, [shown = "", other = ""]) => {
    await follow(bridge, `board/${shown}`);
    const cursor = await cursorNow(bridge);
    // A burst on the board nobody looks at, then one change on the board shown.
    for (let index = 0; index < 50; index++) await core.run(other, [addNote(`a${index}`)], null);
    await core.run(shown, [addNote("n1")], null);
    await nextEvent(bridge, cursor, "board.patch");
    const events = await eventsAfter(bridge, cursor);
    assert(events.every((event) => event.topic === `board/${shown}`), "only the shown board");
  });
});

Deno.test("topics: switching boards fifty times as fast as it can ends on the board shown", async () => {
  await withBoards(2, async (_core, bridge, boards) => {
    const cursor = await cursorNow(bridge);
    const sent: Promise<unknown>[] = [];
    // Each switch leaves one board and opens the other, without waiting for either answer.
    for (let index = 0; index < 50; index++) {
      const leaving = `board/${boards[(index + 1) % 2]}`;
      if (index > 0) sent.push(bridge.receive(topicMessage("unsubscribe", leaving)));
      sent.push(bridge.receive(topicMessage("subscribe", `board/${boards[index % 2]}`)));
    }
    await Promise.all(sent);
    const shown = `board/${boards[49 % 2]}`;
    assertEquals(bridge.topics, [shown], "only the last board opened is followed");
    // Within each topic the events are numbered from 1 with no gap.
    const events = await eventsAfter(bridge, cursor);
    const byTopic = new Map<string, number[]>();
    for (const event of events) {
      byTopic.set(event.topic, [...(byTopic.get(event.topic) ?? []), event.seq]);
    }
    for (const seqs of byTopic.values()) {
      assert(seqs.every((seq, index) => index === 0 || seq > (seqs[index - 1] ?? 0)), "in order");
    }
    assert(events.some((event) => event.topic === shown && event.name === "board.snapshot"));
  });
});

Deno.test("topics: unsubscribing while the snapshot is read sends no snapshot after it", async () => {
  await withBoards(1, async (_core, bridge, [board = ""]) => {
    const cursor = await cursorNow(bridge);
    const subscribing = bridge.receive(topicMessage("subscribe", `board/${board}`));
    const leaving = bridge.receive(topicMessage("unsubscribe", `board/${board}`));
    await Promise.all([subscribing, leaving]);
    assertEquals(bridge.topics, []);
    const events = await eventsAfter(bridge, cursor);
    assertEquals(events.filter((event) => event.topic === `board/${board}`), []);
  });
});

Deno.test("topics: a removed board, a vault not open and made-up topics are refused", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    const tree = (await core.snapshot()).entries;
    const entry = tree.find((item) => item.documentId === board);
    assert(entry !== undefined);
    await core.runCommand("vault.entry.remove", { entry: entry.id });
    const removed = await bridge.receive(topicMessage("subscribe", `board/${board}`));
    assert(!removed.ok && removed.error.code === "refused", refusalOf(removed));
    const otherVault = await bridge.receive(
      topicMessage("subscribe", "vault/01JB8Q00000000000000000VLT"),
    );
    assert(!otherVault.ok);
    for (const word of PROTOTYPE_WORDS) {
      for (const topic of [word, `board/${word}`, `vault/${word}`, `${word}/1`]) {
        const reply = await bridge.receive(topicMessage("subscribe", topic));
        assert(!reply.ok, topic);
      }
    }
    assertEquals(bridge.topics, [], "nothing refused is followed");
  });
});

Deno.test("topics: a vault switched away from sends its old topic nothing", async () => {
  await withBoards(0, async (core, bridge, _made, root) => {
    const first = core.openVaultId;
    await follow(bridge, `vault/${first}`);
    await core.createVault("Second", join(root, "Documents"));
    assert(core.openVaultId !== first);
    const cursor = await cursorNow(bridge);
    await boardInProject(core, "In the second vault");
    assertEquals(await eventsAfter(bridge, cursor), []);
  });
});

Deno.test("topics: hostile: a page cannot follow more than the limit", async () => {
  await withBoards(MAX_SUBSCRIPTIONS + 1, async (_core, bridge, boards) => {
    for (const board of boards.slice(0, MAX_SUBSCRIPTIONS)) await follow(bridge, `board/${board}`);
    const over = await bridge.receive(topicMessage("subscribe", `board/${boards.at(-1)}`));
    assert(!over.ok && refusalOf(over).includes(`at most ${MAX_SUBSCRIPTIONS}`));
    assertEquals(bridge.topics.length, MAX_SUBSCRIPTIONS);
    // Following one already followed again is a fresh snapshot, not a new topic.
    await follow(bridge, `board/${boards[0]}`);
    assertEquals(bridge.topics.length, MAX_SUBSCRIPTIONS);
  });
});

Deno.test("topics: hostile: odd resume points and prototype-shaped messages change nothing", async () => {
  await withBoards(0, async (_core, bridge) => {
    await expectPrototypeUntouched(async () => {
      for (const after of [-1, 0.5, Number.NaN, 2 ** 53, "1", {}, []]) {
        const reply = await bridge.receive({ type: "subscribe", id: 1, topic: "app", after });
        assert(!reply.ok, String(after));
      }
      const polluting = JSON.parse(
        '{"type":"subscribe","id":1,"topic":"app","after":null,"__proto__":{"polluted":true}}',
      );
      assert(!(await bridge.receive(polluting)).ok);
    });
    assertEquals(bridge.topics, []);
  });
});

Deno.test("routeOf: each event goes to its own topic, a vault's to that vault's", () => {
  const board = "01JB8Q00000000000000000BRD";
  assertEquals(routeOf({ type: "board.reloaded", board }), {
    topic: `board/${board}`,
    name: "board.reloaded",
    data: { board },
  });
  assertEquals(routeOf({ type: "app.changed" }).topic, "app");
  assertEquals(routeOf({ type: "agent.approvals", approvals: [] }).topic, "app");
  // A vault's event goes to its own topic, whichever vault the window shows, without its id.
  assertEquals(routeOf({ type: "vault.tree", vault: "v", entries: [] }), {
    topic: "vault/v",
    name: "vault.tree",
    data: { entries: [] },
  });
  assertEquals(routeOf({ type: "boards.working", vault: "w", boards: [] }).topic, "vault/w");
  assertEquals(routeOf({ type: "boards.working", vault: "w", boards: [] }).name, "boards.working");
});
