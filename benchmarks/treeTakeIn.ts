/**
 * @module
 * The tree take in benchmark (#3168, ADR-0600), `deno task benchmark:tree-take-in`: a vault whose
 * tree holds 100,000 entries, and another device that writes one small change to it. It times
 * the vault worker's look at the other devices' files (`VaultService.check`) from the moment the
 * change is on disk to the change showing in the held tree, at p95 over `ROUNDS` changes.
 * `--enforce` stops with code 1 on a miss.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { VaultTree } from "@notorious/model";
import {
  DocumentStore,
  LocalFolderStorage,
  newId,
  TREE_FOLDER,
  VaultService,
} from "@notorious/vault";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * How many entries the tree holds.
 */
export const ENTRIES = 100_000;

/**
 * How many small changes another device writes, each taken in on its own.
 */
export const ROUNDS = 21;

/**
 * The timings of one run, in milliseconds.
 */
export interface TreeTakeInTimings {
  /**
   * Taking in the first 100,000 entry chunk from nothing, once.
   */
  readonly firstMs: number;
  /**
   * Taking in each small change, in order.
   */
  readonly smallMs: readonly number[];
}

/**
 * Makes the tree with `entries` entries as another device, takes it in, then times each of
 * `rounds` small changes that device writes.
 */
export async function run(entries = ENTRIES, rounds = ROUNDS): Promise<TreeTakeInTimings> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-tree-take-in-" }));
  const folder = join(root, "vault");
  const vault = await VaultService.start(folder, newId(), true, null);
  try {
    // Another device writes the whole tree as one chunk, and the vault takes it in once.
    const other = await DocumentStore.open(
      await LocalFolderStorage.open(folder),
      TREE_FOLDER,
      newId(),
    );
    const tree = new VaultTree(other.document);
    for (let at = 0; at < entries; at++) tree.createProject(`P${at}`);
    await other.save();
    const first = performance.now();
    await vault.check();
    const firstMs = performance.now() - first;
    const smallMs: number[] = [];
    // Then it writes one small change at a time, each timed from the file on disk to the held tree.
    for (let round = 0; round < rounds; round++) {
      tree.setRetention(round % 2 === 0 ? "7d" : "90d");
      await other.save();
      const started = performance.now();
      await vault.check();
      smallMs.push(performance.now() - started);
      assertEquals(vault.retention(), round % 2 === 0 ? "7d" : "90d");
    }
    return { firstMs, smallMs };
  } finally {
    await vault.close();
    await Deno.remove(root, { recursive: true });
  }
}

if (import.meta.main) {
  const { firstMs, smallMs } = await run();
  const sorted = [...smallMs].sort((left, right) => left - right);
  const summary = {
    entries: ENTRIES,
    firstMs: roundToTenth(firstMs),
    smallP50Ms: roundToTenth(percentile(sorted, 50)),
    smallP95Ms: roundToTenth(percentile(sorted, 95)),
  };
  printTable([summary]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...summary }));
  const misses = missedBudgets(await readBudgetsFile(), [
    { id: "vault.tree.take-in.small", value: summary.smallP95Ms },
  ]);
  if (Deno.args.includes("--enforce")) reportMisses(misses);
  else for (const miss of misses) printLine(`over budget: ${miss}`);
}
