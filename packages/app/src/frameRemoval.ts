/**
 * @module
 * Deleting the selection and unwrapping frames (#142, ADR-0093), shared by the board controller
 * and the story harness so a story deletes exactly as the app does.
 *
 * Delete, Backspace, the menu's Delete and Cut remove every unlocked selected block as one change
 * and one undo step; a frame goes with everything inside it, at any depth, and every connector
 * touching what goes (`board.block.remove` with `contents`). A block locked in place inside a
 * frame stays where it is, and the status line says so; a selected block inside a selected frame
 * goes with the frame rather than on its own, so the board is never asked to remove it twice. The
 * status line says what went ("Deleted frame and 12 items") with Undo, and names Ctrl+Backspace,
 * which removes only the frame.
 *
 * Remove frame, keep contents (Ctrl+Backspace with only frames selected, or the frame's menu)
 * runs `board.frame.unwrap`: the frames go, what they held stays where it is, one level up, and
 * becomes the selection.
 *
 * ```mermaid
 * flowchart LR
 *   DEL["Delete, Backspace, Cut"] --> FREE["The unlocked selection"]
 *   FREE --> TOP["Leave out what a selected frame takes"]
 *   TOP --> RUN["board.block.remove, contents for frames"]
 *   RUN --> SAY["Deleted frame and N items, Undo"]
 *   UNWRAP["Ctrl+Backspace, Remove frame, keep contents"] --> FRAMES["Only frames selected"]
 *   FRAMES --> UNRUN["board.frame.unwrap"]
 *   UNRUN --> PICK["What they held selected"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { contentsOf, type KeyPlatform, type RemovalSource } from "@notorious/commands";
import { blockDefinition, isGroupKind } from "@notorious/model/blocks";
import type { EditAction } from "./editing/editController/editTypes.ts";
import type { CommandCall } from "./edits.ts";
import { lockedHint, lockedSkipped } from "./lockSelection.ts";

/**
 * What the status line says when a frame was deleted but locked blocks inside it stayed.
 */
export const LOCKED_STAYED = "Locked items stayed where they were";

/**
 * What the status line says when Ctrl+Backspace finds something other than frames selected.
 */
export const ONLY_FRAMES = "Select only frames to remove the frame and keep its contents";

/**
 * The label of the action the status line offers after a delete.
 */
const UNDO_LABEL = "Undo";

/**
 * The board as a delete reads it from the canvas, made once per delete: each block's frame, lock
 * and kind, and what each frame or group holds.
 */
export function sceneRemovalSource(blocks: readonly SceneBlock[]): RemovalSource {
  const byId = new Map<string, SceneBlock>();
  const children = new Map<string, string[]>();
  for (const block of blocks) {
    byId.set(block.id, block);
    if (block.parent === null) continue;
    const listed = children.get(block.parent);
    if (listed === undefined) children.set(block.parent, [block.id]);
    else listed.push(block.id);
  }
  return {
    // Breadth first, so a frame comes before what it holds; a loop is walked once.
    descendantsOf: (id) => {
      const seen = new Set([id]);
      const found: string[] = [];
      for (let at = -1; at < found.length; at++) {
        const frame = at < 0 ? id : found[at] ?? "";
        for (const child of children.get(frame) ?? []) {
          if (seen.has(child)) continue;
          seen.add(child);
          found.push(child);
        }
      }
      return found;
    },
    parentOf: (id) => byId.get(id)?.parent ?? null,
    isLocked: (id) => byId.get(id)?.locked === true,
    isKnown: (id) => blockDefinition(byId.get(id)?.kind) !== undefined,
  };
}

/**
 * What a delete of some blocks sends and does.
 */
export interface RemovalPlan {
  /**
   * The calls, one per block removed on its own, a frame's with its contents.
   */
  readonly calls: readonly CommandCall[];
  /**
   * Every block that goes, what the frames take included.
   */
  readonly removed: ReadonlySet<string>;
  /**
   * How many frames go with something inside them, and how many blocks go inside them.
   */
  readonly frames: number;
  readonly inside: number;
  /**
   * How many locked blocks inside the frames and groups stay where they are.
   */
  readonly kept: number;
}

/**
 * The plan for removing blocks `ids`, none of them locked: a frame or a group with its contents,
 * and a block that one of them takes left out of the calls. `kindOf` names each block's kind, so
 * the counts the status line reads are of frames and of the items in them, a group not being an
 * item a person sees (ADR-0132); without it every block holding others counts as a frame.
 */
export function removalPlan(
  ids: readonly string[],
  source: RemovalSource,
  kindOf?: (id: string) => string | undefined,
): RemovalPlan {
  const taken = new Set<string>();
  const inner = new Map<string, readonly string[]>();
  const kept = new Map<string, number>();
  for (const id of ids) {
    const contents = contentsOf(source, id);
    for (const each of contents.removed) taken.add(each);
    inner.set(id, contents.removed);
    if (contents.removed.length > 0 || contents.kept.length > 0) {
      kept.set(id, contents.kept.length);
    }
  }
  const top = ids.filter((id) => !taken.has(id));
  const calls = top.map((id): CommandCall => ({
    command: "board.block.remove",
    input: kept.has(id) ? { id, contents: true } : { id },
  }));
  // The status line counts the frames that held something and the items in them, never a group.
  const framing = (id: string) =>
    kindOf === undefined || blockDefinition(kindOf(id))?.canContain === true;
  const item = (id: string) => kindOf === undefined || !isGroupKind(kindOf(id));
  const frames = top.filter((id) => kept.has(id) && framing(id));
  return {
    calls,
    removed: new Set([...top, ...taken]),
    frames: frames.length,
    inside: frames.flatMap((id) => inner.get(id) ?? []).filter(item).length,
    kept: top.reduce((sum, id) => sum + (kept.get(id) ?? 0), 0),
  };
}

/**
 * What the status line says after a delete, or null when it removed no frame with contents:
 * what went, with Ctrl+Backspace named, or that locked items stayed.
 */
export function removalMessage(
  plan: RemovalPlan,
  platform: KeyPlatform = "windows",
): string | null {
  if (plan.kept > 0) return LOCKED_STAYED;
  if (plan.frames === 0) return null;
  const frames = plan.frames === 1 ? "frame" : `${plan.frames} frames`;
  const items = plan.inside === 1 ? "1 item" : `${plan.inside} items`;
  const key = platform === "macos" ? "Cmd+Delete" : "Ctrl+Backspace";
  const only = plan.frames === 1 ? "the frame" : "the frames";
  return `Deleted ${frames} and ${items}. ${key} removes only ${only}`;
}

/**
 * What a delete or an unwrap reads and does.
 */
export interface RemovalHost {
  selection(): readonly string[];
  connectorSelection(): readonly string[];
  blocks(): readonly SceneBlock[];
  connectors(): readonly SceneConnector[];
  /**
   * The selected blocks a change may touch: the unlocked ones, after saying so when some are
   * locked, or none after saying how to unlock them.
   */
  changeable(): readonly string[];
  select(ids: readonly string[]): void;
  selectConnectors(ids: readonly string[]): void;
  /**
   * Runs the calls as one change; false when the board refused them (and said why).
   */
  run(calls: readonly CommandCall[]): Promise<boolean>;
  say(message: BoardMessage, action?: EditAction): void;
  /**
   * Takes back the person's last change, as Undo does.
   */
  undo(): void;
}

/**
 * Removes the selection as one change: the unlocked blocks, a frame with what it holds, and the
 * selected connectors that do not go with a block. The locked blocks stay selected.
 */
export async function removeSelection(
  host: RemovalHost,
  platform: KeyPlatform = "windows",
): Promise<void> {
  const ids = host.selection();
  const changeable = ids.length === 0 ? [] : host.changeable();
  const blocks = host.blocks();
  const kinds = new Map(blocks.map((block) => [block.id, block.kind]));
  // A block with a line locked in place on it cannot be removed, nor can the line (#1099).
  const everyLine = host.connectors();
  const held = blocksHeldByLockedLines(everyLine);
  const free = changeable.filter((id) => !held.has(id));
  const plan = removalPlan(free, sceneRemovalSource(blocks), (id) => kinds.get(id));
  // A connector that goes with a removed block is not removed again, which would be refused.
  const selected = new Set(host.connectorSelection());
  const picked = everyLine.filter((connector) => selected.has(connector.id));
  const lines = picked.filter((connector) =>
    connector.locked !== true &&
    [connector.from, connector.to].every((end) => typeof end !== "string" || !plan.removed.has(end))
  ).map((connector) => connector.id);
  const lockedLines = picked.filter((connector) => connector.locked === true);
  const skipped = changeable.length - free.length + lockedLines.length;
  if (plan.calls.length === 0 && lines.length === 0) {
    if (skipped > 0) host.say(failure(lockedHint(platform)));
    return;
  }
  host.select(ids.filter((id) => !plan.removed.has(id)));
  host.selectConnectors(lockedLines.map((connector) => connector.id));
  const calls = [
    ...plan.calls,
    ...(lines.length === 0 ? [] : [{ command: "board.connectors.remove", input: { ids: lines } }]),
  ];
  if (!(await host.run(calls))) return;
  const message = removalMessage(plan, platform);
  if (message !== null) host.say(message, { label: UNDO_LABEL, run: () => host.undo() });
  else if (skipped > 0) host.say(failure(lockedSkipped()));
}

/**
 * The blocks a line locked in place is attached to (#1099): they cannot be removed while it is.
 */
function blocksHeldByLockedLines(lines: readonly SceneConnector[]): ReadonlySet<string> {
  const held = new Set<string>();
  for (const line of lines) {
    if (line.locked !== true) continue;
    for (const end of [line.from, line.to]) if (typeof end === "string") held.add(end);
  }
  return held;
}

/**
 * Removes the selected frames and keeps what they hold where it is, which becomes the selection
 * (`board.frame.unwrap`). Says why and does nothing when the selection holds anything but frames;
 * a frame locked in place is left out, as Delete leaves it.
 */
export async function unwrapSelection(
  host: RemovalHost,
  platform: KeyPlatform = "windows",
): Promise<void> {
  const ids = host.selection();
  if (ids.length === 0) return;
  const blocks = host.blocks();
  const byId = new Map(blocks.map((block) => [block.id, block]));
  if (!ids.every((id) => blockDefinition(byId.get(id)?.kind)?.canContain === true)) {
    host.say(failure(ONLY_FRAMES));
    return;
  }
  const locked = ids.filter((id) => byId.get(id)?.locked === true);
  if (locked.length === ids.length) {
    host.say(failure(lockedHint(platform)));
    return;
  }
  const frames = ids.filter((id) => byId.get(id)?.locked !== true);
  const unwrapped = new Set(frames);
  // What the frames held directly; a frame inside one being unwrapped goes too, so what it
  // held is picked instead.
  const held = blocks.filter((block) =>
    block.parent !== null && unwrapped.has(block.parent) && !unwrapped.has(block.id)
  ).map((block) => block.id);
  const done = await host.run([{ command: "board.frame.unwrap", input: { ids: frames } }]);
  if (!done) return;
  host.select(held);
  if (locked.length > 0) host.say(failure(lockedSkipped()));
}
