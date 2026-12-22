/**
 * The content worker pool (#1666, ADR-0436): content documents spread over workers of their own
 * by id, in the board worker's fence; one actor per document however many boards show it, so edits
 * from two boards keep one order; tokens scoped to a board and a document and revoked when the
 * board closes; and a worker killed mid-edit restarted, its documents opened again from what the
 * vault worker kept, with no acknowledged edit lost (ADR-0319, ADR-0317).
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  applyContentEdits,
  contentPlainValue,
  type ContentWindowMessage,
  CrdtDocument,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { FIXTURE_CARDS, FIXTURE_ROWS } from "#content-fixtures";
import { ContentTokenRefused } from "@notorious/collaboration-server";
import { ProtocolError } from "@notorious/protocol";
import {
  BoardJournal,
  connectContent,
  ContentFiles,
  createVault,
  type DeviceIdentity,
  DocumentStore,
  newId,
  type VaultStorage,
} from "@notorious/vault";
import { join } from "@std/path";
import {
  CONTENT_THREAD,
  ContentPool,
  contentPoolSize,
  ContentUnavailable,
  type LostDocument,
  MAX_CONTENT_WORKERS,
  RECYCLE_FLOOR_BYTES,
  wasteful,
} from "../src/contentPool.ts";
import { type ContentSearchEntries, readSearchEntries } from "../src/contentSearchEntries.ts";
import { startThread } from "../src/threads.ts";
import { commitGroup } from "../src/groupCommit.ts";
import { Supervisor } from "../src/supervisor.ts";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { assertFasterThan, eventually, expectPrototypeUntouched } from "#test-kit";

joinContentType("timers", FIXTURE_CARDS);

const FIXTURE_WORKER = new URL("./fixtures/contentFixtureWorker.ts", import.meta.url);

/**
 * Starts a content worker that knows the fixture type, in the content worker's fence.
 */
function startFixtureWorker() {
  return startThread({ ...CONTENT_THREAD, module: FIXTURE_WORKER }, {
    vault: ".",
    searchIndex: ".",
  });
}

const PERSON = { id: "person", agent: false };
const REPLICA = "01JB8Q00000000000000000AAA";
const AGENT = { id: "agent", agent: true };

/**
 * The vault worker's end of a document's port: each batch that arrives is kept, and told kept
 * (ADR-0317), as the vault worker's crash journal would.
 */
interface VaultEnd {
  readonly port: MessagePort;
  readonly kept: Uint8Array[];
  ended: boolean;
}

function vaultEnd(): VaultEnd {
  const channel = new MessageChannel();
  const end: VaultEnd = { port: channel.port2, kept: [], ended: false };
  channel.port1.onmessage = (event) => {
    if (event.data instanceof Uint8Array) {
      end.kept.push(event.data);
      channel.port1.postMessage({ kept: end.kept.length });
    } else if (typeof event.data?.save?.number === "number") {
      // A save the actor cut: written, as the vault worker answers it.
      channel.port1.postMessage({ chunked: event.data.save.number });
    } else if (typeof event.data === "string") {
      end.ended = true;
    }
  };
  return end;
}

/**
 * What the vault worker would load the document from: its first state and every batch it kept.
 */
function loaded(state: Uint8Array, end: VaultEnd): Uint8Array {
  const document = CrdtDocument.create();
  document.import(state);
  document.importBatch(end.kept);
  return document.exportSince(null);
}

function cell(key: string, value: string): unknown[] {
  return [{ operation: "set", root: "cells", key, value }];
}

const STATE = createContentDocument(FIXTURE_CARDS, 1).exportSince(null);

function opening(document: string, changes?: MessagePort, state: Uint8Array = STATE) {
  return {
    document,
    type: FIXTURE_CARDS.type,
    state,
    installed: 1,
    floor: 0,
    ...(changes === undefined ? {} : { changes }),
  };
}

Deno.test("content pool: sized beside the board pool, between one and two workers", () => {
  assertEquals(contentPoolSize(1), 1);
  assertEquals(contentPoolSize(6), 2);
  assertEquals(contentPoolSize(64), MAX_CONTENT_WORKERS);
  assertEquals(contentPoolSize(Number.NaN), 1);
  assertRejects(() => ContentPool.start(0, startFixtureWorker));
});

Deno.test("content pool: two boards share one actor, and edits from both keep one order", async () => {
  const pool = await ContentPool.start(2, startFixtureWorker);
  try {
    const document = newId();
    const boardA = newId();
    const boardB = newId();
    const end = vaultEnd();
    assert(await pool.open(boardA, opening(document, end.port)));
    // The second board joins; the port it would have handed is not needed.
    assertEquals(await pool.open(boardB, opening(document, new MessageChannel().port2)), false);
    assertEquals([...pool.holdersOf(document)].sort(), [boardA, boardB].sort());
    const onBoardA = await pool.grant(document, boardA, PERSON);
    const onBoardB = await pool.grant(document, boardB, AGENT);
    const answers = await Promise.all(
      Array.from(
        { length: 30 },
        (_, index) =>
          pool.edit(
            index % 2 === 0 ? onBoardA : onBoardB,
            document,
            "timers",
            cell("k", `v${index}`),
          ),
      ),
    );
    assert(answers.every((answer) => answer.ok));
    // The vault worker holds every change, in the one order the actor applied them.
    const kept = CrdtDocument.create();
    kept.import(loaded(STATE, end));
    assertEquals(contentPlainValue(kept, FIXTURE_CARDS)["cells"], { k: "v29" });
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a token is refused for another document, another board and after close", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  try {
    const [document, other, boardA, boardB] = [newId(), newId(), newId(), newId()];
    await pool.open(boardA, opening(document, vaultEnd().port));
    await pool.open(boardB, opening(other, vaultEnd().port));
    // A board that does not show the document gets no token for it.
    await assertRejects(() => pool.grant(document, boardB, PERSON), ContentTokenRefused);
    const token = await pool.grant(document, boardA, PERSON);
    const elsewhere = await pool.edit(token, other, "timers", cell("x", "y"));
    assert(!elsewhere.ok && elsewhere.error instanceof ContentTokenRefused);
    const forged = await pool.edit("f".repeat(32), document, "timers", cell("x", "y"));
    assert(!forged.ok && forged.error instanceof ContentTokenRefused);
    // Board A closes: its token is revoked and, held by no board, the document closes.
    await pool.release(boardA);
    assertEquals(pool.holdersOf(document), []);
    const late = await pool.edit(token, document, "timers", cell("x", "y"));
    assert(!late.ok && late.error instanceof ContentTokenRefused);
    // A malformed token never reaches the actor: the worker refuses the message by name.
    await assertRejects(() => pool.edit("not a token", document, "timers", []));
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a worker killed mid-edit reopens its documents with every kept edit", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  const lost: LostDocument[][] = [];
  pool.onLost((documents) => lost.push([...documents]));
  try {
    const [document, board] = [newId(), newId()];
    const end = vaultEnd();
    await pool.open(board, opening(document, end.port));
    const token = await pool.grant(document, board, PERSON);
    for (let index = 0; index < 5; index += 1) {
      assert((await pool.edit(token, document, "timers", cell(`k${index}`, "kept"))).ok);
    }
    // The worker dies with an edit on its way: that edit's caller hears it failed, never "done".
    const inFlight = pool.edit(token, document, "timers", cell("late", "maybe"));
    const restarted = pool.crashWorkerOf(document);
    await assertRejects(() => inFlight, ContentUnavailable);
    assertEquals(await restarted, [{ document, boards: [board] }]);
    assertEquals(lost, [[{ document, boards: [board] }]]);
    // The old token went with the worker.
    const stale = await pool.edit(token, document, "timers", cell("x", "y"));
    assert(!stale.ok && stale.error instanceof ContentTokenRefused);
    // Opened again from the vault worker's copy, every acknowledged edit is there.
    const again = vaultEnd();
    await pool.open(board, opening(document, again.port, loaded(STATE, end)));
    const fresh = await pool.grant(document, board, PERSON);
    assert((await pool.edit(fresh, document, "timers", cell("after", "restart"))).ok);
    const kept = CrdtDocument.create();
    kept.import(loaded(loaded(STATE, end), again));
    const cells = contentPlainValue(kept, FIXTURE_CARDS)["cells"];
    for (let index = 0; index < 5; index += 1) {
      assertEquals(Reflect.get(Object(cells), `k${index}`), "kept");
    }
    assertEquals(Reflect.get(Object(cells), "after"), "restart");
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a supervised worker that fails is restarted and its documents told lost", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  const supervisor = new Supervisor();
  const lost: LostDocument[][] = [];
  pool.onLost((documents) => lost.push([...documents]));
  // A listener that throws is logged, and the others still hear.
  pool.onLost(() => {
    throw new RangeError("a broken listener");
  });
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  try {
    pool.supervise(supervisor);
    const [document, board] = [newId(), newId()];
    await pool.open(board, opening(document, vaultEnd().port));
    pool.failWorkerOf(document);
    // While it restarts, the document is refused by name, then opens again.
    await assertRejects(() => pool.grant(document, board, PERSON), ContentUnavailable);
    // A worker's start loads and checks its code, which takes seconds on a busy machine.
    for (let wait = 0; wait < 1_200 && lost.length === 0; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assertEquals(lost, [[{ document, boards: [board] }]]);
    assert(
      logged.some((line) => line.includes("a broken listener")),
      "the broken listener is logged",
    );
    assert(await pool.open(board, opening(document, vaultEnd().port)));
  } finally {
    unroute();
    supervisor.close();
    pool.close();
  }
});

/**
 * A rows document of three rows with names, as the window query's fixture holds them.
 */
function rowsState(): Uint8Array {
  joinContentType("tables", FIXTURE_ROWS);
  const document = createContentDocument(FIXTURE_ROWS, 1);
  applyContentEdits(document, FIXTURE_ROWS, [
    { operation: "set", root: "columns", key: "name", value: "Name" },
    ...[0, 1, 2].flatMap((index) => [
      { operation: "set", root: "rows", key: `r${index}`, value: {} },
      { operation: "set", root: "cells", key: `r${index}.name`, value: `row ${index}` },
    ]),
  ]);
  document.commit("seed");
  return document.exportSince(null);
}

/**
 * Collects a window subscription's messages, and waits for the next one of a kind.
 */
function windowListener() {
  const messages: ContentWindowMessage[] = [];
  const waiting: Array<() => void> = [];
  return {
    messages,
    listener: (message: ContentWindowMessage) => {
      messages.push(message);
      waiting.splice(0).forEach((wake) => wake());
    },
    async next(kind: ContentWindowMessage["kind"]): Promise<ContentWindowMessage> {
      for (let round = 0; round < 200; round++) {
        const found = messages.find((each) => each.kind === kind);
        if (found !== undefined) return found;
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
          setTimeout(resolve, 50);
        });
      }
      throw new TypeError(`no ${kind} message arrived`);
    },
  };
}

const ROWS_REQUEST = { start: 0, count: 10, fields: ["name"] };

Deno.test("content pool: a block view reads its window from the document's worker, then patches", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  try {
    const document = newId();
    const board = newId();
    await pool.open(board, {
      document,
      type: FIXTURE_ROWS.type,
      state: rowsState(),
      installed: 1,
      floor: 0,
    });
    const view = windowListener();
    pool.window({ board, document, block: "k1" }, ROWS_REQUEST, view.listener);
    const window = await view.next("window");
    assert(window.kind === "window");
    assertEquals(window.window.rows.map((row) => row.values), [["row 0"], ["row 1"], ["row 2"]]);
    const token = await pool.grant(document, board, PERSON);
    const edited = await pool.edit(token, document, "tables", [
      { operation: "set", root: "cells", key: "r1.name", value: "renamed" },
    ]);
    assert(edited.ok);
    const patch = await view.next("patch");
    assertEquals(patch, {
      kind: "patch",
      sequence: 1,
      total: 3,
      rows: [{ index: 1, row: { id: "r1", values: ["renamed"] } }],
    });
    // The board closes: its view hears closed.
    await pool.release(board);
    await view.next("closed");
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a window for a board that does not hold the document, or of no form, is refused", async () => {
  // Each window is refused alone, by name, in the core or in the worker.
  const pool = await ContentPool.start(1, startFixtureWorker);
  try {
    const document = newId();
    const board = newId();
    await pool.open(board, {
      document,
      type: FIXTURE_ROWS.type,
      state: rowsState(),
      installed: 1,
      floor: 0,
    });
    const stranger = windowListener();
    pool.window({ board: newId(), document, block: "k1" }, ROWS_REQUEST, stranger.listener);
    assertEquals(await stranger.next("refused"), { kind: "refused", reason: "unreadable" });
    const hostile = windowListener();
    pool.window(
      { board, document, block: "k1" },
      { ...ROWS_REQUEST, fields: ["__proto__"] },
      hostile.listener,
    );
    assertEquals(await hostile.next("refused"), { kind: "refused", reason: "bad_request" });
    const unknown = windowListener();
    pool.window(
      { board, document, block: "k1" },
      { ...ROWS_REQUEST, fields: ["secret"] },
      unknown.listener,
    );
    assertEquals(await unknown.next("refused"), { kind: "refused", reason: "unknown_field" });
    const deep = windowListener();
    pool.window({ board, document, block: "k1", depth: 2 }, ROWS_REQUEST, deep.listener);
    assertEquals(await deep.next("refused"), { kind: "refused", reason: "too_deep" });
    const badBlock = windowListener();
    pool.window({ board, document, block: "../x" }, ROWS_REQUEST, badBlock.listener);
    assertEquals(await badBlock.next("refused"), { kind: "refused", reason: "bad_request" });
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a worker killed under a live window ends it with closed", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  try {
    const document = newId();
    const board = newId();
    await pool.open(board, {
      document,
      type: FIXTURE_ROWS.type,
      state: rowsState(),
      installed: 1,
      floor: 0,
    });
    const view = windowListener();
    const close = pool.window({ board, document, block: "k1" }, ROWS_REQUEST, view.listener);
    await view.next("window");
    await pool.crashWorkerOf(document);
    await view.next("closed");
    // Closing after the end is a no-op.
    close();
  } finally {
    pool.close();
  }
});

/**
 * A vault with one content document of the fixture type, its files and journal served in this
 * process the way the vault worker serves them.
 */
async function withContentVault(
  run: (kit: { files: ContentFiles; storage: VaultStorage; document: string }) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-content-pool-" }));
  try {
    const { storage } = await createVault(join(root, "Vault"));
    const document = newId();
    await DocumentStore.create(storage, `docs/${document}`, "content", FIXTURE_CARDS.type);
    const store = await DocumentStore.open(storage, `docs/${document}`, REPLICA);
    store.document.import(STATE);
    await store.save();
    const files = new ContentFiles(storage, REPLICA, new BoardJournal(join(root, "journal")));
    await run({ files, storage, document });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Loads `document` from `files` and opens it on the pool for `board`, its port connected.
 */
async function openFromVault(
  pool: ContentPool,
  files: ContentFiles,
  document: string,
  board: string,
) {
  const loaded = await files.load(document);
  const channel = new MessageChannel();
  connectContent(files, document, channel.port1);
  await pool.open(board, {
    ...opening(document, channel.port2, loaded.state),
    saved: loaded.saved,
  });
}

/**
 * The document as its files alone hold it.
 */
async function onDisk(storage: VaultStorage, document: string) {
  const store = await DocumentStore.open(storage, `docs/${document}`, REPLICA);
  return contentPlainValue(store.document, FIXTURE_CARDS)["cells"];
}

Deno.test("content pool: the actor cuts the chunks, and closing writes what is left", async () => {
  await withContentVault(async ({ files, storage, document }) => {
    const pool = await ContentPool.start(1, startFixtureWorker);
    try {
      const board = newId();
      await openFromVault(pool, files, document, board);
      const token = await pool.grant(document, board, PERSON);
      for (let index = 0; index < 3; index += 1) {
        assert((await pool.edit(token, document, "timers", cell(`k${index}`, "v"))).ok);
      }
      await pool.release(board);
      for (let wait = 0; wait < 400 && files.has(document); wait += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assertEquals(files.has(document), false);
      assertEquals(await onDisk(storage, document), { k0: "v", k1: "v", k2: "v" });
    } finally {
      pool.close();
    }
  });
});

Deno.test("content pool: a worker killed before its save reopens from the journal and saves it", async () => {
  await withContentVault(async ({ files, storage, document }) => {
    const pool = await ContentPool.start(1, startFixtureWorker);
    try {
      const board = newId();
      await openFromVault(pool, files, document, board);
      const token = await pool.grant(document, board, PERSON);
      assert((await pool.edit(token, document, "timers", cell("typed", "before the crash"))).ok);
      // Killed at once, before its save a moment later: the edit is only in the journal.
      await pool.crashWorkerOf(document);
      assertEquals(await onDisk(storage, document), {});
      await openFromVault(pool, files, document, board);
      await pool.release(board);
      for (let wait = 0; wait < 400 && files.has(document); wait += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assertEquals(await onDisk(storage, document), { typed: "before the crash" });
    } finally {
      pool.close();
    }
  });
});

/**
 * This device, as a signed vault knows it (ADR-0404 §4, #1750).
 */
const DEVICE: DeviceIdentity = {
  replica: "01JB8Q00000000000000000DEV",
  seed: new Uint8Array(32).fill(7),
  name: "Test device",
};

/**
 * A signed vault made by `DEVICE` with one content document of the fixture type, made by it.
 */
async function withSignedContent(
  run: (kit: { files: ContentFiles; storage: VaultStorage; document: string }) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-signed-content-" }));
  try {
    const { storage } = await createVault(join(root, "Vault"), new Date(), null, null, DEVICE);
    const document = newId();
    await DocumentStore.create(storage, `docs/${document}`, "content", FIXTURE_CARDS.type);
    const store = await DocumentStore.open(storage, `docs/${document}`, DEVICE.replica);
    store.document.import(
      createContentDocument(FIXTURE_CARDS, 1, DEVICE.replica).exportSince(null),
    );
    await store.save();
    const journal = new BoardJournal(join(root, "journal"));
    await run({ files: new ContentFiles(storage, DEVICE.replica, journal), storage, document });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Edits `document` on `pool` for one board, lets it go, and answers the document as its files
 * then hold it, with the files a reopen skipped.
 */
async function editAndReload(
  pool: ContentPool,
  kit: { files: ContentFiles; storage: VaultStorage; document: string },
) {
  const board = newId();
  const loaded = await kit.files.load(kit.document);
  const channel = new MessageChannel();
  connectContent(kit.files, kit.document, channel.port1);
  await pool.open(board, {
    ...opening(kit.document, channel.port2, loaded.state),
    type: FIXTURE_CARDS.type,
    saved: loaded.saved,
  });
  const token = await pool.grant(kit.document, board, PERSON);
  assert((await pool.edit(token, kit.document, "timers", cell("signed", "saved"))).ok);
  await pool.release(board);
  for (let wait = 0; wait < 400 && kit.files.has(kit.document); wait += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const store = await DocumentStore.open(kit.storage, `docs/${kit.document}`, DEVICE.replica);
  return {
    cells: contentPlainValue(store.document, FIXTURE_CARDS)["cells"],
    skipped: store.skipped,
  };
}

Deno.test("content pool: in a signed vault a content edit saves under this device and reloads", async () => {
  await withSignedContent(async (kit) => {
    const pool = await ContentPool.start(1, startFixtureWorker);
    try {
      pool.useWriter(DEVICE.replica);
      const reloaded = await editAndReload(pool, kit);
      assertEquals(reloaded.skipped, []);
      assertEquals(reloaded.cells, { signed: "saved" });
    } finally {
      pool.close();
    }
  });
});

Deno.test("content pool: without this device's writer, a signed vault refuses the chunk by name", async () => {
  // The fault the writer fixes: a change under a random peer is no change of this device.
  await withSignedContent(async (kit) => {
    const pool = await ContentPool.start(1, startFixtureWorker);
    try {
      const reloaded = await editAndReload(pool, kit);
      assertEquals(reloaded.cells, {});
      assert(reloaded.skipped.length > 0, "the chunk is refused, never read as this device's");
    } finally {
      pool.close();
    }
  });
});

Deno.test("content pool: a document counts what it decoded, and unloads for every board that held it", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  const lost: LostDocument[][] = [];
  pool.onLost((documents) => lost.push([...documents]));
  try {
    const [document, boardA, boardB] = [newId(), newId(), newId()];
    await pool.open(boardA, opening(document, vaultEnd().port));
    await pool.open(boardB, opening(document));
    const opened = (await pool.decoded()).find((each) => each.document === document)?.bytes ?? 0;
    assert(opened > 0, "the import is counted");
    const token = await pool.grant(document, boardA, PERSON);
    await pool.edit(token, document, "timers", cell("k", "v"));
    const edited = (await pool.decoded()).find((each) => each.document === document)?.bytes ?? 0;
    assert(edited > opened, "a root an edit reads is counted");
    assert(await pool.unload(document));
    assertEquals(pool.holdersOf(document), []);
    assertEquals(lost.at(-1)?.[0]?.document, document);
    assertEquals([...(lost.at(-1)?.[0]?.boards ?? [])].sort(), [boardA, boardB].sort());
    assertEquals((await pool.decoded()).some((each) => each.document === document), false);
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a vault worker that never answers a save does not hold a close", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  try {
    const [document, board] = [newId(), newId()];
    // The vault end keeps every batch but answers no save, as a vault worker stuck on a full disk.
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => {
      if (event.data instanceof Uint8Array) channel.port1.postMessage({ kept: 1 });
    };
    await pool.open(board, opening(document, channel.port2));
    const token = await pool.grant(document, board, PERSON);
    await pool.edit(token, document, "timers", cell("k", "v"));
    const started = performance.now();
    await pool.release(board);
    assertFasterThan(
      performance.now() - started,
      15_000,
      "the close waits a bounded time for its save",
    );
    assertEquals(pool.holdersOf(document), []);
    channel.port1.close();
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a group's content is in a chunk on disk before its index half runs", async () => {
  await withContentVault(async ({ files, storage, document }) => {
    const pool = await ContentPool.start(1, startFixtureWorker);
    try {
      const board = newId();
      await openFromVault(pool, files, document, board);
      const token = await pool.grant(document, board, PERSON);
      const half = { token, document, planner: "timers", edits: cell("grouped", "v") };
      let seenOnDisk: unknown = null;
      const answer = await commitGroup(pool, [half], async (link) => {
        seenOnDisk = await onDisk(storage, document);
        assertEquals(link.deps[0]?.document, document);
        return { ok: true, seq: 1 };
      });
      assert(answer.ok);
      assertEquals(seenOnDisk, { grouped: "v" });
      // A board worker that fails between the commits: the content goes back, through the worker.
      const again = { ...half, edits: cell("crashed", "v") };
      const crash = () => Promise.reject(new ContentTokenRefused("board worker failed"));
      await assertRejects(() => commitGroup(pool, [again], crash), ContentTokenRefused);
      await pool.save(document);
      assertEquals(await onDisk(storage, document), { grouped: "v" });
    } finally {
      pool.close();
    }
  });
});

Deno.test("content pool: a document's search entries are heard as it opens and after its edits", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  const heard: ContentSearchEntries[] = [];
  const stop = pool.onSearchEntries((entries) => heard.push(entries));
  try {
    // Opened: the document's entries are heard once its worker reads them.
    const document = newId();
    const board = newId();
    await pool.open(board, opening(document, vaultEnd().port));
    const opened = await eventually(
      () => heard.find((each) => each.document === document),
      "the open",
    );
    assert(opened.entries.some((entry) => entry.text.includes("Cards")), JSON.stringify(opened));
    const token = await pool.grant(document, board, PERSON);
    assert((await pool.edit(token, document, "timers", cell("k", "harbor"))).ok);
    // The edit is read a pause later, at a new version.
    const edited = await eventually(
      () => heard.find((each) => each.document === document && each.version !== opened.version),
      "the edit",
    );
    assert(edited.entries.some((entry) => entry.text.includes("harbor")));
    // A listener that stopped hears nothing more.
    stop();
    const count = heard.length;
    assert((await pool.edit(token, document, "timers", cell("k", "later"))).ok);
    await new Promise((resolve) => setTimeout(resolve, 800));
    assertEquals(heard.length, count);
  } finally {
    stop();
    pool.close();
  }
});

Deno.test("content pool: a search entries notice of no form is refused whole", async () => {
  const good = {
    type: "content.searchEntries",
    document: "01JB8Q0000000000000000DATA",
    version: "v.0a",
    entries: [{ key: "r1", text: "harbor" }],
  };
  assertEquals(readSearchEntries(good)?.entries, good.entries);
  // Each one breaks one field of a good notice, or is no notice at all.
  const refused: unknown[] = [
    { ...good, document: "../../escape/00000000000000" },
    { ...good, document: "__proto__" },
    { ...good, version: "v/../x" },
    { ...good, version: "x".repeat(257) },
    { ...good, entries: [{ key: "", text: "x" }] },
    { ...good, entries: [{ key: "r1", text: 7 }] },
    { ...good, entries: "harbor" },
    { ...good, extra: true },
    null,
    "content.searchEntries",
  ];
  await expectPrototypeUntouched(() => {
    for (const notice of refused) {
      assertEquals(readSearchEntries(notice), null, JSON.stringify(notice)?.slice(0, 80));
    }
  });
});

Deno.test("content pool: a worker is recycled only past its floor and twice what it decoded", () => {
  assertEquals(wasteful(null, 0), false, "a high water nobody read decides nothing");
  assertEquals(wasteful(RECYCLE_FLOOR_BYTES - 1, 0), false);
  assertEquals(wasteful(RECYCLE_FLOOR_BYTES, 0), true);
  assertEquals(wasteful(RECYCLE_FLOOR_BYTES * 2, RECYCLE_FLOOR_BYTES), true);
  assertEquals(wasteful(RECYCLE_FLOOR_BYTES * 2, RECYCLE_FLOOR_BYTES + 1), false);
  assertEquals(wasteful(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER), false);
});

Deno.test("content pool: an idle worker past its high water is recycled, its documents saved and reopened", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  const lost: LostDocument[][] = [];
  pool.onLost((documents) => lost.push([...documents]));
  try {
    const [document, board] = [newId(), newId()];
    const end = vaultEnd();
    await pool.open(board, {
      document,
      type: FIXTURE_ROWS.type,
      state: rowsState(),
      installed: 1,
      floor: 0,
      changes: end.port,
    });
    // The worker reads its own WebAssembly memory: the high water is known and covers the document.
    const [memory] = await pool.memory();
    assert(memory !== undefined && memory.highWater !== null && memory.highWater > 0);
    // While a view has a window of the document, the worker is not idle and stays.
    const view = windowListener();
    const close = pool.window({ board, document, block: "k1" }, ROWS_REQUEST, view.listener);
    await view.next("window");
    assertEquals(await pool.recycleIdle(0), 0);
    assertEquals(lost, []);
    close();
    // Idle, with a high water past twice what it decoded: saved, started again, told lost.
    assertEquals(await pool.recycleIdle(0), 1);
    assertEquals(lost.at(-1)?.[0]?.document, document);
    // Below the floor nothing is recycled.
    assertEquals(await pool.recycleIdle(Number.MAX_SAFE_INTEGER), 0);
  } finally {
    pool.close();
  }
});

Deno.test("content pool: a plugin's plan runs inside the worker's actor for the writer, kept and refused by name", async () => {
  const pool = await ContentPool.start(1, startFixtureWorker);
  try {
    const document = newId();
    const board = newId();
    const end = vaultEnd();
    await pool.open(board, opening(document, end.port));
    const token = await pool.grant(document, board, AGENT);
    const done = await pool.run(token, document, "timers", "cell.set", { key: "k", value: "v" });
    assert(done.ok && done.edits === 1);
    const kept = CrdtDocument.create();
    kept.import(loaded(STATE, end));
    assertEquals(contentPlainValue(kept, FIXTURE_CARDS)["cells"], { k: "v" });
    // A plan the type lacks, one that refuses the input and the wrong planner are refused by name.
    for (
      const [planner, plan, input] of [
        ["timers", "cell.nope", {}],
        ["timers", "constructor", {}],
        ["timers", "cell.set", { key: 1, value: "v" }],
        ["timers", "cell.set", null],
        ["other", "cell.set", { key: "k", value: "v" }],
      ] as const
    ) {
      const refused = await pool.run(token, document, planner, plan, input);
      assert(!refused.ok, plan);
    }
    // A name of no form never reaches the actor: the worker refuses the message.
    await assertRejects(() => pool.run(token, document, "timers", "__proto__", {}), ProtocolError);
    // A forged token is the token's refusal, not a plan's.
    const forged = await pool.run("f".repeat(32), document, "timers", "cell.set", {});
    assert(!forged.ok && forged.error instanceof ContentTokenRefused);
    // The writer's own undo takes the run back.
    const undone = await pool.undo(token, document);
    assert(undone.ok);
  } finally {
    pool.close();
  }
});
