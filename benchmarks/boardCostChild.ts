/**
 * @module
 * The child process of the board cost measurement (#1667, `boardCost.ts`). Loro's memory never
 * shrinks once grown, so what a board holds is read in a process of its own: it opens the saved
 * state it is handed as a board worker does (one replica, migrated, its blocks read out) and as
 * the vault worker does (a second replica, imported only), once to warm up and then `copies`
 * times, each copy kept. It prints one line of JSON: the memory each copy held, measured by the
 * process's memory, and what the core would count each as taking, from the growth of the
 * WebAssembly memory as that copy's board replica opened.
 */
// First, so the hook sees every Loro memory made: the growth the board worker reports.
import { wasmGrowthSince, wasmHighWater } from "@notorious/model/wasmHighWater";
import { Board, CrdtDocument, migrateBoard } from "@notorious/model";
import { ArgumentError } from "@notorious/validation/errors";
import { boardCost } from "../packages/core/src/boardResidency.ts";
import { printLine } from "../tools/terminal.ts";

/**
 * What the child printed: the saved state's size, and per copy the memory the process grew by
 * and the memory the core would count.
 */
export interface BoardCostReport {
  readonly stateBytes: number;
  readonly measuredBytes: number;
  readonly countedBytes: number;
}

/**
 * Collects garbage when the child was started with `--expose-gc`, so a reading holds only what
 * is still alive.
 */
function collect(): void {
  const collector = Reflect.get(globalThis, "gc");
  if (typeof collector === "function") collector();
}

/**
 * Opens `state` as the board worker and the vault worker do, keeping both replicas in `kept`;
 * answers the growth the board replica's opening was reported as.
 */
function openBoth(state: Uint8Array, kept: unknown[]): number | null {
  const before = wasmHighWater();
  const document = CrdtDocument.create();
  document.import(state);
  migrateBoard(document);
  const board = Board.open(document);
  for (const _block of board.blocks().values()) continue;
  const grown = wasmGrowthSince(before);
  const vault = CrdtDocument.create();
  vault.import(state);
  kept.push(document, board, vault);
  return grown;
}

/**
 * Measures `copies` boards opened from `state` after one that warms the process up.
 */
function measure(state: Uint8Array, copies: number): BoardCostReport {
  const kept: unknown[] = [];
  openBoth(state, kept);
  collect();
  const rssBefore = Deno.memoryUsage().rss;
  let counted = 0;
  for (let copy = 0; copy < copies; copy++) {
    counted += boardCost(state.byteLength, openBoth(state, kept));
  }
  collect();
  const measured = Deno.memoryUsage().rss - rssBefore;
  return {
    stateBytes: state.byteLength,
    measuredBytes: Math.round(measured / copies),
    countedBytes: Math.round(counted / copies),
  };
}

if (import.meta.main) {
  const [path, copiesText] = Deno.args;
  const copies = Number(copiesText);
  if (path === undefined || !Number.isInteger(copies) || copies < 1) {
    throw new ArgumentError({ message: "usage: boardCostChild.ts <state file> <copies>" });
  }
  printLine(JSON.stringify(measure(await Deno.readFile(path), copies)));
}
