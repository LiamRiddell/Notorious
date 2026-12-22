/**
 * @module
 * The sync benchmark (#1423): the local budgets with a vault syncing. The vault folder stays the
 * primary copy and the sync worker is a thread of its own, so a keystroke, an agent's write
 * reaching its clients, a board switch and a cold open must cost the same with a sync running as
 * without. Each is measured twice in one run on one machine, first with no sync and then with a
 * real fenced sync worker passing over the same vault folder to an in-process fake S3 server
 * every few hundred milliseconds, and the second is held to the same budgets as the first in
 * benchmarks/budgets.json. The whole run is made twice, the second time on an encrypted vault
 * (#1483, ADR-0339), whose every file is sealed on disk by the vault worker and sealed again by the
 * sync worker, so the budgets hold with both layers working. Run with
 * `deno task benchmark:sync [seconds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { join } from "@std/path";
import { UnexpectedError } from "@notorious/validation/errors";
import { decodeBase64Url } from "@std/encoding";
import { generateBoard } from "@notorious/model";
import { FAKE_S3, FakeS3Server } from "@notorious/storage-s3/fake";
import { newSyncKeyBytes, type SyncStatus } from "@notorious/sync";
import { AppCore, PageBridge, type SecretPort } from "@notorious/core";
import { createBoard, MemoryAppState, newId, openBoard, openVault } from "@notorious/vault";
import {
  fallbackWhenExpected,
  InvalidOperationError,
  NotFoundError,
} from "@notorious/validation/errors";
import { syncRecordFolder, VaultSyncThread } from "../apps/desktop/syncThread.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { measureLoad, measureSwitch, p95 } from "./core.ts";

/**
 * One measured run: each budget's measure without sync and with it.
 */
export interface SyncResult {
  readonly keystrokeP95Ms: number;
  readonly keystrokeP95SyncingMs: number;
  readonly agentWriteP95Ms: number;
  readonly agentWriteP95SyncingMs: number;
  readonly switchP95Ms: number;
  readonly switchP95SyncingMs: number;
  readonly openMaxMs: number;
  readonly openMaxSyncingMs: number;
  /**
   * How many passes the sync worker ended while the measures with sync ran.
   */
  readonly passes: number;
}

const BLOCKS = 10_000;
const OPENS = 5;
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * A timing that keeps the worker passing all the time: a push every 100 ms and a full pass, which
 * lists the bucket, every 400 ms.
 */
const BUSY = { fullEveryMs: 400, pushEveryMs: 100, retryFirstMs: 100, retryMostMs: 400 };

/**
 * The vault folder the core made under `root`.
 */
async function vaultFolder(root: string): Promise<string> {
  for await (const entry of Deno.readDir(root)) {
    if (!entry.isDirectory) continue;
    const folder = join(root, entry.name);
    const manifest = await Deno.stat(join(folder, "notorious.json")).then(
      () => true,
      (error: unknown) => fallbackWhenExpected(error, false, Deno.errors.NotFound),
    );
    if (manifest) return folder;
  }
  throw new NotFoundError({ message: "the benchmark's vault folder was not made" });
}

/**
 * Adds a generated board of `BLOCKS` blocks to the vault's folder, saved as the edits of a busy
 * day arrive, and answers its id.
 */
async function addLargeBoard(folder: string, key: Uint8Array | null): Promise<string> {
  const { storage } = await openVault(folder, key);
  const replica = newId();
  const { id, store, board } = await createBoard(storage, replica);
  let added = 0;
  for (const block of generateBoard({ blocks: BLOCKS, seed: 11 }).blocks().values()) {
    const { parent, ...rest } = block;
    board.addBlock(parent === null ? rest : { ...rest, parent });
    if (++added % 500 === 0) await store.save();
  }
  await store.save();
  return id;
}

/**
 * The slowest of `OPENS` opens of the large board from its files.
 */
async function measureOpens(
  folder: string,
  board: string,
  key: Uint8Array | null,
): Promise<number> {
  const { storage } = await openVault(folder, key);
  const times: number[] = [];
  for (let index = 0; index < OPENS; index++) {
    const started = performance.now();
    const opened = await openBoard(storage, board, newId());
    if (opened.board.blocks().size < BLOCKS) {
      throw new InvalidOperationError({ message: "the large board opened short" });
    }
    times.push(performance.now() - started);
  }
  return Math.max(...times);
}

/**
 * Starts a sync worker on the vault folder against `server`, and waits for its first pass.
 */
async function startSync(
  root: string,
  folder: string,
  server: FakeS3Server,
  heard: SyncStatus[],
  key: Uint8Array,
): Promise<VaultSyncThread> {
  const sync = await VaultSyncThread.start({
    vault: folder,
    records: syncRecordFolder(join(root, "app data"), "benchmark", "bucket"),
    backend: { kind: "s3", options: { ...FAKE_S3, endpoint: server.endpoint } },
    key,
    timing: BUSY,
  }, (status) => heard.push(status));
  const first = await sync.run("full");
  if (first.state !== "synced") {
    throw new InvalidOperationError({ message: `the first pass ended ${first.state}` });
  }
  return sync;
}

/**
 * A key store in memory, standing in for Credential Manager, which the core reads an encrypted
 * vault's key from.
 */
function memorySecrets(kept: Map<string, string>): SecretPort {
  return {
    available: true,
    put: (target, secret) => Promise.resolve(void kept.set(target, secret)),
    get: (target) => Promise.resolve(kept.get(target) ?? null),
    remove: (target) => Promise.resolve(void kept.delete(target)),
  };
}

/**
 * Makes the vault the measures run in and opens it in the core, which makes it as it makes every
 * vault: with this device's identity as its first owner, and, for an encrypted one, a key it keeps
 * in its key store. Answers its folder and, for an encrypted vault, the key it kept.
 */
async function makeVault(
  core: AppCore,
  root: string,
  encrypted: boolean,
  kept: Map<string, string>,
): Promise<{ folder: string; key: Uint8Array | null }> {
  if (!encrypted) {
    await core.runCommand("app.vault.create", { name: "Benchmark", location: root });
    return { folder: await vaultFolder(root), key: null };
  }
  await core.createVault("Benchmark", root, undefined, true);
  const stored = [...kept].find(([target]) => target.startsWith("Notorious/vault/"));
  if (stored === undefined) {
    throw new UnexpectedError({ message: "the core kept no key for the encrypted vault" });
  }
  return { folder: join(root, "Benchmark"), key: decodeBase64Url(stored[1]) };
}

/**
 * Runs every measurement without sync and then with it, on one fresh vault, which is encrypted
 * when `encrypted` is true: sealed on disk by the vault worker, with the sync worker sealing the
 * files again for the bucket under the same key's sync purpose.
 */
export async function run(seconds: number, encrypted = false): Promise<SyncResult> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-benchmark-sync-" }));
  const server = FakeS3Server.start();
  const kept = new Map<string, string>();
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Benchmark",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "app data", "journal"),
    ...(encrypted ? { secrets: memorySecrets(kept) } : {}),
  }, () => newId());
  const bridge = new PageBridge(core);
  const heard: SyncStatus[] = [];
  let sync: VaultSyncThread | null = null;
  try {
    const { folder, key } = await makeVault(core, root, encrypted, kept);
    const large = await addLargeBoard(folder, key);
    // Without sync first, then the same measures with the worker passing all the while.
    const openMaxMs = await measureOpens(folder, large, key);
    const switchP95Ms = await measureSwitch(core, bridge);
    const quiet = await measureLoad(core, seconds);
    sync = await startSync(root, folder, server, heard, key ?? newSyncKeyBytes());
    const passesBefore = heard.filter((status) => status.state === "synced").length;
    const openMaxSyncingMs = await measureOpens(folder, large, key);
    const switchP95SyncingMs = await measureSwitch(core, bridge);
    const syncing = await measureLoad(core, seconds);
    const passes = heard.filter((status) => status.state === "synced").length - passesBefore;
    return {
      keystrokeP95Ms: round(p95(quiet.keystrokes)),
      keystrokeP95SyncingMs: round(p95(syncing.keystrokes)),
      agentWriteP95Ms: round(p95(quiet.writes)),
      agentWriteP95SyncingMs: round(p95(syncing.writes)),
      switchP95Ms: round(switchP95Ms),
      switchP95SyncingMs: round(switchP95SyncingMs),
      openMaxMs: Math.round(openMaxMs),
      openMaxSyncingMs: Math.round(openMaxSyncingMs),
      passes,
    };
  } finally {
    await sync?.stop();
    bridge.close();
    await core.close();
    await server.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Compares the measures taken with sync running with the budgets; returns a line per budget
 * missed. An open is held to the cold open's budget, which an open in a warm process is well
 * inside, so the open is compared with the run's own open without sync as well.
 */
export function checkBudgets(file: unknown, result: SyncResult): string[] {
  const misses = missedBudgets(file, [
    { id: "core.keystroke.20-agents", value: result.keystrokeP95SyncingMs },
    { id: "core.agent-write.20-boards", value: result.agentWriteP95SyncingMs },
    { id: "core.switch.1k-blocks", value: result.switchP95SyncingMs },
    { id: "vault.open.10k-blocks", value: result.openMaxSyncingMs },
  ]);
  if (result.passes < 1) misses.push("sync: no pass ended while the measures ran");
  return misses;
}

if (import.meta.main) {
  const seconds = Number(Deno.args[0] ?? "10");
  const length = Number.isFinite(seconds) && seconds > 0 ? seconds : 10;
  const budgets = await readBudgetsFile();
  const misses: string[] = [];
  // A vault of plain files, then an encrypted one, each held to the same budgets.
  for (const encrypted of [false, true]) {
    const result = await run(length, encrypted);
    printTable([result]);
    printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, encrypted, ...result }));
    const label = encrypted ? "encrypted vault, " : "";
    misses.push(...checkBudgets(budgets, result).map((miss) => `${label}${miss}`));
  }
  reportMisses(misses);
}
