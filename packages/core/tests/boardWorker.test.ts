/**
 * The collaboration server inside a real board worker, started with the fence the core
 * gives it (no file, network or native access): a board opened from its state, fifteen
 * clients connected over MessagePorts, their edits converged, and each batch handed to the
 * vault port to append.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { Board, CrdtDocument } from "@notorious/model";
import {
  CollaborationClient,
  portTransport,
  readRelationshipsMessage,
  SUMMARY_DELAY_MS,
} from "@notorious/collaboration-server";
import { readSummaryMessage } from "../src/boardSummary.ts";
import { type CorePaths, THREAD_SPECIFICATIONS, workerOptions } from "../src/threads.ts";
import { eventually, EVENTUALLY_LIMIT_MS, present, removeWithRetry } from "#test-kit";
import { TransportLink } from "@notorious/protocol";

const BOARD = "01JB8Q00000000000000000WRK";

async function withBoardWorker(
  run: (worker: Worker, post: (message: unknown, ports?: Transferable[]) => void) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-board-" });
  const paths: CorePaths = { vault: join(root, "vault"), searchIndex: join(root, "search") };
  await Deno.mkdir(paths.vault);
  await Deno.mkdir(paths.searchIndex);
  const specification = THREAD_SPECIFICATIONS.find((thread) => thread.role === "board");
  assert(specification !== undefined);
  // Started exactly as the core starts it, with the same fence.
  const worker = new Worker(specification.module, workerOptions(specification, paths));
  try {
    await run(worker, (message, ports = []) => worker.postMessage(message, ports));
  } finally {
    worker.terminate();
    await removeWithRetry(root);
  }
}

function reply(worker: Worker, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const listener = (event: MessageEvent) => {
      if (event.data?.type === type || event.data?.type === "error") {
        worker.removeEventListener("message", listener);
        resolve(event.data);
      }
    };
    worker.addEventListener("message", listener);
  });
}

Deno.test("the board worker hosts the collaboration server inside its fence", async () => {
  await withBoardWorker(async (worker, post) => {
    const state = Board.create().document.exportSnapshot();
    const vault = new MessageChannel();
    const appended: Uint8Array[] = [];
    // As the vault worker does, each batch is told kept, which the writers' answers wait for.
    vault.port1.onmessage = (event) => {
      appended.push(event.data);
      vault.port1.postMessage({ kept: appended.length });
    };
    const opened = reply(worker, "collaboration.opened");
    post({ type: "collaboration.open", id: 1, board: BOARD, state }, [vault.port2]);
    const answer = await opened;
    assertEquals(answer["type"], "collaboration.opened");
    // The worker says how far its WebAssembly memory grew as it opened the board (#1667): a
    // count of bytes, never negative, or null when it could not see its memory.
    const grown = answer["grown"];
    assert(
      grown === null || (typeof grown === "number" && Number.isSafeInteger(grown) && grown >= 0),
    );

    const clients: CollaborationClient[] = [];
    for (let i = 0; i < 15; i++) {
      const channel = new MessageChannel();
      post({ type: "collaboration.connect" }, [channel.port2]);
      const client = new CollaborationClient(portTransport(channel.port1));
      await client.hello({ kind: i === 0 ? "person" : "agent", name: `Writer ${i}` });
      await client.subscribe(BOARD);
      clients.push(client);
    }
    await Promise.all(clients.map((client, i) =>
      client.command(BOARD, [{
        action: "add",
        block: { id: `b${i}`, kind: "note", x: i * 10, y: 0, w: 100, h: 50, text: `from ${i}` },
      }])
    ));
    await new Promise((done) => setTimeout(done, 200));
    const blocksOf = (client: CollaborationClient | undefined) =>
      present(present(client, "a client").replica(BOARD), "the board's replica").blocks();
    const expected = JSON.stringify([...blocksOf(clients[0]).values()]);
    assertEquals(blocksOf(clients[0]).size, 15);
    for (const client of clients) {
      assertEquals(JSON.stringify([...blocksOf(client).values()]), expected);
    }
    // Every change went to the vault port, and replaying them rebuilds the board.
    assert(appended.length > 0);
    const replay = CrdtDocument.create();
    replay.import(state);
    for (const update of appended) replay.import(update);
    assertEquals(JSON.stringify([...Board.open(replay).blocks().values()]), expected);
    clients.forEach((client) => client.close());
    vault.port1.close();
  });
});

Deno.test("the board worker refuses malformed collaboration messages without stopping", async () => {
  await withBoardWorker(async (worker, post) => {
    for (
      const bad of [
        { type: "collaboration.open", id: 1, board: "not-a-board", state: new Uint8Array() },
        { type: "collaboration.open", id: 2, board: BOARD, state: "bytes" },
        { type: "collaboration.open", id: -1, board: BOARD, state: new Uint8Array() },
        { type: "collaboration.open", id: 3, board: BOARD, state: new Uint8Array(), extra: 1 },
        { type: "collaboration.connect" },
        // A link needs its one port, and takes no other field (#1444).
        { type: "collaboration.link" },
        { type: "collaboration.link", extra: 1 },
      ]
    ) {
      const answered = reply(worker, "never");
      post(bad);
      const answer = await answered;
      assertEquals(answer["type"], "error", JSON.stringify(bad));
    }
    // Still alive: a good open is accepted afterwards.
    const opened = reply(worker, "collaboration.opened");
    post({
      type: "collaboration.open",
      id: 9,
      board: BOARD,
      state: Board.create().document.exportSnapshot(),
    });
    assertEquals((await opened)["type"], "collaboration.opened");
  });
});

Deno.test("the board worker sends a board's summary on its second port once changes settle", async () => {
  await withBoardWorker(async (worker, post) => {
    // The vault port takes the batches; the second port takes the summaries.
    const vault = new MessageChannel();
    const summaries = new MessageChannel();
    const received: Record<string, unknown>[] = [];
    summaries.port1.onmessage = (event) => received.push(event.data);
    let kept = 0;
    vault.port1.onmessage = () => vault.port1.postMessage({ kept: kept += 1 });
    const opened = reply(worker, "collaboration.opened");
    const state = Board.create().document.exportSnapshot();
    post({ type: "collaboration.open", id: 1, board: BOARD, state }, [
      vault.port2,
      summaries.port2,
    ]);
    assertEquals((await opened)["type"], "collaboration.opened");
    const channel = new MessageChannel();
    post({ type: "collaboration.connect" }, [channel.port2]);
    const agent = new CollaborationClient(portTransport(channel.port1));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(BOARD);
    // Ten quick changes, then the board rests: one summary of all of them, after the opening's. The
    // gap between the changes is measured: one summary is claimed only for a burst that was a burst
    // on this machine, since a machine that stalls past the board's rest between two changes gives
    // each rest its own summary, which is right and not what this test is about (#1223).
    let longestGap = 0;
    for (let index = 0; index < 10; index++) {
      const asked = performance.now();
      await agent.command(BOARD, [{
        action: "add",
        block: { id: `n${index}`, kind: "note", x: index, y: 0, w: 100, h: 50, text: "" },
      }]);
      longestGap = Math.max(longestGap, performance.now() - asked);
    }
    const edited = () => received.filter((message) => message["edited"] === true);
    await eventually(
      () => readSummaryMessage(edited().at(-1), BOARD)?.summary.notes === 10,
      "the summary of all ten",
      EVENTUALLY_LIMIT_MS,
      25,
    );
    // Past another rest, so a second summary of the same burst would have come by now.
    await new Promise((done) => setTimeout(done, SUMMARY_DELAY_MS + 800));
    const burst = longestGap < SUMMARY_DELAY_MS / 4;
    if (burst) assertEquals(edited().length, 1, JSON.stringify(received));
    assertEquals(readSummaryMessage(edited().at(-1), BOARD)?.summary.notes, 10);
    assertEquals(
      edited().filter((message) => readSummaryMessage(message, BOARD)?.summary.notes === 10).length,
      1,
      "the whole board is told once",
    );
    assertEquals(edited().at(-1)?.["board"], BOARD);
    agent.close();
    summaries.port1.close();
    vault.port1.close();
  });
});

Deno.test("the board worker refuses an open with more than two ports", async () => {
  await withBoardWorker(async (worker, post) => {
    const ports = [new MessageChannel(), new MessageChannel(), new MessageChannel()];
    const answered = reply(worker, "never");
    post(
      {
        type: "collaboration.open",
        id: 1,
        board: BOARD,
        state: Board.create().document.exportSnapshot(),
      },
      ports.map((channel) => channel.port2),
    );
    assertEquals((await answered)["type"], "error");
    for (const channel of ports) channel.port1.close();
  });
});

Deno.test("the board worker answers a writer only once the vault port says the batch is kept", async () => {
  await withBoardWorker(async (worker, post) => {
    // The vault's end of the port hears the batches and says nothing until the test does.
    const vault = new MessageChannel();
    const batches: Uint8Array[] = [];
    vault.port1.onmessage = (event) => batches.push(event.data);
    const opened = reply(worker, "collaboration.opened");
    const state = Board.create().document.exportSnapshot();
    post({ type: "collaboration.open", id: 1, board: BOARD, state }, [vault.port2]);
    assertEquals((await opened)["type"], "collaboration.opened");
    const channel = new MessageChannel();
    post({ type: "collaboration.connect" }, [channel.port2]);
    const agent = new CollaborationClient(portTransport(channel.port1));
    await agent.hello({ kind: "agent", name: "Agent" });
    await agent.subscribe(BOARD);
    // An agent adds a note; its answer is watched while the vault keeps quiet.
    let answered = false;
    const block = { id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 50 };
    const done = agent.run(BOARD, [{ command: "board.block.add", input: { block } }]).then(
      (answer) => {
        answered = true;
        return answer;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    assertEquals(batches.length, 1, "the batch went to the vault port");
    assertEquals(answered, false, "no answer while the vault has not kept it");
    vault.port1.postMessage({ kept: 1 });
    assertEquals((await done).type, "done");
    agent.close();
    vault.port1.close();
  });
});

Deno.test("the board worker sends a new vault port every change past the state it loaded", async () => {
  await withBoardWorker(async (worker, post) => {
    const first = new MessageChannel();
    first.port1.onmessage = () => {};
    const opened = reply(worker, "collaboration.opened");
    const empty = Board.create().document;
    const state = empty.exportSnapshot();
    post({ type: "collaboration.open", id: 1, board: BOARD, state }, [first.port2]);
    assertEquals((await opened)["type"], "collaboration.opened");
    const channel = new MessageChannel();
    post({ type: "collaboration.connect" }, [channel.port2]);
    const agent = new CollaborationClient(portTransport(channel.port1));
    await agent.hello({ kind: "agent", name: "Agent" });
    await agent.subscribe(BOARD);
    const block = { id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 50 };
    void agent.run(BOARD, [{ command: "board.block.add", input: { block } }]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // A fresh vault worker loaded the board as it was opened: it lacks the note.
    const second = new MessageChannel();
    const caughtUp: Uint8Array[] = [];
    second.port1.onmessage = (event) => caughtUp.push(event.data);
    const reattached = reply(worker, "collaboration.reattached");
    post({ type: "collaboration.reattach", id: 2, board: BOARD, state }, [second.port2]);
    assertEquals((await reattached)["type"], "collaboration.reattached");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEquals(caughtUp.length, 1, "one batch with every change it lacks");
    const fresh = CrdtDocument.create();
    fresh.import(state);
    for (const update of caughtUp) fresh.import(update);
    assert(Board.open(fresh).hasBlock("n1"));
    agent.close();
    first.port1.close();
    second.port1.close();
  });
});

Deno.test("the board worker takes in what a new vault worker loaded and the open board lacks (#4342)", async () => {
  await withBoardWorker(async (worker, post) => {
    const first = new MessageChannel();
    const opened = reply(worker, "collaboration.opened");
    const saved = Board.create();
    saved.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 50 });
    saved.commit();
    const state = saved.document.exportSnapshot();
    post({ type: "collaboration.open", id: 1, board: BOARD, state }, [first.port2]);
    assertEquals((await opened)["type"], "collaboration.opened");
    const channel = new MessageChannel();
    post({ type: "collaboration.connect" }, [channel.port2]);
    const agent = new CollaborationClient(portTransport(channel.port1));
    await agent.hello({ kind: "agent", name: "Agent" });
    await agent.subscribe(BOARD);
    // The vault worker read the journal late, saved it and failed before the board worker read what
    // it was handed: the one that takes its place has the note from a chunk, and its journal is empty.
    saved.addBlock({ id: "last", kind: "note", x: 0, y: 100, w: 100, h: 50 });
    saved.commit();
    const loaded = saved.document.exportSnapshot();
    const second = new MessageChannel();
    const told: unknown[] = [];
    second.port1.onmessage = (event) => {
      if (!(event.data instanceof Uint8Array)) told.push(event.data);
    };
    const attach = async (id: number, port: MessagePort) => {
      const reattached = reply(worker, "collaboration.reattached");
      post({ type: "collaboration.reattach", id, board: BOARD, state: loaded }, [port]);
      assertEquals((await reattached)["type"], "collaboration.reattached");
    };
    await attach(2, second.port2);
    await eventually(() => agent.replica(BOARD)?.hasBlock("last"), "the open board to show it");
    await eventually(() => told.length > 0, "the vault worker to be told");
    assertEquals(told, [{ lacking: false }]);
    // The next one holds nothing the board lacks, so the board makes no change of its own.
    const before = agent.replica(BOARD)?.document.version();
    const third = new MessageChannel();
    const heard: unknown[] = [];
    third.port1.onmessage = (event) => heard.push(event.data);
    await attach(3, third.port2);
    third.port1.postMessage({ fence: 1 });
    await eventually(() => heard.length > 1, "the fence to be answered");
    assertEquals(heard.slice(1), [{ fenced: 1 }], "after the batch it always sends");
    assertEquals(agent.replica(BOARD)?.document.version(), before);
    agent.close();
    for (const each of [first, second, third]) each.port1.close();
  });
});

Deno.test("the board worker refuses a reattach with no state, or for a board not open", async () => {
  await withBoardWorker(async (worker, post) => {
    for (
      const bad of [
        { type: "collaboration.reattach", id: 1, board: BOARD, state: new Uint8Array() },
        { type: "collaboration.reattach", id: 2, board: BOARD },
        { type: "collaboration.reattach", id: 3, board: "__proto__", state: new Uint8Array() },
      ]
    ) {
      const answered = reply(worker, "never");
      post(bad, [new MessageChannel().port2]);
      assertEquals((await answered)["type"], "error", JSON.stringify(bad));
    }
    // An open board with a state that is no Loro document still gets the batches waiting.
    const opened = reply(worker, "collaboration.opened");
    post({
      type: "collaboration.open",
      id: 4,
      board: BOARD,
      state: Board.create().document.exportSnapshot(),
    }, [new MessageChannel().port2]);
    assertEquals((await opened)["type"], "collaboration.opened");
    const reattached = reply(worker, "collaboration.reattached");
    const junk = new TextEncoder().encode("<script>alert(1)</script>");
    post({ type: "collaboration.reattach", id: 5, board: BOARD, state: junk }, [
      new MessageChannel().port2,
    ]);
    assertEquals((await reattached)["type"], "collaboration.reattached");
  });
});

Deno.test("the board worker loads a saved relationship index and sends it back to save", async () => {
  await withBoardWorker(async (worker, post) => {
    // A refused field: relationships that are not bytes or null.
    const refused = reply(worker, "never");
    const state = Board.create().document.exportSnapshot();
    post({ type: "collaboration.open", id: 1, board: BOARD, state, relationships: "bytes" });
    assertEquals((await refused)["type"], "error");
    const vault = new MessageChannel();
    const summaries = new MessageChannel();
    const saved: Uint8Array[] = [];
    summaries.port1.onmessage = (event) => {
      const bytes = readRelationshipsMessage(event.data, BOARD);
      if (bytes !== null) saved.push(bytes);
    };
    let kept = 0;
    vault.port1.onmessage = () => vault.port1.postMessage({ kept: kept += 1 });
    const opened = reply(worker, "collaboration.opened");
    // A file that does not read is no reason to refuse the board: the index is built instead.
    const relationships = new Uint8Array([1, 2, 3]);
    post({ type: "collaboration.open", id: 2, board: BOARD, state, relationships }, [
      vault.port2,
      summaries.port2,
    ]);
    assertEquals((await opened)["type"], "collaboration.opened");
    const channel = new MessageChannel();
    post({ type: "collaboration.connect" }, [channel.port2]);
    const agent = new CollaborationClient(portTransport(channel.port1));
    await agent.hello({ kind: "agent", name: "Reader" });
    await agent.subscribe(BOARD);
    await agent.command(BOARD, [{
      action: "add",
      block: { id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 50, text: "First" },
    }]);
    const query = {
      focus: null,
      depth: 2,
      direction: "both",
      detail: "labels",
      ids: "all",
      budget: 8_000,
    } as const;
    const read = await agent.read(BOARD, [], false, false, query);
    assert(read.type === "blocks");
    assert(present(read.relationships).text.includes('[["First"]]'));
    // Two seconds after the index was made, its file goes to the core on the summaries' port.
    await new Promise((done) => setTimeout(done, 2_500));
    assertEquals(saved.length, 1);
    assert(new TextDecoder().decode(saved[0]).includes('"First"'));
    agent.close();
    summaries.port1.close();
    vault.port1.close();
  });
});

Deno.test("the board worker serves its clients over one link, and refuses links past its limit", async () => {
  await withBoardWorker(async (worker, post) => {
    const vault = new MessageChannel();
    let kept = 0;
    vault.port1.onmessage = () => vault.port1.postMessage({ kept: kept += 1 });
    const opened = reply(worker, "collaboration.opened");
    post({
      type: "collaboration.open",
      id: 1,
      board: BOARD,
      state: Board.create().document.exportSnapshot(),
    }, [vault.port2]);
    assertEquals((await opened)["type"], "collaboration.opened");
    // Three writers over one port, as the core connects them (ADR-0032).
    const channel = new MessageChannel();
    post({ type: "collaboration.link" }, [channel.port2]);
    const link = new TransportLink(channel.port1);
    const clients = [0, 1, 2].map(() => new CollaborationClient(link.connect()));
    await Promise.all(
      clients.map((client, index) =>
        client.hello({ kind: index === 0 ? "person" : "agent", name: `Writer ${index}` })
      ),
    );
    await Promise.all(clients.map((client) => client.subscribe(BOARD)));
    const done = await present(clients[1]).run(BOARD, [{
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
    }]);
    assertEquals(done.type, "done");
    await eventually(
      () => clients.every((client) => client.replica(BOARD)?.blocks().has("n1") === true),
      "the note at every writer",
    );
    // A faulty core that keeps making links is refused past the bound, and the worker runs on.
    const extra: MessageChannel[] = [];
    let refused: Record<string, unknown> | null = null;
    for (let index = 0; index < 20 && refused === null; index++) {
      const more = new MessageChannel();
      extra.push(more);
      const answered = reply(worker, "never");
      post({ type: "collaboration.link" }, [more.port2]);
      refused = await Promise.race([
        answered,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 50)),
      ]);
    }
    assertEquals(refused?.["type"], "error");
    assertEquals(
      (await present(clients[2]).run(BOARD, [{
        command: "board.block.add",
        input: { block: { id: "n2", kind: "note", x: 400, y: 0, w: 320, h: 120 } },
      }])).type,
      "done",
    );
    clients.forEach((client) => client.close());
    link.close();
    extra.forEach((more) => more.port1.close());
  });
});
