/**
 * @module
 * The picture-store benchmark (#1985, ADR-0486, 0.19.0): a person types into a note while a 30 MB
 * picture is stored through the core and read back, and the typing is held to `canvas.keystroke`
 * (16 ms) at the 95th percentile. A picture is turned into text on the page, sent, turned back
 * into bytes on the core's thread, checked, written once as an asset under its keyed name and
 * answered, each of them in slices that give the thread back, so a key pressed in the middle is
 * drawn on the next frame.
 *
 * Two shares are measured, as the dataset benchmark measures the core's share beside the page's:
 *
 * - **The core.** A keystroke is a `board.text.insert` run through the page bridge into a note on
 *   a board, timed from the call to its answer, typed every 25 ms: first on its own, then while
 *   three different 30 MB pictures are stored (each over the bridge as base64, as the page sends
 *   it) and the last read back with `image.read`. The 95th percentile of the second is held to
 *   `canvas.keystroke`.
 * - **The page.** The page turns the file into base64 and back in slices of 96 KiB
 *   (`bytesToBase64Sliced`, `base64ToBytesSliced`). The longest slice is what a key pressed meanwhile
 *   waits behind, and is held to `canvas.keystroke` as well.
 *
 * It must run on a quiet machine, with `deno task benchmark:picture-store`.
 */
import "../apps/desktop/plugins/modelJoin.ts";
import { BOARD_WORKER_URL } from "../apps/desktop/plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../apps/desktop/plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../apps/desktop/workers/workerUrls.ts";
import { join } from "@std/path";
import { allowSlowThreadStart } from "@notorious/core/testing";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { MAX_IMAGE_FILE } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { base64ToBytesSliced, bytesToBase64Sliced } from "../packages/app/src/base64.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { type Measurement, missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * How far apart the keystrokes are: fast typing.
 */
const KEYSTROKE_GAP_MS = 25;

/**
 * How many keystrokes the idle run types before the pictures.
 */
const IDLE_KEYSTROKES = 60;

/**
 * How many different 30 MB pictures are stored while typing.
 */
const PICTURES = 3;

/**
 * One run's figures.
 */
export interface PictureStoreResult {
  readonly pictureBytes: number;
  readonly cores: number;
  /**
   * A keystroke through the core with nothing else going on, p95.
   */
  readonly idleKeystrokeP95Ms: number;
  /**
   * A keystroke through the core while the pictures are stored and one is read back: how many were
   * typed, p95 and the slowest.
   */
  readonly storingKeystrokes: number;
  readonly storingKeystrokeP95Ms: number;
  readonly storingKeystrokeMaxMs: number;
  /**
   * How long storing one picture took, from the call to its answer, the slowest of the run, and
   * how long reading one back took.
   */
  readonly storeMs: number;
  readonly readMs: number;
  /**
   * The longest uninterrupted slice of the page's work on a picture: turning it into base64 and
   * back.
   */
  readonly pageSliceMaxMs: number;
}

/**
 * A picture of 30 MB: a valid PNG header for a 4000 by 3000 picture and bytes after it that differ
 * by `seed`, so no two share a hash and every store writes its own blob.
 */
function picture(seed: number): Uint8Array {
  const bytes = new Uint8Array(MAX_IMAGE_FILE);
  const side = (
    value: number,
  ) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
  bytes.set([...header, 0x49, 0x48, 0x44, 0x52, ...side(4000), ...side(3000), 8, 6, 0, 0, 0], 0);
  for (let at = 64; at < bytes.length; at++) bytes[at] = (at * 131 + seed * 17 + (at >> 9)) & 255;
  return bytes;
}

/**
 * Waits `ms` milliseconds.
 */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A core as the app starts it, with a vault holding one board with one note, and the note's id.
 */
async function startCore(root: string) {
  // The workers start from the app's entries, as in the app.
  composeWorkerEntries(APP_WORKER_ENTRIES);
  allowSlowThreadStart();
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Benchmark",
    defaultLocation: join(root, "vaults"),
    journalFolder: join(root, "app data", "journal"),
    searchFolder: join(root, "search"),
    pluginCommands: CORE_PLUGIN_PACKAGES,
    boardWorker: BOARD_WORKER_URL,
  }, () => newId());
  // A vault, a project and a board with one note, as a person makes them.
  await core.createVault("Picture benchmark vault", join(root, "vaults"));
  const project = ownField(
    await core.runCommand("vault.project.create", { name: "Pictures" }),
    "created",
  );
  const board = ownField(
    await core.runCommand("vault.board.create", { name: "Board", parent: project }),
    "board",
  );
  if (typeof board !== "string") {
    throw new InvalidOperationError({ message: "vault.board.create answered no board" });
  }
  const add = { command: "board.block.add", input: { block: noteBlock() } };
  const added = await core.run(board, [add], null);
  if (!added.ok) throw new InvalidOperationError({ message: "the note was refused" });
  return { core, bridge: new PageBridge(core), board };
}

/**
 * The note typed into.
 */
function noteBlock() {
  return { id: "note-1", kind: "note", x: 0, y: 0, w: 320, h: 180, text: "" };
}

/**
 * Types one letter into the note and answers how long the core took to answer it.
 */
async function keystroke(core: AppCore, board: string, at: number): Promise<number> {
  const started = performance.now();
  const insert = { id: "note-1", at: 0, text: String.fromCharCode(97 + (at % 26)) };
  const result = await core.run(board, [{ command: "board.text.insert", input: insert }], null);
  if (!result.ok) throw new InvalidOperationError({ message: "a keystroke was refused" });
  return performance.now() - started;
}

/**
 * The share of the page: the longest slice of turning `bytes` into base64 and back.
 */
async function pageShare(bytes: Uint8Array): Promise<{ text: string; longest: number }> {
  let longest = 0;
  let last = performance.now();
  const between = () => {
    longest = Math.max(longest, performance.now() - last);
    return pause(0).then(() => void (last = performance.now()));
  };
  const text = await bytesToBase64Sliced(bytes, between);
  longest = Math.max(longest, performance.now() - last);
  last = performance.now();
  const back = await base64ToBytesSliced(text, between);
  longest = Math.max(longest, performance.now() - last);
  if (back === null || back.length !== bytes.length) {
    throw new InvalidOperationError({ message: "the page's base64 did not round trip" });
  }
  return { text, longest };
}

/**
 * Sorts numbers from least to most.
 */
function ascending(first: number, second: number): number {
  return first - second;
}

/**
 * Types letters into the note every `KEYSTROKE_GAP_MS` until `over.done`, answering how long each
 * took.
 */
async function typeUntil(core: AppCore, board: string, over: { done: boolean }): Promise<number[]> {
  const times: number[] = [];
  for (let at = 0; !over.done; at++) {
    times.push(await keystroke(core, board, at));
    await pause(KEYSTROKE_GAP_MS);
  }
  return times;
}

/**
 * What storing the pictures and reading the last back took, with the typing beside them.
 */
interface Storing {
  readonly keystrokes: number[];
  readonly storeMs: number;
  readonly readMs: number;
}

/**
 * Stores each of `texts` (a picture as base64, as the page sends it) through the bridge, then reads
 * the last back, while a person types into the note.
 */
async function storeWhileTyping(
  core: AppCore,
  bridge: PageBridge,
  board: string,
  texts: readonly string[],
): Promise<Storing> {
  const over = { done: false };
  const typing = typeUntil(core, board, over);
  let storeMs = 0;
  let last = "";
  for (const text of texts) {
    const started = performance.now();
    const stored = await bridge.call("image.store", { data: text });
    if (!stored.ok) throw new InvalidOperationError({ message: stored.error.message });
    storeMs = Math.max(storeMs, performance.now() - started);
    const asset = ownField(stored.value, "asset");
    if (typeof asset !== "string") {
      throw new InvalidOperationError({ message: "image.store answered no asset" });
    }
    last = asset;
  }
  const reading = performance.now();
  const read = await bridge.call("image.read", { asset: last });
  const readMs = performance.now() - reading;
  over.done = true;
  const keystrokes = await typing;
  if (!read.ok) throw new InvalidOperationError({ message: read.error.message });
  return { keystrokes, storeMs, readMs };
}

/**
 * Runs the benchmark once.
 */
export async function run(): Promise<PictureStoreResult> {
  const root = await Deno.makeTempDir({ prefix: "notorious-picture-store-" });
  const { core, bridge, board } = await startCore(root);
  try {
    // Warm the board worker, then type with nothing else going on.
    for (let at = 0; at < 10; at++) await keystroke(core, board, at);
    const idle: number[] = [];
    for (let at = 0; at < IDLE_KEYSTROKES; at++) {
      idle.push(await keystroke(core, board, at));
      await pause(KEYSTROKE_GAP_MS);
    }
    // The pictures are turned into text before the typing starts, as the page does it in slices
    // beside typing: its longest slice is the page's share.
    let pageSliceMaxMs = 0;
    const texts: string[] = [];
    for (let seed = 0; seed < PICTURES; seed++) {
      const shared = await pageShare(picture(seed));
      pageSliceMaxMs = Math.max(pageSliceMaxMs, shared.longest);
      texts.push(shared.text);
    }
    const storing = await storeWhileTyping(core, bridge, board, texts);
    const typed = [...storing.keystrokes].sort(ascending);
    return {
      pictureBytes: MAX_IMAGE_FILE,
      cores: navigator.hardwareConcurrency,
      idleKeystrokeP95Ms: roundToTenth(percentile([...idle].sort(ascending), 95)),
      storingKeystrokes: typed.length,
      storingKeystrokeP95Ms: roundToTenth(percentile(typed, 95)),
      storingKeystrokeMaxMs: roundToTenth(typed.at(-1) ?? Number.NaN),
      storeMs: Math.round(storing.storeMs),
      readMs: Math.round(storing.readMs),
      pageSliceMaxMs: roundToTenth(pageSliceMaxMs),
    };
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A line per budget `result` misses.
 */
export function checkBudgets(file: unknown, result: PictureStoreResult): string[] {
  const measurements: Measurement[] = [
    { id: "canvas.keystroke", value: result.storingKeystrokeP95Ms },
    { id: "canvas.keystroke", value: result.pageSliceMaxMs },
  ];
  return missedBudgets(file, measurements).map((line) =>
    `a 30 MB picture stored beside typing: ${line}`
  );
}

if (import.meta.main) {
  const result = await run();
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudgets(await readBudgetsFile(), result));
}
