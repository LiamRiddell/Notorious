/**
 * @module
 * The vault start benchmark (ADR-0434 §19), `deno task benchmark:vault-start`: the real core, with a
 * crash journal folder as the app has, makes a new vault and opens the one before it, `ROUNDS`
 * times, each in its own vault worker. It holds Create vault, from the command to the vault open
 * in its worker, to `core.vault.create.ready` at p95, and opening a vault the person knows to
 * `core.vault.open.ready`. It also reports how long a vault worker alone takes to load and answer,
 * the part of each start the core overlaps with the key store. `--enforce` stops with code 1 on
 * a miss.
 */
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../packages/core/src/appCore.ts";
import { VaultSpawn } from "../packages/core/src/vaultSpawn.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * How many vaults a run makes; the first is not counted, as the code warms.
 */
export const ROUNDS = 11;

/**
 * One round: how long a vault worker took to load, a new vault to be made and open, and the vault
 * before it to open again, in milliseconds.
 */
export interface VaultStartTiming {
  readonly spawnMs: number;
  readonly createMs: number;
  readonly openMs: number;
}

/**
 * Loads one vault worker fenced to `folder`, waits for its first answer and stops it.
 */
async function spawnOnce(folder: string): Promise<number> {
  const started = performance.now();
  const thread = await VaultSpawn.begin(folder, null).thread();
  const spawnMs = performance.now() - started;
  thread.channel.close();
  return spawnMs;
}

/**
 * Makes vault `at` in `root` through `core`, then opens the vault made before it.
 */
async function roundOf(core: AppCore, root: string, at: number): Promise<VaultStartTiming> {
  await Deno.mkdir(join(root, `Spawn ${at}`));
  const spawnMs = await spawnOnce(join(root, `Spawn ${at}`));
  const started = performance.now();
  await core.createVault(`Vault ${at}`, root);
  const createMs = performance.now() - started;
  const opened = performance.now();
  await core.openVault(join(root, `Vault ${at === 0 ? at : at - 1}`));
  return { spawnMs, createMs, openMs: performance.now() - opened };
}

/**
 * Makes `rounds` vaults in a fresh folder and answers their timings, the first left out.
 */
export async function run(rounds = ROUNDS): Promise<VaultStartTiming[]> {
  const root = await Deno.makeTempDir({ prefix: "notorious-vault-start-" });
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      journalFolder: join(root, "Journals"),
    },
    () => newId(),
  );
  try {
    const timings: VaultStartTiming[] = [];
    for (let at = 0; at < rounds; at++) timings.push(await roundOf(core, root, at));
    return timings.slice(1);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The p95 of `values`, to a tenth of a millisecond.
 */
function p95(values: readonly number[]): number {
  return roundToTenth(percentile([...values].sort((left, right) => left - right), 95));
}

if (import.meta.main) {
  const timings = await run();
  const summary = {
    spawnP95Ms: p95(timings.map((each) => each.spawnMs)),
    createP95Ms: p95(timings.map((each) => each.createMs)),
    openP95Ms: p95(timings.map((each) => each.openMs)),
  };
  printTable([summary]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...summary }));
  const misses = missedBudgets(await readBudgetsFile(), [
    { id: "core.vault.create.ready", value: summary.createP95Ms },
    { id: "core.vault.open.ready", value: summary.openP95Ms },
  ]);
  if (Deno.args.includes("--enforce")) reportMisses(misses);
  else for (const miss of misses) printLine(`over budget: ${miss}`);
}
