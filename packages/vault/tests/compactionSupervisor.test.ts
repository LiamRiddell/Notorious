/**
 * The compaction worker (compactionRebuild.ts, compactionWorker.ts, compactionSupervisor.ts,
 * ADR-0414 §6, #1765): the state is rebuilt by the route the document's size calls for, in a
 * worker fenced to its own code, and a worker that fails, forges its answer or never answers is
 * stopped with nothing written, every save kept and the next run finishing.
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { IOError, LimitExceededError, TimeoutError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { forgetRunaways, runawayCount, STOP_GRACE_MS } from "@notorious/protocol";
import { boardFolder, newId, VaultService } from "../module.ts";
import { type RebuildFiles, rebuildState } from "../src/compactionRebuild.ts";
import {
  COMPACTION_WORKER_URL,
  type CompactionFence,
  compactionPermissions,
  rebuildHere,
  rebuildInWorker,
} from "../src/compactionSupervisor.ts";
import { COMPACT_AFTER_CHUNKS } from "../src/compaction.ts";

const fixture = (name: string) => new URL(`./compactionFixtures/${name}`, import.meta.url);

/**
 * A board's files as a compaction reads them: no snapshot, and the chunks three writers made in
 * turns, each on the last.
 */
function boardFiles(turns: number): RebuildFiles {
  const shared = Board.create();
  shared.addBlock({ id: "start", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  shared.commit("start");
  const chunks = [shared.document.exportSince(null)];
  const writers = [CrdtDocument.create(), CrdtDocument.create(), CrdtDocument.create()];
  for (let turn = 0; turn < turns; turn++) {
    const writer = writers[turn % writers.length];
    if (writer === undefined) continue;
    writer.importBatch(chunks);
    const before = writer.version();
    Board.open(writer).addBlock({ id: `n${turn}`, kind: "note", x: turn, y: 0, w: 1, h: 1 });
    writer.commit(`note ${turn}`);
    chunks.push(writer.exportSince(before));
  }
  return { snapshots: [], claimed: [], chunks };
}

/**
 * The canonical snapshot of a state, which two routes holding the same changes agree on.
 */
function canonical(state: Uint8Array): Uint8Array {
  const document = CrdtDocument.create();
  document.import(state);
  return document.exportCanonicalSnapshot();
}

Deno.test("rebuild: a small document takes the canonical route, the same bytes in any order", () => {
  const files = boardFiles(12);
  const forward = rebuildState(files);
  const backward = rebuildState({ ...files, chunks: [...files.chunks].reverse() });
  assertEquals(forward.route, "canonical");
  assertEquals(forward.unreadable, []);
  assertEquals(forward.state, backward.state);
});

Deno.test("rebuild: past the threshold the binary route holds the canonical route's state", () => {
  const files = boardFiles(12);
  const binary = rebuildState(files, 1);
  assertEquals(binary.route, "binary");
  assertEquals(canonical(binary.state), rebuildState(files).state);
  // A large base takes the change-by-change route, and still holds the same state.
  const base = rebuildState({ ...files, chunks: files.chunks.slice(0, 6) }).state;
  const onBase = rebuildState({
    snapshots: [base],
    claimed: files.chunks.slice(0, 6),
    chunks: files.chunks.slice(6),
  }, 1);
  assertEquals(onBase.route, "binary");
  assertEquals(canonical(onBase.state), rebuildState(files).state);
});

Deno.test("rebuild: a snapshot that does not read covers nothing and is named by its place", () => {
  const files = boardFiles(4);
  const rebuilt = rebuildState({ ...files, snapshots: [new Uint8Array(32).fill(7)] });
  assertEquals(rebuilt.unreadable, [0]);
  assertEquals(rebuilt.state, rebuildState(files).state);
});

Deno.test("worker: the compaction worker answers the state the vault worker would rebuild", async () => {
  const files = boardFiles(8);
  const inWorker = await rebuildInWorker()(files);
  assertEquals(inWorker, await rebuildHere(files));
});

Deno.test("fault: a worker that never answers is stopped by its supervisor, and the next run finishes", async () => {
  const files = boardFiles(2);
  const error = await assertRejects(
    () => rebuildInWorker({ module: fixture("silentWorker.ts"), timeoutMs: 300 })(files),
    TimeoutError,
  );
  assertEquals(error.code, "compaction.silent");
  assertEquals((await rebuildInWorker()(files)).state, rebuildState(files).state);
});

/**
 * A run on a worker that spins past its stop; answers once its stop is over. A worker that was
 * still loading on a busy machine when its time ran out is ended idle and no runaway, so the run
 * is tried again, up to three times.
 */
async function runAway(files: RebuildFiles, module: URL): Promise<void> {
  const expected = runawayCount() + 1;
  for (let attempt = 0; attempt < 3 && runawayCount() < expected; attempt++) {
    const silent = await assertRejects(
      () => rebuildInWorker({ module, timeoutMs: 4_000 })(files),
      TimeoutError,
    );
    assertEquals(silent.code, "compaction.silent");
    // The stop waits out its grace before it counts the worker a runaway.
    const end = performance.now() + STOP_GRACE_MS + 3_000;
    while (runawayCount() < expected && performance.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

Deno.test("fault: workers that run on past their stop are never stacked: a second holds every new one back (ADR-0451)", async () => {
  // The runtime does not end a busy worker when it is stopped: it runs until its rebuild returns.
  const files = boardFiles(2);
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await runAway(files, fixture("busyWorker.ts"));
    assertEquals(runawayCount(), 1);
    // One is tolerated, so the next run may start beside it.
    await runAway(files, fixture("busyWorker.ts"));
    assertEquals(runawayCount(), 2);
    // A second runaway: no compaction worker starts, and the recovery is to restart the app.
    const held = await assertRejects(() => rebuildInWorker()(files), LimitExceededError);
    assertEquals(held.code, "worker.runaways");
    assertEquals(held.recovery, "restart-app");
    // Once they end, the next run finishes.
    const over = performance.now() + 15_000;
    while (runawayCount() > 0 && performance.now() < over) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assertEquals(runawayCount(), 0);
    assertEquals((await rebuildInWorker()(files)).state, rebuildState(files).state);
  } finally {
    restore();
    forgetRunaways();
  }
  assert(lines.some((line) => line.includes("worker.runaway")), "each runaway is logged");
});

Deno.test("fault: a worker that dies mid-compaction is a failed run, never an answer", async () => {
  const error = await assertRejects(
    () => rebuildInWorker({ module: fixture("crashingWorker.ts") })(boardFiles(2)),
    IOError,
  );
  assertEquals(error.code, "compaction.failed");
});

Deno.test("hostile: a forged answer is refused by name and touches no prototype", async () => {
  await expectPrototypeUntouched(async () => {
    const error = await assertRejects(
      () => rebuildInWorker({ module: fixture("forgingWorker.ts") })(boardFiles(2)),
      IOError,
    );
    assertEquals(error.code, "compaction.failed");
  });
});

Deno.test("hostile: damaged chunk bytes come back as the worker's typed error", async () => {
  const files = boardFiles(2);
  await assertRejects(
    () => rebuildInWorker()({ ...files, chunks: [...files.chunks, new Uint8Array(40).fill(3)] }),
    Error,
    "could not be read",
  );
});

/**
 * The first message a worker started from `module` with `permissions` answers to `request`.
 */
async function firstAnswer(module: URL, permissions: CompactionFence, request: unknown) {
  const worker = new Worker(module, { type: "module", deno: { permissions } });
  try {
    return await new Promise<unknown>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent) => resolve(event.data);
      worker.onerror = (event: ErrorEvent) => {
        event.preventDefault();
        reject(new IOError({ code: "io.failed", message: event.message }));
      };
      worker.postMessage(request);
    });
  } finally {
    worker.terminate();
  }
}

Deno.test("fence: a compaction worker reads no vault, writes nothing and reaches no network", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-fence-" }));
  try {
    const secret = join(root, "doc.json");
    await Deno.writeTextFile(secret, "{}");
    const module = fixture("peekingWorker.ts");
    const answer = await firstAnswer(module, compactionPermissions(), secret);
    assertEquals(answer, { read: true, write: true, net: true, env: true });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("hostile: the worker refuses a request that does not read, and oversized lists at once", async () => {
  const permissions = compactionPermissions();
  const requests = [
    { type: "compaction.rebuild", snapshots: "not a list", claimed: [], chunks: [] },
    { type: "compaction.rebuild", snapshots: [], claimed: [], chunks: [7] },
    {
      type: "compaction.rebuild",
      snapshots: [],
      claimed: [],
      chunks: Array.from({ length: 100_001 }, () => new Uint8Array(0)),
    },
  ];
  for (const request of requests) {
    const answer = await firstAnswer(COMPACTION_WORKER_URL, permissions, request);
    assert(typeof answer === "object" && answer !== null && "type" in answer);
    assertEquals(answer.type, "compaction.failed");
  }
});

/**
 * The snapshot files of a board's folder.
 */
async function snapshotsOf(folder: string, board: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(join(folder, boardFolder(board), "snapshots"))) {
    if (entry.name.endsWith(".snap")) names.push(entry.name);
  }
  return names.sort();
}

/**
 * Saves enough notes on a board, a chunk each, that letting it go is due a compaction.
 */
async function fillAndLetGo(vault: VaultService, board: string, from: number): Promise<void> {
  for (let index = from; index < from + COMPACT_AFTER_CHUNKS + 1; index++) {
    const document = CrdtDocument.create();
    document.import(await vault.loadBoard(board));
    const before = document.version();
    Board.open(document).addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
    document.commit(`note ${index}`);
    vault.append(board, document.exportSince(before));
    await vault.flush(board);
  }
  await vault.unload(board);
  await vault.compactions();
}

/**
 * How many notes a board holds, read back through the vault.
 */
async function notesOn(vault: VaultService, board: string): Promise<number> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  return Board.open(document).blocks().size;
}

Deno.test("fault: a compaction worker killed mid-run leaves the old snapshot readable and every save kept", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-compact-" }));
  const folder = join(root, "vault");
  try {
    const vault = await VaultService.start(folder, newId(), true);
    const board = present((await newBoard(vault, "Budget")).board);
    await fillAndLetGo(vault, board, 0);
    const first = await snapshotsOf(folder, board);
    assertEquals(first.length, 1);
    // The next run's worker dies, then one never answers: nothing is written either time.
    vault.compaction.rebuild = rebuildInWorker({ module: fixture("crashingWorker.ts") });
    await fillAndLetGo(vault, board, 100);
    vault.compaction.rebuild = rebuildInWorker({
      module: fixture("silentWorker.ts"),
      timeoutMs: 300,
    });
    await fillAndLetGo(vault, board, 200);
    assertEquals(await snapshotsOf(folder, board), first);
    const saved = 3 * (COMPACT_AFTER_CHUNKS + 1);
    assertEquals(await notesOn(vault, board), saved);
    // With a working worker the next run finishes, and the board still holds every note.
    vault.compaction.rebuild = rebuildInWorker();
    await fillAndLetGo(vault, board, 300);
    assert((await snapshotsOf(folder, board)).some((name) => !first.includes(name)));
    assertEquals(await notesOn(vault, board), saved + COMPACT_AFTER_CHUNKS + 1);
    await vault.close();
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("fence: a compaction worker is given no file at all, nothing to write, no network, no environment and nothing to run (ADR-0414 addendum)", () => {
  assertEquals(compactionPermissions(), {
    read: false,
    write: false,
    net: false,
    env: false,
    run: false,
    ffi: false,
    sys: false,
    import: false,
  });
});
