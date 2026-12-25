/**
 * @module
 * What others changed on a board since a point, asked of a real core (#4327, ADR-0712): each
 * scenario the ticket promises, by its own name, with Sam at the core, an agent and a second
 * person on its collaboration server, and Ana's own device on a copy of the vault. Then what is
 * refused by name, never as an empty list, and what a worker or a vault that goes away leaves.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { removeWithRetry } from "#test-kit";
import { admittedDevice, coreDevice, rememberDevice, syncFolder, testDevice } from "#vault-devices";
import { CollaborationClient } from "@notorious/collaboration-server";
import { Board, CrdtDocument } from "@notorious/model";
import {
  type BoardPoint,
  type ChangedPage,
  type ChangedWriter,
  type CommandCall,
  MAX_REPLAY_SESSIONS,
  type WorkerChannel,
} from "@notorious/protocol";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import {
  boardFolder,
  buildArchivePiece,
  DocumentStore,
  encodeSnapshot,
  MemoryAppState,
  newId,
  openVault,
  trustOf,
  writeArchivePiece,
} from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { HISTORY_THREAD, ReplayRefusal, ReplayService } from "../src/replayService.ts";
import { startThread } from "../src/threads.ts";
import { boardInProject } from "./projectKit.ts";

const SAM: ChangedWriter = { kind: "person", name: "Sam" };
const VAULT = "01JB8Q0000000000000000VAVT";
const ANAS_REPLICA = "01JB8Q00000000000000000ANA";
const FIRST_PAGE = { until: null, from: 0, count: 200 };

/**
 * The blocks the scenarios call stickies. They are notes here: a core on its own has no sticky, and
 * the same scenarios run on real stickies in e2e/scenarios/board/changed-since-list.feature.
 */
const STICKIES = ["s1", "s2", "s3", "s4"];

/**
 * What each test gets: Sam's core, the folder everything is in, the vault's folder and id, and
 * the board "Plan" with the four blocks Sam put there.
 */
interface Opened {
  readonly core: AppCore;
  readonly appState: MemoryAppState;
  readonly root: string;
  readonly folder: string;
  readonly vault: string;
  readonly board: string;
}

async function withPlan(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-since-" }));
  const appState = new MemoryAppState();
  const location = join(root, "Documents");
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: location },
    () => newId(),
  );
  try {
    const { path: folder, id: vault } = present((await core.createVault("Trip", location)).vault);
    const board = present((await boardInProject(core, "Plan")).board);
    await asWriter({ core, board }, SAM, ...STICKIES.map(add));
    await run({ core, appState, root, folder, vault, board });
  } finally {
    // A close that fails fails the test, and the folder goes either way.
    try {
      await core.close();
    } finally {
      await removeWithRetry(root);
    }
  }
}

function add(id: string): CommandCall {
  const block = { id, kind: "note", x: 0, y: 0, w: 200, h: 200, text: `text of ${id}` };
  return { command: "board.block.add", input: { block } };
}

function move(id: string, x: number): CommandCall {
  return { command: "board.block.move", input: { id, x, y: 0 } };
}

function rewrite(id: string, text: string): CommandCall {
  return { command: "board.text.insert", input: { id, at: 0, text } };
}

/**
 * Runs each of `calls` as a change of its own, by a writer that says hello as `writer` and lets
 * go of what it wrote.
 */
async function asWriter(
  { core, board }: Pick<Opened, "core" | "board">,
  writer: ChangedWriter,
  ...calls: CommandCall[]
): Promise<void> {
  const client = new CollaborationClient(await core.connectAgent(board));
  try {
    await client.hello(writer);
    await client.subscribe(board);
    for (const call of calls) {
      const reply = await client.run(board, [call]);
      assert(reply.type === "done", `${call.command} by ${writer.name}: ${JSON.stringify(reply)}`);
    }
    await client.unlock(board, [...STICKIES, "n1", "n2"]);
  } finally {
    client.close();
  }
}

const RESEARCH: ChangedWriter = { kind: "agent", name: "Research" };
const ANA: ChangedWriter = { kind: "person", name: "Ana" };

/**
 * The point the board is at, asked for as a caller with no point does.
 */
async function pointOf(core: AppCore, board: string): Promise<BoardPoint> {
  const page = await core.changedSince(board, null, FIRST_PAGE, SAM);
  assertEquals([page.rows, page.total], [[], 0], "with no point there is nothing to list");
  return page.point;
}

/**
 * A page's rows as short lines, `writer: item kinds`, sorted.
 */
function lines(page: ChangedPage): string[] {
  return page.rows
    .map(({ writer, of, item, kinds }) => `${writer?.name}: ${of}:${item} ${kinds.join(" and ")}`)
    .sort();
}

/**
 * The refusal of a call that must be refused as a point the board doesn't hold.
 */
async function pointRefusal(call: () => Promise<unknown>): Promise<[string, unknown, string]> {
  const error = await assertRejects(call, InvalidOperationError);
  return [error.code, error.context, error.message];
}

const UNKNOWN: [string, unknown, string] = [
  "core.point-not-held",
  { reason: "unknown" },
  "This board doesn't hold that point.",
];

/**
 * Closes Sam's app and opens it again on the same vault. An open board takes in what another
 * device wrote when it opens again, never while it is open (ADR-0304).
 */
async function reopened(
  { core, appState, root }: Opened,
  run: (again: AppCore) => Promise<void>,
): Promise<void> {
  await core.close();
  const options = { appState, person: "Sam", defaultLocation: join(root, "Documents") };
  const again = await AppCore.start(options, () => newId());
  try {
    assertEquals(await again.reopenLast(), true);
    await run(again);
  } finally {
    await again.close();
  }
}

/**
 * Ana's own device, admitted to Sam's vault: a copy of the vault's folder, and what a core on it
 * remembers.
 */
async function anasDevice({ appState, root, folder, board }: Opened) {
  const device = testDevice(ANAS_REPLICA, 9);
  const storage = await admittedDevice(folder, await coreDevice(appState, folder), device);
  // The vault saves a moment after the last edit, so the copy waits for the files to hold it.
  await eventually(async () => {
    const { document } = await DocumentStore.open(storage, boardFolder(board), ANAS_REPLICA);
    const saved = Board.open(document);
    return STICKIES.every((id) => saved.block(id) !== undefined);
  }, "the board's files holding every block");
  const copy = join(root, "Ana", "Trip");
  await syncFolder(folder, copy);
  const state = new MemoryAppState();
  await rememberDevice(state, copy, device);
  return { copy, state };
}

Deno.test("One row for each block a writer changed", async () => {
  await withPlan(async (opened) => {
    const { core, board } = opened;
    const point = await pointOf(core, board);
    const edits = [1, 2, 3, 4, 5].map((step) => rewrite("s1", `${step} `));
    await asWriter(opened, RESEARCH, ...edits);
    const page = await core.changedSince(board, point, FIRST_PAGE, SAM);
    assertEquals(lines(page), ["Research: block:s1 changed"]);
    assertEquals([page.total, page.unplaced], [1, 0]);
    assertEquals(page.rows[0]?.writer, RESEARCH);
    // The row's time is the one the whole history gives the writer's last edit.
    const replay = await core.replayOpen(board);
    const timeline = await core.replayTimeline(replay.session, 0, 1_000, null);
    await core.replayClose(replay.session);
    const last = present(timeline.entries.findLast((entry) => entry.author?.name === "Research"));
    assertEquals(page.rows[0]?.at, last.time);
  });
});

Deno.test("My own changes are not listed", async () => {
  await withPlan(async (opened) => {
    const { core, board } = opened;
    const point = await pointOf(core, board);
    await asWriter(opened, SAM, move("s1", 300));
    await asWriter(opened, RESEARCH, move("s2", 400));
    const page = await core.changedSince(board, point, FIRST_PAGE, SAM);
    assertEquals(lines(page), ["Research: block:s2 moved"]);
    // And the agent, asking for itself, hears of Sam's change and not its own.
    const theirs = await core.changedSince(board, point, FIRST_PAGE, RESEARCH);
    assertEquals(lines(theirs), ["Sam: block:s1 moved"]);
  });
});

Deno.test("Two writers on one block are two rows", async () => {
  await withPlan(async (opened) => {
    const { core, board } = opened;
    const point = await pointOf(core, board);
    await asWriter(opened, RESEARCH, rewrite("s1", "rewritten "));
    await asWriter(opened, ANA, move("s1", 500));
    const page = await core.changedSince(board, point, FIRST_PAGE, SAM);
    assertEquals(lines(page), ["Ana: block:s1 moved", "Research: block:s1 changed"]);
  });
});

Deno.test("A row says what happened", async () => {
  await withPlan(async (opened) => {
    const { core, board } = opened;
    const point = await pointOf(core, board);
    const line = { command: "board.connector.add", input: { id: "c1", from: "s1", to: "s2" } };
    await asWriter(
      opened,
      RESEARCH,
      add("n1"),
      move("s2", 600),
      rewrite("s3", "rewritten "),
      { command: "board.block.remove", input: { id: "s4" } },
      line,
    );
    const page = await core.changedSince(board, point, FIRST_PAGE, SAM);
    assertEquals(lines(page), [
      "Research: block:n1 added",
      "Research: block:s2 moved",
      "Research: block:s3 changed",
      "Research: block:s4 removed",
      "Research: connector:c1 added",
    ]);
  });
});

Deno.test("Something added and removed again is not listed", async () => {
  await withPlan(async (opened) => {
    const { core, board } = opened;
    const point = await pointOf(core, board);
    const gone = { command: "board.block.remove", input: { id: "n1" } };
    await asWriter(opened, RESEARCH, add("n1"), gone);
    const page = await core.changedSince(board, point, FIRST_PAGE, SAM);
    assertEquals([page.rows, page.total, page.writers], [[], 0, []]);
    assert(page.point.heads.join() !== point.heads.join(), "the board has moved on all the same");
  });
});

Deno.test("A change that arrives late is listed", async () => {
  await withPlan(async (opened) => {
    const { core, root, folder, board } = opened;
    const { copy, state } = await anasDevice(opened);
    const options = { appState: state, person: "Ana", defaultLocation: join(root, "Ana") };
    const hers = await AppCore.start(options, () => newId());
    try {
      await hers.runCommand("app.vault.open", { path: copy });
      await asWriter({ core: hers, board }, ANA, move("s3", 700));
    } finally {
      await hers.close();
    }
    // Sam's board has gone on, so its point is later than Ana's move by every count.
    for (const x of [10, 20, 30]) await asWriter(opened, SAM, move("s1", x));
    const point = await pointOf(core, board);
    await syncFolder(copy, folder);
    await reopened(opened, async (again) => {
      const page = await again.changedSince(board, point, FIRST_PAGE, SAM);
      assertEquals(lines(page), ["Ana: block:s3 moved"]);
    });
  });
});

Deno.test("changed since: later pages hold to the first page's point while the board goes on", async () => {
  await withPlan(async (opened) => {
    const { core, board } = opened;
    const point = await pointOf(core, board);
    await asWriter(opened, RESEARCH, move("s1", 100), move("s2", 100), move("s3", 100));
    const first = await core.changedSince(board, point, { until: null, from: 0, count: 2 }, SAM);
    await asWriter(opened, RESEARCH, move("s4", 100));
    const rest = { until: first.point, from: 2, count: 2 };
    const second = await core.changedSince(board, point, rest, SAM);
    assertEquals([first.total, second.total, second.point], [3, 3, first.point]);
    assertEquals([...first.rows, ...second.rows].map((row) => row.item), [
      "s3",
      "s2",
      "s1",
    ]);
    const past = await core.changedSince(board, point, { ...rest, from: 9 }, SAM);
    assertEquals([past.rows, past.total], [[], 3]);
  });
});

Deno.test("changed since: security: a point the board doesn't hold and a board nobody holds are refused by name", async () => {
  await withPlan(async ({ core, board }) => {
    const { heads, at } = await pointOf(core, board);
    const [counter, peer] = present(heads[0]).split("@");
    // One change past the last, a counter a 32-bit reading would wrap to 0, and another board's.
    for (const head of [`${Number(counter) + 1}@${peer}`, `4294967296@${peer}`, "0@12345"]) {
      const ask = () => core.changedSince(board, { heads: [head], at }, FIRST_PAGE, SAM);
      assertEquals(await pointRefusal(ask), UNKNOWN, head);
    }
    const missing = await assertRejects(
      () => core.changedSince(newId(), null, FIRST_PAGE, SAM),
      NotFoundError,
    );
    assertEquals(missing.code, "core.board-missing");
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        await assertRejects(() => core.changedSince(word, null, FIRST_PAGE, SAM), NotFoundError);
      }
    });
    // A refusal leaves the board answering as it did.
    assertEquals((await core.changedSince(board, { heads, at }, FIRST_PAGE, SAM)).rows, []);
  });
});

/**
 * Thins `board` on disk as compaction does: its first `cut` changes go to the archive, and its
 * snapshot keeps the rest.
 */
async function thinOnDisk(
  { appState, folder, board }: Opened,
  cut: number,
): Promise<void> {
  const device = await coreDevice(appState, folder);
  const { storage } = await openVault(folder, null, device);
  const store = await DocumentStore.open(storage, boardFolder(board), device.replica);
  const piece = buildArchivePiece(store.document.exportSnapshot(), cut);
  await writeArchivePiece(storage, store.folder, piece);
  const thinned = store.document.exportThinnedSnapshot(piece.to);
  const snapshot = await encodeSnapshot(store.coverage(), thinned);
  await storage.create(`${store.folder}/snapshots/${snapshot.name}`, snapshot.bytes);
  await trustOf(storage)?.signSnapshot(store.folder, snapshot.name);
}

Deno.test("changed since: a point older than the history the board keeps is refused as older", async () => {
  await withPlan(async (opened) => {
    const { core, board } = opened;
    const early = await pointOf(core, board);
    for (const x of [1, 2, 3, 4, 5, 6]) await asWriter(opened, SAM, move("s1", x * 10));
    const late = await pointOf(core, board);
    await asWriter(opened, RESEARCH, move("s2", 50));
    await core.close();
    await thinOnDisk(opened, 9);
    await reopened(opened, async (again) => {
      const refused = await pointRefusal(() => again.changedSince(board, early, FIRST_PAGE, SAM));
      assertEquals(refused, [
        "core.point-not-held",
        { reason: "older" },
        "This point is older than the full history this board keeps.",
      ]);
      // A point the kept history reaches is still answered.
      const page = await again.changedSince(board, late, FIRST_PAGE, SAM);
      assertEquals(lines(page), ["Research: block:s2 moved"]);
    });
  });
});

/**
 * A board with one note, as the vault answers its history.
 */
function noteBoard(): { state: Uint8Array; archive: [] } {
  const board = Board.create(CrdtDocument.create());
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10, text: "1" });
  board.commit("add");
  return { state: board.document.exportSnapshot(), archive: [] };
}

const FROM_NOTHING = { point: null, until: null, self: SAM, from: 0, count: 10 };

/**
 * A replay service whose history workers the test can stop, closed after `run`.
 */
async function withService(
  run: (service: ReplayService, workers: WorkerChannel[]) => Promise<void>,
): Promise<void> {
  const workers: WorkerChannel[] = [];
  const service = new ReplayService({
    notify: () => {},
    startWorker: async () => {
      const { channel } = await startThread(HISTORY_THREAD, { vault: ".", searchIndex: "." });
      workers.push(channel);
      return channel;
    },
  });
  try {
    await run(service, workers);
  } finally {
    await service.closeAll();
  }
}

Deno.test("changed since: twenty questions leave no replay open and share one worker", async () => {
  await withService(async (service, workers) => {
    const read = () => Promise.resolve(noteBoard());
    for (let ask = 0; ask < 20; ask++) {
      const answer = await service.changedSince(VAULT, read, FROM_NOTHING);
      assert(typeof answer !== "string");
    }
    assertEquals([service.size, workers.length], [0, 1]);
    // Every replay the app may hold can still be opened, and then a question waits its turn.
    for (let open = 0; open < MAX_REPLAY_SESSIONS; open++) await service.open(newId(), VAULT, read);
    const full = await assertRejects(
      () => service.changedSince(VAULT, read, FROM_NOTHING),
      ReplayRefusal,
    );
    assertEquals([full.code, full.reason], ["core.replay-refused", "refused"]);
  });
});

Deno.test("changed since: fault: a worker that stops, or bytes it cannot read, refuse one question and not the next", async () => {
  await withService(async (service, workers) => {
    const read = () => Promise.resolve(noteBoard());
    await service.changedSince(VAULT, read, FROM_NOTHING);
    // The worker's channel fails while the vault is still reading, as when its thread dies.
    const stopping = service.changedSince(VAULT, () => {
      workers[0]?.close();
      return read();
    }, FROM_NOTHING);
    assertEquals((await assertRejects(() => stopping, ReplayRefusal)).reason, "unavailable");
    assert(typeof await service.changedSince(VAULT, read, FROM_NOTHING) !== "string");
    assertEquals(workers.length, 2, "the next question starts a worker of its own");
    const bad = { state: new Uint8Array([1, 2, 3]), archive: [] };
    await assertRejects(
      () => service.changedSince(VAULT, () => Promise.resolve(bad), FROM_NOTHING),
      ReplayRefusal,
    );
    assert(typeof await service.changedSince(VAULT, read, FROM_NOTHING) !== "string");
  });
});

Deno.test("changed since: fault: a vault that closes while it is read refuses the question as closed", async () => {
  await withService(async (service, workers) => {
    let answer: (copy: ReturnType<typeof noteBoard>) => void = () => {};
    const held = new Promise<ReturnType<typeof noteBoard>>((resolve) => (answer = resolve));
    const asked = assertRejects(
      () => service.changedSince(VAULT, () => held, FROM_NOTHING),
      ReplayRefusal,
    );
    await service.closeVault(VAULT);
    assertEquals((await asked).reason, "closed");
    answer(noteBoard());
    assertEquals([service.size, service.running], [0, false], "nothing is left running");
    // Opened again, the vault is answered by a new worker.
    const read = () => Promise.resolve(noteBoard());
    assert(typeof await service.changedSince(VAULT, read, FROM_NOTHING) !== "string");
    assertEquals(workers.length, 2);
  });
});
