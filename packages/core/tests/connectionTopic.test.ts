/**
 * @module
 * Connector events through the core (#531, ADR-0201): the page follows `connections/<board>` and
 * is sent a snapshot and then what each committed change did to connectors (a person's change,
 * an agent's, an undo, once each) or what a refusal would have; an agent reads and follows the
 * same events for boards of its vault only. Adversarial: a board off screen, a board of another
 * vault, a page that leaves mid-burst, a follower that throws, topics named like inherited
 * properties, and a burst past the page's share.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import {
  type ConnectionEvent,
  CONNECTIONS_BATCH,
  CONNECTIONS_SNAPSHOT,
  type ConnectionsBatch,
  type CoreEvent,
  readCoreServerMessage,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { cursorNow, follow, nextEvent, refusalOf } from "../testing.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * The calls that add notes `a`, `b` and `c` side by side.
 */
function noteCalls() {
  return ["a", "b", "c"].map((id, at) => ({
    command: "board.block.add",
    input: { block: { id, kind: "note", x: at * 400, y: 0, w: 320, h: 120, text: "" } },
  }));
}

/**
 * A core with a vault open and `boards` boards in it, each holding notes `a`, `b` and `c`.
 */
async function withBoards(
  boards: number,
  run: (core: AppCore, bridge: PageBridge, made: string[], root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-connections-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Connections", join(root, "Documents"));
    const made: string[] = [];
    for (let index = 0; index < boards; index++) {
      const created = await boardInProject(core, `Board ${index}`);
      assert(created.board !== null);
      made.push(created.board);
      const added = await core.run(created.board, noteCalls(), null);
      assert(added.ok, "the notes are added");
    }
    await run(core, bridge, made, root);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * A call that draws connector `id`, held to `refuse`.
 */
function connector(id: string, from: string, to: string, refuse: string[] = []) {
  return { command: "board.connector.add", input: { id, from, to, refuse } };
}

/**
 * Waits until the bridge has told `count` events after `cursor`, collecting them in order.
 */
async function eventsTold(
  bridge: PageBridge,
  cursor: number,
  count: number,
): Promise<ConnectionEvent[]> {
  const told: ConnectionEvent[] = [];
  for (let tries = 0; tries < 40 && told.length < count; tries++) {
    const answer = await bridge.next(cursor);
    cursor = answer.cursor;
    for (const event of answer.events) {
      if (event.name === "connections.changed") {
        // Every event is a valid Core API event of its topic, read whole.
        assert(readCoreServerMessage(event).ok, "a valid Core API event");
        const batch = CONNECTIONS_BATCH.read(event.data, "data");
        told.push(...batch.events);
      }
    }
  }
  return told;
}

Deno.test("connections topic: a snapshot first, then a person's change and its undo, once each", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, `connections/${board}`);
    const first = await nextEvent(bridge, cursor, "connections.snapshot");
    assertEquals(CONNECTIONS_SNAPSHOT.read(first.data, "data").board, board);
    await core.run(board, [connector("ab", "a", "b")], null);
    const added = await nextEvent(bridge, cursor, "connections.changed");
    assertEquals(CONNECTIONS_BATCH.read(added.data, "data").events, [{
      kind: "added",
      connector: "ab",
    }]);
    const mark = await cursorNow(bridge);
    await core.history(board, "undo");
    assertEquals(await eventsTold(bridge, mark, 1), [{ kind: "removed", connector: "ab" }]);
    // Nothing more arrives for the one undo.
    const settled = await cursorNow(bridge);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assertEquals(await cursorNow(bridge), settled);
  });
});

Deno.test("connections topic: a refusal is told with the rule that refused it", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `connections/${board}`);
    const cursor = await cursorNow(bridge);
    const refused = await core.run(board, [connector("loop1", "a", "a", ["self"])], null);
    assertEquals(refused.ok, false);
    assertEquals(await eventsTold(bridge, cursor, 1), [{
      kind: "refused",
      connector: "loop1",
      reason: "self",
    }]);
  });
});

Deno.test("connections topic: a board the page does not follow sends it nothing", async () => {
  await withBoards(2, async (core, bridge, [shown = "", other = ""]) => {
    await follow(bridge, `connections/${shown}`);
    const cursor = await cursorNow(bridge);
    for (let at = 0; at < 5; at++) await core.run(other, [connector(`o${at}`, "a", "b")], null);
    await core.run(shown, [connector("s1", "a", "b")], null);
    const told = await eventsTold(bridge, cursor, 1);
    assertEquals(told, [{ kind: "added", connector: "s1" }]);
    const events: CoreEvent[] = (await bridge.next(cursor)).events;
    assert(events.every((event) => event.topic === `connections/${shown}`));
  });
});

Deno.test("connections topic: a page that stops following is sent nothing more", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `connections/${board}`);
    const left = await bridge.receive({
      type: "unsubscribe",
      id: 9_000_001,
      topic: `connections/${board}`,
    });
    assert(left.ok);
    const cursor = await cursorNow(bridge);
    await core.run(board, [connector("ab", "a", "b")], null);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEquals(await cursorNow(bridge), cursor);
  });
});

Deno.test("connections topic: hostile: boards and topics the page may not follow are refused by name", async () => {
  await withBoards(1, async (_core, bridge) => {
    // A board the vault does not hold is refused, and nothing is followed.
    const notHeld = "01JB8Q00000000000000000NOP";
    const reply = await bridge.receive({
      type: "subscribe",
      id: 9_000_010,
      topic: `connections/${notHeld}`,
      after: null,
    });
    assertEquals(reply.ok, false);
    assertEquals(bridge.topics, []);
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        // Each word is tried as the id, as the kind, and as a topic with no id at all.
        for (const topic of [`connections/${word}`, `${word}/connections`, `connections`]) {
          const refused = await bridge.receive({
            type: "subscribe",
            id: 9_000_020,
            topic,
            after: null,
          });
          assertEquals(refused.ok, false, topic);
          assert(refusalOf(refused).length > 0);
        }
      }
    });
    assertEquals(bridge.topics, []);
  });
});

Deno.test("connections topic: a burst past the page's share arrives merged, with every event counted", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `connections/${board}`);
    const cursor = await cursorNow(bridge);
    const count = 40;
    for (let at = 0; at < count; at++) await core.run(board, [connector(`k${at}`, "a", "b")], null);
    // Held batches are delivered as the share refills; all of it arrives in the end.
    let total = 0;
    let seen = cursor;
    let batches = 0;
    for (let tries = 0; tries < 60 && total < count; tries++) {
      const answer = await bridge.next(seen);
      seen = answer.cursor;
      for (const event of answer.events) {
        if (event.name !== "connections.changed") continue;
        const batch = CONNECTIONS_BATCH.read(event.data, "data");
        total += batch.events.length + batch.omitted;
        batches++;
      }
    }
    assertEquals(total, count);
    assert(batches <= count, "never more batches than changes");
  });
});

Deno.test("connections topic: a page that leaves mid-burst leaves no timer behind", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    await follow(bridge, `connections/${board}`);
    for (let at = 0; at < 30; at++) await core.run(board, [connector(`z${at}`, "a", "b")], null);
    const left = await bridge.receive({
      type: "unsubscribe",
      id: 9_000_030,
      topic: `connections/${board}`,
    });
    assert(left.ok);
  });
});

Deno.test("agent connections: an agent reads the events of a board of its vault, numbered", async () => {
  await withBoards(1, async (core, _bridge, [board = ""]) => {
    const vault = core.openVaultId;
    await core.run(board, [connector("ab", "a", "b")], null);
    await core.run(board, [connector("bc", "b", "c")], null);
    // The batches reach the core a moment after the changes.
    let read = await core.agentConnections(board, vault);
    for (let tries = 0; tries < 50 && (read?.events.length ?? 0) < 2; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      read = await core.agentConnections(board, vault);
    }
    assertEquals(read?.events.map((event) => [event.kind, event.connector]), [
      ["added", "ab"],
      ["added", "bc"],
    ]);
    const numbers = read?.events.map((event) => event.number) ?? [];
    assertEquals(numbers, [...numbers].sort((left, right) => left - right));
  });
});

Deno.test("agent connections: an agent out of the vault is told nothing", async () => {
  await withBoards(1, async (core, _bridge, [board = ""]) => {
    const vault = core.openVaultId;
    const notHeld = "01JB8Q00000000000000000NOP";
    assertEquals(await core.agentConnections(notHeld, vault), null);
    assertEquals(await core.agentListenConnections(notHeld, vault, () => {}), null);
    // A vault this device does not know cannot be asked about at all.
    await assertRejects(() => core.agentConnections(board, "01JB8Q00000000000000000VLT"));
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        assertEquals(await core.agentConnections(word, vault), null, word);
      }
    });
  });
});

Deno.test("agent connections: a follower hears new batches, stops when it leaves, and one that throws harms no one", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    const vault = core.openVaultId;
    await follow(bridge, `connections/${board}`);
    const heard: ConnectionsBatch[] = [];
    const stop = await core.agentListenConnections(board, vault, (batch) => heard.push(batch));
    const broken = await core.agentListenConnections(board, vault, () => {
      throw new Error("a broken follower");
    });
    assert(stop !== null && broken !== null);
    const cursor = await cursorNow(bridge);
    await core.run(board, [connector("ab", "a", "b")], null);
    assertEquals(await eventsTold(bridge, cursor, 1), [{ kind: "added", connector: "ab" }]);
    assertEquals(heard.flatMap((batch) => batch.events), [{ kind: "added", connector: "ab" }]);
    // The follower leaves mid-stream: the page is still told, the follower is not.
    stop();
    broken();
    const mark = await cursorNow(bridge);
    await core.run(board, [connector("bc", "b", "c")], null);
    assertEquals(await eventsTold(bridge, mark, 1), [{ kind: "added", connector: "bc" }]);
    assertEquals(heard.length, 1);
  });
});

Deno.test("connections: replicas agree, the page and the agent are told the same events in the same order", async () => {
  await withBoards(1, async (core, bridge, [board = ""]) => {
    // The page follows the topic and an agent follows the core's feed of the same board.
    const vault = core.openVaultId;
    await follow(bridge, `connections/${board}`);
    const agent: ConnectionEvent[] = [];
    const stop = await core.agentListenConnections(board, vault, (batch) => {
      agent.push(...batch.events);
    });
    const cursor = await cursorNow(bridge);
    const calls = [
      connector("e1", "a", "b"),
      connector("e2", "b", "c"),
      { command: "board.connector.remove", input: { id: "e1" } },
    ];
    for (const call of calls) await core.run(board, [call], null);
    await core.history(board, "undo");
    // Both are told the same four events: two adds, a removal, and the undo of that removal.
    const page = await eventsTold(bridge, cursor, 4);
    assertEquals(page, [
      { kind: "added", connector: "e1" },
      { kind: "added", connector: "e2" },
      { kind: "removed", connector: "e1" },
      { kind: "added", connector: "e1" },
    ]);
    for (let tries = 0; tries < 50 && agent.length < 4; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assertEquals(agent, page);
    stop?.();
  });
});
