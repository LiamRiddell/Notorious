/**
 * @module
 * The save stall benchmark (#2058, ADR-0414 section 6, `vault.save-stall.compaction`): a board's
 * saves keep being acknowledged while the compaction worker compacts a 1,000,000-cell content
 * document and the 50,000-entry asset registry, both from their files (compactionFiles.ts). The
 * vault worker reads and writes the files and hashes the snapshot; the CRDT work, and the memory it
 * takes, is the compaction worker's, so no save waits for it. The slowest save acknowledgment
 * while both compact is held to 50 ms.
 * Run with `deno task benchmark:save-stall`; results go to stdout as a table and as JSON.
 */
import "../apps/desktop/plugins/modelJoin.ts";
import { join } from "@std/path";
import { AssetRegistry, CrdtDocument, seededRandom } from "@notorious/model";
import {
  ASSETS_FOLDER,
  boardFolder,
  chunkName,
  createBoard,
  createVault,
  DocumentStore,
  encodeChunk,
  newId,
} from "@notorious/vault";
import { CompactionQueue } from "../packages/vault/src/compaction.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { enforcedFailure, missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import { buildDataset, type DatasetShape } from "./contentDataset.ts";

/**
 * The id of the budget this benchmark holds the slowest save to.
 */
export const BUDGET_ID = "vault.save-stall.compaction";

/**
 * The content document: 10,000 rows of 100 fields, the 1,000,000 cells the cap allows.
 */
const DATASET: DatasetShape = { rows: 10_000, columns: 100, writers: 15, edits: 3000 };

/**
 * The registry's entries.
 */
const ASSETS = 50_000;

/**
 * The size of one chunk written for each document, so more than 32 lie past no snapshot and the
 * documents are due.
 */
const CONTENT_CHUNK_BYTES = 1_000_000;
const REGISTRY_CHUNK_BYTES = 150_000;

/**
 * The replica every file is written as.
 */
const REPLICA = "01JB8Q00000000000000000AAA";

/**
 * How often the board is saved while the documents compact.
 */
const SAVE_EVERY_MS = 10;

/**
 * What one run measured.
 */
export interface StallReadings {
  readonly saves: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly compactedMs: number;
  readonly contentChunks: number;
  readonly registryChunks: number;
}

/**
 * Writes `document`'s whole history as chunks of about `bytes` each, as `replica`'s, in `folder`.
 */
async function writeChunks(
  storage: Awaited<ReturnType<typeof createVault>>["storage"],
  folder: string,
  document: CrdtDocument,
  bytes: number,
): Promise<number> {
  const slices = document.exportSlices(null, bytes);
  for (const [index, slice] of slices.entries()) {
    const number = index + 1;
    await storage.create(
      `${folder}/changes/${REPLICA}/${chunkName(number)}`,
      await encodeChunk(REPLICA, number, slice.update),
    );
  }
  return slices.length;
}

/**
 * Builds the two documents' files in a vault, saves a board while both compact, and answers how
 * long each save took to be acknowledged.
 */
export async function measureSaveStall(
  shape: DatasetShape = DATASET,
  assetCount: number = ASSETS,
  chunkBytes: { content: number; registry: number } = {
    content: CONTENT_CHUNK_BYTES,
    registry: REGISTRY_CHUNK_BYTES,
  },
): Promise<StallReadings> {
  const root = await Deno.makeTempDir({ prefix: "notorious-save-stall-" });
  try {
    const { storage } = await createVault(join(root, "Vault"));
    const random = seededRandom(2058);
    // The content document, as a dataset a content actor would have saved in 1 MB chunks.
    const content = newId();
    await DocumentStore.create(storage, boardFolder(content), "content", "tables");
    const dataset = CrdtDocument.create(REPLICA);
    dataset.import(buildDataset(shape, random).export({ mode: "update" }));
    const contentChunks = await writeChunks(
      storage,
      boardFolder(content),
      dataset,
      chunkBytes.content,
    );
    dataset.free();
    // The registry, 50,000 entries saved in 150 KB chunks.
    await DocumentStore.create(storage, ASSETS_FOLDER, "assets");
    const registry = CrdtDocument.create(REPLICA);
    const assets = AssetRegistry.open(registry);
    for (let index = 0; index < assetCount; index++) {
      assets.add({
        id: newId(index),
        kind: "file",
        type: "image/png",
        blob: index.toString(16).padStart(64, "0"),
        bytes: 1_000 + index,
        label: null,
        addedBy: "person:Ada on Laptop",
        added: 1_700_000_000_000 + index,
        project: null,
      });
    }
    const registryChunks = await writeChunks(
      storage,
      ASSETS_FOLDER,
      registry,
      chunkBytes.registry,
    );
    registry.free();
    return await saveWhileCompacting(storage, REPLICA, contentChunks, registryChunks, content);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Saves a board every few milliseconds while the queue compacts both documents in compaction
 * workers, and answers the time each save took.
 */
async function saveWhileCompacting(
  storage: Awaited<ReturnType<typeof createVault>>["storage"],
  replica: string,
  contentChunks: number,
  registryChunks: number,
  content: string,
): Promise<StallReadings> {
  // The board is saved as often as a person types, from the moment the compactions are queued.
  const { store, board } = await createBoard(storage, replica);
  const queue = new CompactionQueue();
  // One save first, so the first the benchmark times is not the process warming up.
  board.addBlock({ id: "warm", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  await store.save();
  const started = performance.now();
  queue.queueFiles(storage, boardFolder(content), replica);
  queue.queueFiles(storage, ASSETS_FOLDER, replica);
  let done = false;
  const compaction = queue.settled().then(() => {
    done = true;
  });
  const waits: number[] = [];
  for (let index = 0; !done; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 10, h: 10 });
    const before = performance.now();
    await store.save();
    waits.push(performance.now() - before);
    await new Promise((resolve) => setTimeout(resolve, SAVE_EVERY_MS));
  }
  // Every compaction has finished and every save has been timed.
  await compaction;
  return {
    saves: waits.length,
    p95Ms: roundToTenth(percentile(waits, 95)),
    maxMs: roundToTenth(Math.max(...waits)),
    compactedMs: Math.round(performance.now() - started),
    contentChunks,
    registryChunks,
  };
}

if (import.meta.main) {
  // --small is a smoke run of the scenario's steps on a document and a registry a fiftieth the size.
  const small = Deno.args.includes("--small");
  const readings = small
    ? await measureSaveStall({ ...DATASET, rows: 200, edits: 100 }, 1_000, {
      content: 4_000,
      registry: 2_000,
    })
    : await measureSaveStall();
  printTable([
    { measurement: "content document chunks compacted", value: readings.contentChunks },
    { measurement: "registry chunks compacted", value: readings.registryChunks },
    { measurement: "both compacted in (ms)", value: readings.compactedMs },
    { measurement: "saves made meanwhile", value: readings.saves },
    { measurement: "save acknowledgment p95 (ms)", value: readings.p95Ms },
    { measurement: "save acknowledgment slowest (ms)", value: readings.maxMs },
  ]);
  printLine(JSON.stringify(readings));
  const budgets = await readBudgetsFile();
  const misses = missedBudgets(budgets, [{ id: BUDGET_ID, value: readings.maxMs }]);
  reportMisses(misses);
  if (enforcedFailure(misses, Deno.args)) Deno.exit(1);
}
