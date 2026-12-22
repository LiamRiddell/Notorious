/**
 * @module
 * The vault-on-Loro benchmark (build prompt 02): for boards of 1,000, 10,000 and 50,000
 * blocks, the time to open from a snapshot and from chunks alone, memory, disk size, and the
 * time to compact; then the same for an encrypted vault, whose every file but the manifest is
 * sealed (#1483, ADR-0339), held to the same open budgets; then the disk cost of a simulated day
 * of heavy agent editing, scaled to a year. Run with `deno task benchmark:vault`; results go to
 * stdout as a table and as JSON.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { fromFileUrl, join } from "@std/path";
import { CrdtDocument, generateBoard, seededRandom } from "@notorious/model";
import {
  createBoard,
  createVault,
  type DeviceIdentity,
  openBoard,
  openVault,
  trustOf,
  type VaultStorage,
} from "@notorious/vault";
import { checkJson, type Infer, number, object } from "@notorious/validation";
import { newKeyBytes } from "@notorious/storage";
import { decodeHex, encodeHex } from "@std/encoding";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { itemAt, pick } from "./sampling.ts";
import { FormatError, InvalidOperationError, IOError } from "@notorious/validation/errors";

const REPLICA = "01JB8Q00000000000000000AAA";
const WRITERS = Array.from(
  { length: 15 },
  (_, i) => `01JB8Q000000000000000000${String(i).padStart(2, "0")}`,
);

/**
 * The device each replica writes as: every vault here signs its chunks and checks them against its
 * ledger, as the vault worker does (ADR-0404 section 4).
 */
function deviceOf(replica: string, fill: number): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Benchmark ${fill}` };
}

const OWNER = deviceOf(REPLICA, 1);

/**
 * The vault in `root` opened as `device`, admitted by the owner first when it is not the owner.
 */
async function admitted(root: string, owner: VaultStorage, device: DeviceIdentity) {
  const { storage } = await openVault(root, null, device);
  const ownerTrust = trustOf(owner);
  await ownerTrust?.refresh();
  const known = ownerTrust?.ledger.device(device.replica);
  if (ownerTrust === null || known === undefined) {
    throw new InvalidOperationError({ message: "the writer has not opened the vault" });
  }
  await ownerTrust.admit(device.replica, known.key, "member");
  await trustOf(storage)?.refresh();
  return storage;
}

async function folderBytes(path: string): Promise<number> {
  let total = 0;
  for await (const entry of Deno.readDir(path)) {
    const full = join(path, entry.name);
    if (entry.isDirectory) total += await folderBytes(full);
    else if (entry.isFile) total += (await Deno.stat(full)).size;
  }
  return total;
}

const mb = (bytes: number) => Math.round(bytes / 1e4) / 100;
const ms = (value: number) => Math.round(value);

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const value = await fn();
  return [value, performance.now() - start];
}

/**
 * What the child process reports for the board it opened: the time to open it, the memory it
 * took and how many blocks it holds.
 */
const CHILD_RESULT = object({
  openMs: number({ min: 0, max: Number.MAX_VALUE }),
  memoryBytes: number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE }),
  blocks: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * The child's report, typed from `CHILD_RESULT`.
 */
type ChildResult = Infer<typeof CHILD_RESULT>;

/**
 * Runs this file in a new process to open one board and report its time and memory.
 */
async function openInChild(
  root: string,
  id: string,
  key: Uint8Array | null,
): Promise<ChildResult> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-read",
      "--allow-write",
      "--v8-flags=--expose-gc",
      fromFileUrl(import.meta.url),
      "--open",
      root,
      id,
      ...(key === null ? [] : [encodeHex(key)]),
    ],
    stderr: "inherit",
  }).output();
  if (!output.success) throw new IOError({ message: "the child process failed" });
  const result = checkJson(CHILD_RESULT, new TextDecoder().decode(output.stdout), "child result");
  if (!result.ok) {
    throw new FormatError({ message: `${result.problem.path}: ${result.problem.message}` });
  }
  return result.value;
}

/**
 * The child side: open the board after the runtime and WASM are loaded, and measure.
 */
async function childOpen(root: string, id: string, keyHex: string | undefined): Promise<void> {
  // V8 offers `gc` only when the child is started with --expose-gc.
  const collector: unknown = Reflect.get(globalThis, "gc");
  const gc = () => {
    if (typeof collector === "function") Reflect.apply(collector, globalThis, []);
  };
  const key = keyHex === undefined ? null : decodeHex(keyHex);
  const { storage } = await openVault(root, key, OWNER);
  CrdtDocument.create().exportSince(null); // load the WASM module before measuring
  gc();
  const before = Deno.memoryUsage().rss;
  const start = performance.now();
  const opened = await openBoard(storage, id, REPLICA);
  const blocks = opened.board.blocks();
  const openMs = performance.now() - start;
  gc();
  const result: ChildResult = {
    openMs,
    memoryBytes: Deno.memoryUsage().rss - before,
    blocks: blocks.size,
  };
  printLine(JSON.stringify(result));
}

/**
 * Writes a generated board as chunks of `perChunk` blocks each, the way edits arrive.
 */
async function writeBoard(
  storage: VaultStorage,
  blocks: number,
  perChunk: number,
): Promise<string> {
  const { id, store, board } = await createBoard(storage, REPLICA);
  const source = generateBoard({ blocks, seed: 11 });
  let added = 0;
  const all = [...source.blocks().values()];
  for (const block of all) {
    const { parent, ...rest } = block;
    board.addBlock(parent === null ? rest : { ...rest, parent });
    if (++added % perChunk === 0) await store.save();
  }
  for (const connector of source.connectors().values()) {
    board.addConnector(connector.id, connector.from, connector.to, connector.label);
  }
  await store.save();
  return id;
}

interface SizeResult {
  blocks: number;
  chunks: number;
  openFromChunksMs: number;
  compactMs: number;
  openFromSnapshotMs: number;
  memoryMB: number;
  diskMB: number;
  snapshotMB: number;
}

async function measureSize(
  base: string,
  blocks: number,
  key: Uint8Array | null = null,
): Promise<SizeResult> {
  const root = join(base, `size-${blocks}${key === null ? "" : "-encrypted"}`);
  const { storage } = await createVault(root, new Date(), key, null, OWNER);
  const perChunk = 50;
  const id = await writeBoard(storage, blocks, perChunk);
  const [fromChunks, openFromChunksMs] = await timed(async () => {
    const opened = await openBoard(storage, id, REPLICA);
    opened.board.blocks();
    return opened;
  });
  const [snapshotPath, compactMs] = await timed(() => fromChunks.store.compact());
  // Open again in a fresh process, so the time is a cold open and the memory is the board's.
  const child = await openInChild(root, id, key);
  if (child.blocks !== blocks) {
    throw new InvalidOperationError({ message: "the board did not open whole" });
  }
  return {
    blocks,
    chunks: Math.ceil(blocks / perChunk) + 2,
    openFromChunksMs: ms(openFromChunksMs),
    compactMs: ms(compactMs),
    openFromSnapshotMs: ms(child.openMs),
    memoryMB: mb(child.memoryBytes),
    diskMB: mb(await folderBytes(join(root, "docs"))),
    snapshotMB: snapshotPath === null ? 0 : mb((await Deno.stat(join(root, snapshotPath))).size),
  };
}

interface DayResult {
  writers: number;
  saves: number;
  edits: number;
  bytesPerEdit: number;
  dayMB: number;
  yearMB: number;
  snapshotAfterDayMB: number;
}

/**
 * The 15 writers of a heavy day, each its own admitted device signing every chunk it saves, with
 * the board `id` open.
 */
async function admittedWriters(root: string, owner: VaultStorage, id: string) {
  const storages: VaultStorage[] = [];
  for (const [index, writer] of WRITERS.entries()) {
    storages.push(await admitted(root, owner, deviceOf(writer, index + 2)));
  }
  return await Promise.all(
    WRITERS.map((writer, index) => openBoard(itemAt(storages, index, "storage"), id, writer)),
  );
}

/**
 * A heavy day: 15 writers (people and agents) on a 1,000-block board, each saving every few
 * edits, for 4,000 saves and about 12,000 edits (moves, text, new notes). A year is 250 such
 * days, before any compaction thins the history.
 */
async function measureDay(base: string): Promise<DayResult> {
  const root = join(base, "day");
  const { storage } = await createVault(root, new Date(), null, null, OWNER);
  const id = await writeBoard(storage, 1000, 1000);
  const writers = await admittedWriters(root, storage, id);
  const start = await folderBytes(join(root, "docs"));
  const random = seededRandom(3);
  const first = itemAt(writers, 0, "writer");
  const ids = [...first.board.blocks().keys()];
  let edits = 0;
  let saves = 0;
  let next = 0; // new notes are edited only by the writer that made them, which never syncs here
  for (let save = 0; save < 4000; save++) {
    const writer = pick(writers, random, "writer");
    const count = 1 + Math.floor(random() * 5);
    for (let i = 0; i < count; i++) {
      const id = pick(ids, random, "block");
      const roll = random();
      if (roll < 0.5) {
        writer.board.moveBlock(id, Math.floor(random() * 9000), Math.floor(random() * 9000));
      } else if (roll < 0.9) {
        const block = writer.board.block(id);
        if (block !== undefined && block.kind !== "frame") {
          writer.board.insertText(id, block.text.length, " + 1");
        } else writer.board.setTitle(id, `Title ${save}`);
      } else {
        const fresh = `x${next++}`;
        writer.board.addBlock({
          id: fresh,
          kind: "note",
          x: 0,
          y: 0,
          w: 320,
          h: 120,
          text: "New: 2 x 3",
        });
      }
      edits++;
    }
    await writer.store.save();
    saves++;
  }
  const day = (await folderBytes(join(root, "docs"))) - start;
  const snapshot = await first.store.refresh().then(() => first.store.compact());
  return {
    writers: writers.length,
    saves,
    edits,
    bytesPerEdit: Math.round(day / edits),
    dayMB: mb(day),
    yearMB: mb(day * 250),
    snapshotAfterDayMB: snapshot === null ? 0 : mb((await Deno.stat(join(root, snapshot))).size),
  };
}

/**
 * The budgets this benchmark measures, by board size.
 */
const BUDGETS: Readonly<Record<string, number>> = {
  "canvas.open.1k-blocks": 1000,
  "vault.open.10k-blocks": 10_000,
};

/**
 * Compares the cold open times with their budgets; returns a line per budget missed.
 */
export function checkBudgets(
  file: unknown,
  sizes: readonly Pick<SizeResult, "blocks" | "openFromSnapshotMs">[],
): string[] {
  return missedBudgets(
    file,
    Object.entries(BUDGETS).map(([id, blocks]) => ({
      id,
      value: sizes.find((size) => size.blocks === blocks)?.openFromSnapshotMs ?? Number.NaN,
      unmeasured: `${id}: no board of ${blocks} blocks was measured`,
    })),
  );
}

if (import.meta.main && Deno.args[0] === "--open") {
  await childOpen(Deno.args[1] ?? "", Deno.args[2] ?? "", Deno.args[3]);
} else if (import.meta.main && Deno.args[0] === "--encrypted-only") {
  // The 1,000 and 10,000 block opens, plain and encrypted side by side, for a quick local run
  // (ADR-0336): `deno task benchmark:vault --encrypted-only`.
  const base = await Deno.makeTempDir({ prefix: "notorious-bench-" });
  try {
    const key = newKeyBytes();
    const plain: SizeResult[] = [];
    const encrypted: SizeResult[] = [];
    for (const blocks of [1000, 10_000]) {
      plain.push(await measureSize(base, blocks));
      encrypted.push(await measureSize(base, blocks, key));
    }
    printTable(plain);
    printTable(encrypted);
    printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, plain, encrypted }));
    reportMisses(checkBudgets(await readBudgetsFile(), encrypted));
  } finally {
    await Deno.remove(base, { recursive: true });
  }
} else if (import.meta.main) {
  const base = await Deno.makeTempDir({ prefix: "notorious-bench-" });
  try {
    const sizes: SizeResult[] = [];
    for (const blocks of [1000, 10_000, 50_000]) sizes.push(await measureSize(base, blocks));
    // The same boards in an encrypted vault, opened cold with the key, against the same budgets.
    const encrypted: SizeResult[] = [];
    const key = newKeyBytes();
    for (const blocks of [1000, 10_000]) encrypted.push(await measureSize(base, blocks, key));
    const day = await measureDay(base);
    const result = {
      deno: Deno.version.deno,
      os: Deno.build.os,
      arch: Deno.build.arch,
      sizes,
      encrypted,
      day,
    };
    printTable(sizes);
    printTable(encrypted);
    printTable([day]);
    printLine(JSON.stringify(result));
    const file = await readBudgetsFile();
    reportMisses([
      ...checkBudgets(file, sizes),
      ...checkBudgets(file, encrypted).map((miss) => `encrypted vault, ${miss}`),
    ]);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}
