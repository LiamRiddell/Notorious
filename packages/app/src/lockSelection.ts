/**
 * @module
 * Locking the selection in place, and what the selection's other actions do with its locked
 * blocks (#136, ADR-0078), shared by the board controller and the story harness so a story locks
 * exactly as the app does. Ctrl+Shift+L, the toolbar's Lock and the menu's Lock run
 * `app.selection.lock`: it unlocks the selection when every block of it is locked, and otherwise
 * locks the ones that are not, as one change. An action that changes blocks (a drag, the arrows, a
 * resize, Delete, Arrange) works on the unlocked ones and says "Locked items were skipped"; when
 * the whole selection is locked it does nothing and says how to unlock it.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+Shift+L, Lock, Unlock"] --> TOGGLE{"Every selected block locked?"}
 *   TOGGLE -->|"yes"| UNLOCK["board.block.unlock"]
 *   TOGGLE -->|"no"| LOCK["board.block.lock: the unlocked ones"]
 *   CHANGE["Delete, arrows, Arrange"] --> FREE["The unlocked ones, or the hint"]
 * ```
 */
import type { BoardMessage } from "./boardMessage.ts";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import type { KeyPlatform } from "@notorious/commands";
import type { CommandCall } from "./edits.ts";
import { translate } from "./language.ts";

/**
 * What the status line says when an action left a selection's locked blocks as they were.
 */
export function lockedSkipped(): string {
  return translate("lck.skipped");
}

/**
 * What the status line says when an action finds only locked blocks: how to unlock them, with
 * the key as the platform writes it.
 */
export function lockedHint(platform: KeyPlatform = "windows"): string {
  return translate("lck.hint", {
    named: translate("lck.locked"),
    key: platform === "macos" ? "Cmd" : "Ctrl",
  });
}

/**
 * What the status line says when the board refused a change because a block is locked
 * (`locked_block`): the board's first sentence, which names who locked it ("Locked by Ana"), and
 * how to unlock it, without the block's id and the edit's number an agent reads.
 */
export function lockedRefusalText(message: string, platform: KeyPlatform = "windows"): string {
  const first = message.split(". ")[0]?.trim() ?? "";
  const named = first.startsWith("Locked") ? first : translate("lck.locked");
  return translate("lck.hint", { named, key: platform === "macos" ? "Cmd" : "Ctrl" });
}

/**
 * The call that toggles the lock of `blocks`: unlocks them all when every one is locked, and
 * otherwise locks the ones that are not; null for none.
 */
export function lockToggleCall(
  blocks: readonly SceneBlock[],
  lines: readonly SceneConnector[] = [],
): CommandCall | null {
  // A selected line toggles with the blocks (#1099): both are named by id.
  const items = [
    ...blocks.map((block) => ({ id: block.id, locked: block.locked })),
    ...lines.map((line) => ({ id: line.id, locked: line.locked === true })),
  ];
  if (items.length === 0) return null;
  const open = items.filter((item) => !item.locked);
  if (open.length === 0) {
    return { command: "board.block.unlock", input: { ids: items.map((item) => item.id) } };
  }
  return { command: "board.block.lock", input: { ids: open.map((item) => item.id) } };
}

/**
 * The ids of `ids` that are not locked, and how many were; an id with no block counts as not
 * locked, so the board names it.
 */
export function unlockedOf(
  ids: readonly string[],
  block: (id: string) => SceneBlock | undefined,
): { readonly free: readonly string[]; readonly locked: number } {
  const free = ids.filter((id) => block(id)?.locked !== true);
  return { free, locked: ids.length - free.length };
}

/**
 * What an action on the selection does with its locked blocks: the ones it may change, after
 * saying so when it leaves some out, or the hint when it may change none.
 */
export function changeableSelection(
  ids: readonly string[],
  block: (id: string) => SceneBlock | undefined,
  say: (message: BoardMessage) => void,
  platform: KeyPlatform = "windows",
): readonly string[] {
  const { free, locked } = unlockedOf(ids, block);
  if (locked === 0) return free;
  say(free.length === 0 ? lockedHint(platform) : lockedSkipped());
  return free;
}

/**
 * What locking the selection reads and does: the selection, its blocks, the board's run (true
 * when the change was made; a refusal says itself) and the status line.
 */
export interface LockPorts {
  selection(): readonly string[];
  block(id: string): SceneBlock | undefined;
  /**
   * The selected connectors' ids and the connectors by id (#1099); none when left out.
   */
  connectorSelection?(): readonly string[];
  connector?(id: string): SceneConnector | undefined;
  run(calls: readonly CommandCall[]): Promise<boolean>;
}

/**
 * Toggles the selection's lock as one change, blocks and lines together; nothing with nothing
 * selected.
 */
export async function toggleSelectionLock(ports: LockPorts): Promise<void> {
  const blocks = ports.selection().flatMap((id) => ports.block(id) ?? []);
  const lines = (ports.connectorSelection?.() ?? []).flatMap((id) => ports.connector?.(id) ?? []);
  const call = lockToggleCall(blocks, lines);
  if (call !== null) await ports.run([call]);
}
