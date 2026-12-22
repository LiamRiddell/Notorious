/**
 * @module
 * The core's opening path for block views' content (#1754): a window is asked for by board and
 * block, the block's document is loaded and opened once for the board however many views ask,
 * and every message reaches the page on the board's topic. Hostile: a block that points at
 * nothing, a type no plugin reads, a document that will not load, a window closed while its
 * document opens, a flood of windows on one board, prototype names, a worker that fails and is
 * restarted, and a board let go mid-open.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { ContentWindowMessage } from "@notorious/plugins";
import { IOError, NotFoundError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import type { ContentAnswer, ContentOpenRequest, LostDocument } from "../src/contentPool.ts";
import {
  type ContentPointer,
  ContentViews,
  type ContentWindowEvent,
  LazyContentPool,
  loadFromVault,
  MAX_WINDOWS_PER_BOARD,
  type StartedContentPool,
} from "../src/contentViews.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";
const DOCUMENT = "01JB8Q00000000000000000DOC";

/**
 * A pool the test drives: it records opens and windows, and lets the test answer a window.
 */
class FakePool implements StartedContentPool {
  readonly opens: { board: string; request: ContentOpenRequest }[] = [];
  readonly windows: {
    viewer: { board: string; document: string; block: string };
    request: unknown;
    tell: (message: ContentWindowMessage) => void;
    closed: boolean;
  }[] = [];
  readonly released: string[] = [];
  readonly floors: { document: string; floor: number; window: boolean }[] = [];
  readonly holders = new Map<string, Set<string>>();
  readonly #lost = new Set<(lost: readonly LostDocument[]) => void>();
  failOpen = false;
  readonly writers: string[] = [];
  stopped = 0;

  useWriter(replica: string): void {
    this.writers.push(replica);
  }

  supervise(): void {}

  /**
   * What the documents decoded: nothing, in this stand-in.
   */
  decoded(): Promise<{ readonly document: string; readonly bytes: number }[]> {
    return Promise.resolve([]);
  }

  /**
   * Recycles nothing, in this stand-in.
   */
  recycleIdle(): Promise<number> {
    return Promise.resolve(0);
  }

  /**
   * Unloads nothing, in this stand-in.
   */
  unload(): Promise<boolean> {
    return Promise.resolve(true);
  }

  close(): void {
    this.stopped += 1;
  }

  holdersOf(document: string): readonly string[] {
    return [...(this.holders.get(document) ?? [])];
  }

  open(board: string, request: ContentOpenRequest): Promise<boolean> {
    this.opens.push({ board, request });
    if (this.failOpen) return Promise.reject(new IOError({ message: "the worker refused" }));
    const set = this.holders.get(request.document) ?? new Set<string>();
    const first = set.size === 0;
    set.add(board);
    this.holders.set(request.document, set);
    return Promise.resolve(first);
  }

  setFloor(document: string, floor: number, window = false): Promise<void> {
    this.floors.push({ document, floor, window });
    return Promise.resolve();
  }

  window(
    viewer: { board: string; document: string; block: string },
    request: unknown,
    listener: (message: ContentWindowMessage) => void,
  ): () => void {
    const entry = { viewer, request, tell: listener, closed: false };
    this.windows.push(entry);
    return () => {
      entry.closed = true;
    };
  }

  release(board: string): Promise<void> {
    this.released.push(board);
    for (const set of this.holders.values()) set.delete(board);
    return Promise.resolve();
  }

  onLost(listener: (lost: readonly LostDocument[]) => void): () => void {
    this.#lost.add(listener);
    return () => this.#lost.delete(listener);
  }

  /**
   * This fake's documents are never searched: no worker reads their entries.
   */
  onSearchEntries(): () => void {
    return () => {};
  }

  /**
   * A token naming the document and board, in this stand-in; edits and steps are taken as made.
   */
  grant(document: string, board: string): Promise<string> {
    return Promise.resolve(`${document} ${board}`);
  }

  edit(): Promise<ContentAnswer> {
    return Promise.resolve({ ok: true, edits: 0 });
  }

  run(): Promise<ContentAnswer> {
    return Promise.resolve({ ok: true, edits: 0 });
  }

  revokeEditing(): Promise<void> {
    return Promise.resolve();
  }

  undoGroup(): Promise<ContentAnswer> {
    return Promise.resolve({ ok: true, edits: 0 });
  }

  redoGroup(): Promise<ContentAnswer> {
    return Promise.resolve({ ok: true, edits: 0 });
  }

  save(): Promise<boolean> {
    return Promise.resolve(true);
  }

  lose(lost: readonly LostDocument[]): void {
    for (const document of lost) this.holders.delete(document.document);
    for (const listener of this.#lost) listener(lost);
  }
}

/**
 * Views over a fake pool, with the events they sent and the loads they asked for.
 */
function harness(pointers: Record<string, ContentPointer | null> = {}) {
  const pool = new FakePool();
  const events: ContentWindowEvent[] = [];
  const loads: string[] = [];
  // The floor each board's vault sets for the tables plugin, and the floors asked for.
  const floors = new Map<string, number>();
  // The boards whose vault's floor window is open.
  const windows = new Set<string>();
  const asked: string[] = [];
  // Every load is recorded; one asked to fail rejects as a moved vault would.
  let failLoad = false;
  let failFloor = false;
  const views = new ContentViews({
    pool: () => Promise.resolve(pool),
    pointerOf: (_board, block) =>
      Promise.resolve(Object.hasOwn(pointers, block) ? pointers[block] ?? null : null),
    plugin: (type) => type === "table" ? { owner: "tables", installed: 1 } : null,
    floorOf: (board, plugin) => {
      asked.push(`${board} ${plugin}`);
      if (failFloor) return Promise.reject(new IOError({ message: "the vault moved" }));
      return Promise.resolve({ floor: floors.get(board) ?? 0, window: windows.has(board) });
    },
    load: (board, document) => {
      loads.push(`${board} ${document}`);
      if (failLoad) return Promise.reject(new IOError({ message: "the vault moved" }));
      return Promise.resolve({
        state: new Uint8Array([1]),
        saved: new Uint8Array([2]),
        changes: new MessageChannel().port1,
      });
    },
    emit: (event) => events.push(event),
  });
  return {
    pool,
    events,
    loads,
    views,
    floors,
    windows,
    asked,
    failLoads: () => {
      failLoad = true;
    },
    failFloors: (fail: boolean) => {
      failFloor = fail;
    },
  };
}

/**
 * Lets the opening path's awaits run.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

const TABLE: ContentPointer = { document: DOCUMENT, type: "table" };
const REQUEST = { start: 0, count: 60, fields: ["name"] };

Deno.test("content views: a window opens the block's document once and reaches the board topic", async () => {
  const { pool, events, loads, views } = harness({ t1: TABLE, t2: TABLE });
  const first = views.open(BOARD, "t1", REQUEST);
  const second = views.open(BOARD, "t2", REQUEST);
  await settle();
  assertEquals(loads, [`${BOARD} ${DOCUMENT}`], "loaded once for the board");
  assertEquals(pool.opens.length, 1);
  assertEquals(pool.windows.map((each) => each.viewer.block), ["t1", "t2"]);
  assertEquals(pool.windows[0]?.request, REQUEST, "the request goes on for the worker to read");
  pool.windows[0]?.tell({ kind: "refused", reason: "unknown_field" });
  assertEquals(events, [{
    type: "board.content.window",
    board: BOARD,
    subscription: first,
    message: { kind: "refused", reason: "unknown_field" },
  }]);
  assert(first !== second);
});

Deno.test("content views: a second board joins without loading the document again", async () => {
  const { pool, loads, views } = harness({ t1: TABLE });
  views.open(BOARD, "t1", REQUEST);
  await settle();
  views.open(OTHER, "t1", REQUEST);
  await settle();
  assertEquals(loads.length, 1);
  assertEquals(pool.opens.map((each) => each.board), [BOARD, OTHER]);
  assertEquals(pool.opens[1]?.request.changes, undefined);
});

Deno.test("content views: no pointer or no plugin is refused as unreadable, opening nothing", async () => {
  const { pool, events, views } = harness({ none: null, doc: { document: DOCUMENT, type: "doc" } });
  views.open(BOARD, "none", REQUEST);
  views.open(BOARD, "doc", REQUEST);
  views.open(BOARD, "missing", REQUEST);
  await settle();
  assertEquals(pool.opens.length, 0);
  assertEquals(events.map((each) => each.message), [
    { kind: "refused", reason: "unreadable" },
    { kind: "refused", reason: "unreadable" },
    { kind: "refused", reason: "unreadable" },
  ]);
});

Deno.test("content views: a document that will not load is refused, and the next view tries again", async () => {
  const context = harness({ t1: TABLE });
  context.failLoads();
  context.views.open(BOARD, "t1", REQUEST);
  await settle();
  assertEquals(context.events[0]?.message, { kind: "refused", reason: "unreadable" });
  context.pool.failOpen = true;
  context.views.open(BOARD, "t1", REQUEST);
  await settle();
  assertEquals(context.loads.length, 2, "a failed load is not kept");
});

Deno.test("content views: a window closed while its document opens is never routed", async () => {
  const { pool, views } = harness({ t1: TABLE });
  const subscription = views.open(BOARD, "t1", REQUEST);
  views.close(BOARD, subscription);
  await settle();
  assertEquals(pool.windows.length, 0);
});

Deno.test("content views: closing by another board does nothing; closing closes the pool's window", async () => {
  const { pool, events, views } = harness({ t1: TABLE });
  const subscription = views.open(BOARD, "t1", REQUEST);
  await settle();
  views.close(OTHER, subscription);
  assertEquals(pool.windows[0]?.closed, false);
  views.close(BOARD, subscription);
  assertEquals(pool.windows[0]?.closed, true);
  pool.windows[0]?.tell({ kind: "closed" });
  assertEquals(events.length, 0, "nothing reaches the page after it closed the window");
});

Deno.test("content views: a board holds at most its share of windows", async () => {
  const { events, views } = harness({ t1: TABLE });
  for (let at = 0; at < MAX_WINDOWS_PER_BOARD + 3; at++) views.open(BOARD, "t1", REQUEST);
  await settle();
  const refused = events.filter((each) => each.message.kind === "refused");
  assertEquals(refused.length, 3);
});

Deno.test("content views: letting a board go closes its windows and releases it", async () => {
  const { pool, views } = harness({ t1: TABLE });
  views.open(BOARD, "t1", REQUEST);
  views.open(OTHER, "t1", REQUEST);
  await settle();
  await views.release(BOARD);
  assertEquals(pool.windows.map((each) => each.closed), [true, false]);
  assertEquals(pool.released, [BOARD]);
  // A board with nothing open is not released again.
  await views.release(BOARD);
  assertEquals(pool.released, [BOARD]);
});

Deno.test("content views: a document a failed worker held is opened again by the next view", async () => {
  const { pool, loads, views } = harness({ t1: TABLE });
  views.open(BOARD, "t1", REQUEST);
  await settle();
  pool.lose([{ document: DOCUMENT, boards: [BOARD] }]);
  views.open(BOARD, "t1", REQUEST);
  await settle();
  assertEquals(loads.length, 2);
});

Deno.test("content views: prototype names as blocks point at nothing", async () => {
  const { pool, events, views } = harness({});
  for (const word of PROTOTYPE_WORDS) views.open(BOARD, word, REQUEST);
  await settle();
  assertEquals(pool.opens.length, 0);
  assert(events.every((each) => each.message.kind === "refused"));
  views.dispose();
});

Deno.test("lazy content pool: started once with this device's writer, and started again after a failure", async () => {
  const fake = new FakePool();
  let starts = 0;
  let fail = true;
  const pool = new LazyContentPool(() => null, () => "replica-1", () => {
    starts += 1;
    if (fail) return Promise.reject(new IOError({ message: "no worker" }));
    return Promise.resolve(fake);
  });
  await assertRejects(() => pool.get(), IOError);
  fail = false;
  await Promise.all([pool.get(), pool.get()]);
  assertEquals(starts, 2, "a failed start is forgotten, a second call shares the first");
  assertEquals(fake.writers, ["replica-1"]);
  await pool.close();
  await pool.close();
  assertEquals(fake.stopped, 1);
});

Deno.test("load from vault: a board with no vault is refused, and a failed load closes its port", async () => {
  await assertRejects(() => loadFromVault(null, BOARD, DOCUMENT), NotFoundError);
  let given: MessagePort | null = null;
  const thread = {
    loadContent: (_document: string, port: MessagePort) => {
      given = port;
      return Promise.reject(new IOError({ message: "the vault moved" }));
    },
  };
  await assertRejects(() => loadFromVault(thread, BOARD, DOCUMENT), IOError);
  assert(given !== null);
});

Deno.test("content views: a document opens under the floor its board's vault sets (ADR-0408)", async () => {
  const { pool, floors, asked, views } = harness({ t1: TABLE, t2: TABLE });
  floors.set(BOARD, 2);
  views.open(BOARD, "t1", REQUEST);
  views.open(BOARD, "t2", REQUEST);
  await settle();
  // Asked once per board and document, for the plugin that owns the type, and sent with the open,
  // so this device, which runs tables 1, opens it refusing every edit as `update_required`.
  assertEquals(asked, [`${BOARD} tables`]);
  assertEquals(pool.opens.map((each) => [each.request.installed, each.request.floor]), [[1, 2]]);
  assertEquals(pool.floors, []);
});

Deno.test("content views: a board joining an open document passes on its vault's floor now", async () => {
  const { pool, floors, views } = harness({ t1: TABLE });
  views.open(BOARD, "t1", REQUEST);
  await settle();
  // A floor set since the first open reaches the document when the next board joins it.
  floors.set(OTHER, 3);
  views.open(OTHER, "t1", REQUEST);
  await settle();
  assertEquals(pool.opens.map((each) => each.request.floor), [0, 3]);
  assertEquals(pool.floors, [{ document: DOCUMENT, floor: 3, window: false }]);
});

Deno.test("content views: a vault that cannot say its floor opens nothing, and the next view tries again", async () => {
  const { pool, events, loads, views, failFloors } = harness({ t1: TABLE });
  failFloors(true);
  const refused = views.open(BOARD, "t1", REQUEST);
  await settle();
  // Never opened at a floor of 0 it was not told: refused, with nothing loaded or opened.
  assertEquals(events, [{
    type: "board.content.window",
    board: BOARD,
    subscription: refused,
    message: { kind: "refused", reason: "unreadable" },
  }]);
  assertEquals([loads.length, pool.opens.length], [0, 0]);
  failFloors(false);
  views.open(BOARD, "t1", REQUEST);
  await settle();
  assertEquals(pool.opens.length, 1);
});

Deno.test("content views: a floor's open window goes with the open and with a joining board", async () => {
  const { pool, floors, windows, views } = harness({ t1: TABLE });
  floors.set(BOARD, 2);
  windows.add(BOARD);
  views.open(BOARD, "t1", REQUEST);
  await settle();
  assertEquals(pool.opens.map((each) => each.request.window), [true]);
  // Every device has acknowledged by the time the next board joins: the window has closed.
  floors.set(OTHER, 2);
  views.open(OTHER, "t1", REQUEST);
  await settle();
  assertEquals(pool.floors, [{ document: DOCUMENT, floor: 2, window: false }]);
});

Deno.test("content views: a command opens a new document for its board once, and only a type a plugin here owns", async () => {
  const { pool, loads, views } = harness();
  await views.openFor(BOARD, TABLE);
  await views.openFor(BOARD, TABLE);
  assertEquals([loads.length, pool.opens.length], [1, 1], "opened once, as a view would");
  assertEquals(pool.holdersOf(DOCUMENT), [BOARD]);
  for (const type of ["doc", ...PROTOTYPE_WORDS]) {
    await assertRejects(() => views.openFor(BOARD, { document: DOCUMENT, type }));
  }
  assertEquals(pool.opens.length, 1);
});

Deno.test("content views: a document whose folder has not synced here is Arriving, unlogged, and the next view tries again", async () => {
  const pool = new FakePool();
  const events: ContentWindowEvent[] = [];
  let arrived = false;
  const logged: string[] = [];
  const stop = routeErrorLog((line) => logged.push(line));
  // Routing hands on what earlier tests logged first; only what this one logs counts.
  logged.length = 0;
  try {
    const views = new ContentViews({
      pool: () => Promise.resolve(pool),
      pointerOf: () => Promise.resolve(TABLE),
      plugin: () => ({ owner: "tables", installed: 1 }),
      floorOf: () => Promise.resolve({ floor: 0, window: false }),
      // Until its files sync, the vault answers that the document has not arrived.
      load: () =>
        arrived
          ? Promise.resolve({
            state: new Uint8Array([1]),
            saved: new Uint8Array([2]),
            changes: new MessageChannel().port1,
          })
          : Promise.reject(
            new NotFoundError({
              code: "vault.content-arriving",
              message: "content document has not arrived in this vault yet",
            }),
          ),
      emit: (event) => events.push(event),
    });
    views.open(BOARD, "t1", REQUEST);
    await settle();
    assertEquals(events.map((each) => each.message), [{ kind: "refused", reason: "arriving" }]);
    assertEquals([pool.opens.length, logged.length], [0, 0]);
    // Once it has synced, the next view opens it.
    arrived = true;
    views.open(BOARD, "t1", REQUEST);
    await settle();
    assertEquals(pool.opens.length, 1);
  } finally {
    stop();
  }
});

Deno.test("content views: each state a pointed block can be in ends its window as that state, and none opens a document", async () => {
  const unavailable = ["newer", "plugin_off", "unreleased"] as const;
  for (const reason of unavailable) {
    const pool = new FakePool();
    const events: ContentWindowEvent[] = [];
    const views = new ContentViews({
      pool: () => Promise.resolve(pool),
      pointerOf: () => Promise.resolve(TABLE),
      plugin: () => ({ unavailable: reason }),
      floorOf: () => Promise.resolve({ floor: 0, window: false }),
      load: () =>
        Promise.reject(new Error("a document is never loaded for a type no plugin reads")),
      emit: (event) => events.push(event),
    });
    views.open(BOARD, "t1", REQUEST);
    await settle();
    assertEquals(events.map((each) => each.message), [{ kind: "refused", reason }], reason);
    assertEquals(pool.opens.length, 0, reason);
    // A command that needs the type opened is refused too, never given a token for it.
    await assertRejects(() => views.openFor(BOARD, TABLE));
  }
});

Deno.test("content views: a document in the trash is Trashed for a page and for an agent, unlogged, and a restored one opens", async () => {
  const pool = new FakePool();
  const events: ContentWindowEvent[] = [];
  let trashed = true;
  const logged: string[] = [];
  const stop = routeErrorLog((line) => logged.push(line));
  logged.length = 0;
  try {
    const views = new ContentViews({
      pool: () => Promise.resolve(pool),
      pointerOf: () => Promise.resolve(TABLE),
      plugin: () => ({ owner: "tables", installed: 1 }),
      floorOf: () => Promise.resolve({ floor: 0, window: false }),
      load: () =>
        trashed
          ? Promise.reject(
            new NotFoundError({
              code: "vault.content-trashed",
              message: "the content document is in the trash",
            }),
          )
          : Promise.resolve({
            state: new Uint8Array([1]),
            saved: new Uint8Array([2]),
            changes: new MessageChannel().port1,
          }),
      emit: (event) => events.push(event),
    });
    views.open(BOARD, "t1", REQUEST);
    await settle();
    assertEquals(events.map((each) => each.message), [{ kind: "refused", reason: "trashed" }]);
    // An agent's read of the same block gets the same state.
    const read = await views.readOnce(
      BOARD,
      "t1",
      TABLE,
      { owner: "tables", installed: 1 },
      REQUEST,
      50,
    );
    assertEquals(read, { kind: "refused", reason: "trashed" });
    assertEquals([pool.opens.length, logged.length], [0, 0]);
    trashed = false;
    views.open(BOARD, "t1", REQUEST);
    await settle();
    assertEquals(pool.opens.length, 1);
  } finally {
    stop();
  }
});
