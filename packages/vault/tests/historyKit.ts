/**
 * Shared helpers for the history tests (thinning and folding, ADR-0064): boards whose changes
 * are made at chosen times, vaults in a temporary folder, and a sync between two of them.
 */
import { join } from "@std/path";
import type { Board } from "@notorious/model";
import {
  CHECKPOINT_MS,
  createBoard,
  createVault,
  type DocumentStore,
  type VaultStorage,
} from "../module.ts";
import { removeWithRetry } from "#test-kit";

/**
 * The first device's replica id, which the test boards are made on.
 */
export const REPLICA_A = "01JB8Q00000000000000000AAA";

/**
 * A second device's replica id.
 */
export const REPLICA_B = "01JB8Q00000000000000000BBB";

/**
 * A third device's replica id.
 */
export const REPLICA_C = "01JB8Q00000000000000000CCC";

/**
 * An hour, in milliseconds.
 */
export const HOUR = CHECKPOINT_MS;

/**
 * A day, in milliseconds.
 */
export const DAY = 24 * HOUR;

/**
 * The time the test boards are made at.
 */
export const START = Date.UTC(2026, 0, 1);

/**
 * Runs `run` with the clock at `time`, which a document stamps each change with.
 */
export async function at<Result>(
  time: number,
  run: () => Result | Promise<Result>,
): Promise<Result> {
  const now = Date.now;
  Date.now = () => time;
  try {
    return await run();
  } finally {
    Date.now = now;
  }
}

/**
 * Adds a note to a board at `time` and saves it as a chunk of its own.
 */
export async function noteAt(
  store: DocumentStore,
  board: Board,
  id: string,
  time: number,
): Promise<void> {
  await at(time, () => {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit(`add ${id}`);
  });
  await store.save();
}

/**
 * A board made at `START` with a note an hour for `hours` hours, then, unless `recent` is
 * false, one more note forty days after `START`, each saved as a chunk of its own.
 */
export async function oldBoard(
  storage: VaultStorage,
  hours: number,
  recent = true,
): Promise<{ id: string; store: DocumentStore; board: Board }> {
  const made = await at(START, () => createBoard(storage, REPLICA_A));
  for (let hour = 1; hour <= hours; hour++) {
    await noteAt(made.store, made.board, `h${hour}`, START + hour * HOUR);
  }
  if (recent) await noteAt(made.store, made.board, "recent", START + 40 * DAY);
  return made;
}

/**
 * Fresh vaults in a temporary folder, removed after `run`.
 */
export async function withVaults(
  count: number,
  run: (vaults: VaultStorage[], roots: string[]) => Promise<void>,
): Promise<void> {
  const base = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-thin-" }));
  try {
    const roots = Array.from({ length: count }, (_, index) => join(base, `v${index}`));
    const vaults: VaultStorage[] = [];
    for (const root of roots) vaults.push((await createVault(root)).storage);
    await run(vaults, roots);
  } finally {
    await removeWithRetry(base);
  }
}

/**
 * Copies every file `from` has and `to` lacks under `folder`, as a sync provider would.
 */
export async function syncFolder(from: string, to: string, folder: string): Promise<void> {
  await Deno.mkdir(join(to, folder), { recursive: true });
  for await (const entry of Deno.readDir(join(from, folder))) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory) {
      await syncFolder(from, to, path);
      continue;
    }
    try {
      await Deno.lstat(join(to, path));
    } catch {
      await Deno.copyFile(join(from, path), join(to, path));
    }
  }
}

/**
 * The files in one folder of a vault, sorted, or none when it is missing.
 */
export function filesIn(root: string, folder: string): string[] {
  try {
    return [...Deno.readDirSync(join(root, folder))].map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}
