/**
 * @module
 * The held-chunk rule's cost (#2278, ADR-0487, `vault.held.classify.200-chunks`): a 10,000-block
 * board with 200 pending chunks of its own, none touching an outdated plugin (the worst case, since
 * the rule reads every one), is classified as the vault worker does for a sync pass. The reading
 * is the whole classification: opening the document, listing its blocks' kinds, and reading each
 * chunk's touched blocks. Run with `deno task benchmark:held`; results go to stdout as a table and
 * as JSON.
 */
import "../apps/desktop/plugins/modelJoin.ts";
import { join } from "@std/path";
import { generateBoard } from "@notorious/model";
import { createBoard, createVault, DocumentStore, firstTouching } from "@notorious/vault";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { roundToTenth } from "./sampling.ts";

const BUDGET_ID = "vault.held.classify.200-chunks";

/**
 * The replica every chunk is written as.
 */
const REPLICA = "01JB8Q00000000000000000AAA";

/**
 * How many blocks the board holds.
 */
export const BLOCKS = 10_000;

/**
 * How many chunks wait.
 */
export const CHUNKS = 200;

/**
 * What one run measured.
 */
export interface HeldReadings {
  readonly classifyMs: number;
  readonly chunks: number;
  readonly held: number | null;
}

/**
 * Builds the board and its pending chunks, and times the classification.
 */
export async function measureHeld(
  blocks: number = BLOCKS,
  chunks: number = CHUNKS,
): Promise<HeldReadings> {
  const root = await Deno.makeTempDir({ prefix: "notorious-held-" });
  try {
    const { storage } = await createVault(join(root, "Vault"));
    const { id, store, board } = await createBoard(storage, REPLICA);
    const generated = generateBoard({ blocks, seed: 7 });
    board.document.import(generated.document.exportSince(null));
    generated.free();
    board.commit("blocks");
    await store.save();
    const folder = `docs/${id}`;
    // Each pending chunk moves one block, the way a person's edits arrive, one chunk apart.
    const ids = [...board.blocks().keys()].slice(0, chunks);
    for (const [index, block] of ids.entries()) {
      board.moveBlock(block, index, index);
      board.commit("move");
      await store.save();
    }
    // The last `chunks` chunk files are the pending ones.
    const names = (await storage.list(`${folder}/changes/${REPLICA}`)).map((entry) => entry.name)
      .sort();
    const pending = names.slice(-chunks).map((name) => ({
      path: `${folder}/changes/${REPLICA}/${name}`,
      number: Number(name.slice(0, -4)),
    }));
    const opened = await DocumentStore.open(storage, folder, REPLICA);
    opened.document.free();
    const started = performance.now();
    const held = await firstTouching(storage, folder, REPLICA, new Set(["tables"]), pending);
    return {
      classifyMs: roundToTenth(performance.now() - started),
      chunks: pending.length,
      held,
    } satisfies HeldReadings;
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

if (import.meta.main) {
  const readings = await measureHeld();
  printTable([
    {
      measurement: `classifying ${readings.chunks} pending chunks (ms)`,
      value: readings.classifyMs,
    },
    { measurement: "first held chunk", value: readings.held ?? "none" },
  ]);
  printLine(JSON.stringify(readings));
  const misses = missedBudgets(await readBudgetsFile(), [
    { id: BUDGET_ID, value: readings.classifyMs },
  ]);
  reportMisses(misses);
}
