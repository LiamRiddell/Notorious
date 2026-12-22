/**
 * @module
 * What the board worker lets reach a block the page shows as a read-only placeholder (#1570,
 * ADR-0357): a block of a kind whose plugin is off, and a block of a kind this build does not
 * know (a later version's). Every edit from the person's page, a shortcut key or an agent comes
 * through here, so a key that restyles the selection or an agent's text edit is refused by name
 * however it was sent, as the core refuses making a block of a hidden kind.
 *
 * - A block of a kind whose plugin is off may be moved, locked, put in front or behind, put in a
 *   frame or deleted. Any other edit is refused with `not_allowed`, naming the plugin.
 * - A later version's block may be moved, locked, put in front or behind or put in a frame, which
 *   write only their own fields. Every other edit is refused with `not_allowed`, a deletion too:
 *   this build cannot read the block whole, so an undo could not bring it back.
 *
 * The plugins that are on are the core's to say: it tells the worker with every change
 * (`CollaborationServer.migratePlugins`), and until it does every kind is shown, as in a build
 * with every plugin on. One worker serves one core, so the worker keeps one answer for all its
 * boards. The vault's floors are each board's own (ADR-0408 §1): a worker may hold boards of
 * several vaults, so the core sends each board's vault floors with its open.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: the plugins on"] -->|"collaboration.plugins"| GATE["kindGate: hidden kinds"]
 *   EDIT["An edit from the page, a key or an agent"] --> CHECK["PendingBoard.check"]
 *   CHECK --> GATE
 *   GATE -->|"move, lock, key, frame, delete"| ON["Checked as any edit"]
 *   GATE -->|"anything else"| REFUSED["not_allowed, naming the plugin"]
 * ```
 */
import { hiddenKinds, kindsOfPlugins, pluginsBelowFloor } from "@notorious/commands";
import { type Board, isForeignKind } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";

/**
 * The edits a block of a kind whose plugin is off may take: a move, a lock, a stacking key, a
 * frame and a deletion, none of which reads or writes what the plugin draws.
 */
const HIDDEN_EDITS: ReadonlySet<string> = new Set(["move", "lock", "z", "parent", "remove"]);

/**
 * The edits a later version's block may take: those that write only their own fields.
 */
const FOREIGN_EDITS: ReadonlySet<string> = new Set(["move", "lock", "z", "parent"]);

/**
 * The kinds hidden now, each with its plugin's id; none until the core says which plugins are on.
 */
let hidden: ReadonlyMap<string, string> = new Map();

/**
 * Hides the kinds of every plugin that `enabled` leaves out, until the next call.
 */
export function useKindPlugins(enabled: ReadonlySet<string>): void {
  hidden = hiddenKinds(enabled);
}

/**
 * The kinds of the plugins whose data a board holds at a newer version than this build runs, each
 * with its plugin's id (ADR-0408 §2).
 */
let outdated: ReadonlyMap<string, string> = new Map();

/**
 * Each open board's kinds of the plugins this build runs below its vault's floor, with each
 * plugin's id (ADR-0408 §1). Kept by the board itself, so a board let go takes its floors with it.
 */
const floored = new WeakMap<Board, ReadonlyMap<string, string>>();

/**
 * The most plugins a vault's floors name, as its ledger bounds them.
 */
const MAX_FLOORS = 200;

/**
 * A plugin's id as a vault's ledger names it.
 */
const PLUGIN_NAME = /^[a-z][A-Za-z]{0,39}$/;

/**
 * Marks the kinds of every plugin whose installed data version is below its floor in `floors`
 * (the floor of each plugin in `board`'s vault, ADR-0408 §1) as needing an update on that board,
 * until the next call for it.
 */
export function useKindFloors(board: Board, floors: ReadonlyMap<string, number>): void {
  floored.set(board, kindsOfPlugins(pluginsBelowFloor(floors)));
}

/**
 * Gates `copy`, a working copy of `board`, by `board`'s vault floors.
 */
export function shareKindFloors(board: Board, copy: Board): void {
  const below = floored.get(board);
  if (below !== undefined) floored.set(copy, below);
}

/**
 * Reads the floors an open message carries, as the core sends them: a Map of at most 200 plugin
 * ids, each to a whole data version from 0 to a million; null for anything else.
 */
export function readKindFloors(value: unknown): ReadonlyMap<string, number> | null {
  if (!(value instanceof Map) || value.size > MAX_FLOORS) return null;
  const floors = new Map<string, number>();
  for (const [plugin, version] of value) {
    if (typeof plugin !== "string" || !PLUGIN_NAME.test(plugin)) return null;
    if (!Number.isSafeInteger(version) || version < 0 || version > 1_000_000) return null;
    floors.set(plugin, version);
  }
  return floors;
}

/**
 * Adds the kinds of `plugins`, whose data a board holds at a version newer than this build runs,
 * to those needing an update.
 */
export function markOutdated(plugins: Iterable<string>): void {
  outdated = new Map([...outdated, ...kindsOfPlugins(plugins)]);
}

/**
 * Why edit `operation` must not reach block `id` until this device updates (ADR-0408 §2), or
 * null: a block of a plugin below the floor takes only what a later version's block takes (a move,
 * a lock, a key, a frame), from a person, a key, a batch, an undo and an agent alike.
 */
export function kindUpdateRefusal(
  board: Board,
  operation: BoardOperation,
  id: string | undefined,
  at: number,
  kindOf: (id: string) => string | undefined,
): string | null {
  const below = floored.get(board);
  if (id === undefined || (outdated.size === 0 && below === undefined)) return null;
  const kind = kindOf(id);
  const plugin = kind === undefined ? undefined : outdated.get(kind) ?? below?.get(kind);
  if (plugin === undefined || FOREIGN_EDITS.has(operation.action)) return null;
  return `edit ${at + 1}: block ${id} was made with a newer version of the ${plugin} plugin; ` +
    `update Notorious to work with it. It is kept as it is`;
}

/**
 * Shows every kind again, as before the core said which plugins are on: what a test that set
 * the plugins puts back.
 */
export function showEveryKind(): void {
  hidden = new Map();
  outdated = new Map();
}

/**
 * Why edit `operation`, the `at`-th of its command counting from 0, must not reach block `id`,
 * the block it names (or undefined for an edit that names none), or null when it may. `kindOf`
 * answers the kind the block is stored as, counting the earlier edits of the command, or undefined
 * for no such block, which the edit's own check refuses.
 */
export function kindRefusal(
  operation: BoardOperation,
  id: string | undefined,
  at: number,
  kindOf: (id: string) => string | undefined,
): string | null {
  if (id === undefined) return null;
  const kind = kindOf(id);
  if (kind === undefined) return null;
  if (isForeignKind(kind)) {
    if (FOREIGN_EDITS.has(operation.action)) return null;
    return `edit ${at + 1}: block ${id} is of a kind this version of Notorious does not know; ` +
      "it can be moved, locked, put in front or behind or put in a frame, and is edited in the " +
      "version that made it";
  }
  const plugin = hidden.get(kind);
  if (plugin === undefined || HIDDEN_EDITS.has(operation.action)) return null;
  return `edit ${at + 1}: block ${id} needs the ${plugin} plugin, which is off; while it is off ` +
    "the block can only be moved, locked, put in front or behind, put in a frame or deleted";
}

/**
 * The gate's refusal of edit `operation` to `board` with its code: `update_required` for a plugin
 * this device must update first, `not_allowed` for a hidden or a later version's kind, or null
 * when it may go.
 */
export function kindGateRefusal(
  board: Board,
  operation: BoardOperation,
  id: string | undefined,
  at: number,
  kindOf: (id: string) => string | undefined,
): { readonly code: "update_required" | "not_allowed"; readonly message: string } | null {
  const outdated = kindUpdateRefusal(board, operation, id, at, kindOf);
  if (outdated !== null) return { code: "update_required", message: outdated };
  const kept = kindRefusal(operation, id, at, kindOf);
  return kept === null ? null : { code: "not_allowed", message: kept };
}
