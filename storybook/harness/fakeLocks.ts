/**
 * @module
 * The stored lock on the fake board, as the core keeps it (#132, #136, ADR-0071):
 * `board.block.lock`, `board.block.unlock` and `board.block.unlock_all` set each block's `locked`
 * in the name of whoever runs them, and every call that changes a locked block is refused with
 * `locked_block`, but a move that only carries a locked card as far as its unlocked frame moves.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["A command call"] --> TARGETS["The blocks it changes"]
 *   TARGETS -->|"one is locked, not carried"| REFUSED["locked_block"]
 *   TARGETS -->|"none locked"| APPLIED["Applied to the draft"]
 * ```
 */
import type { Point, SceneBlock, SceneConnector } from "@notorious/canvas";
import { check, list, object, text } from "@notorious/validation";
import type { CommandCall } from "../../packages/app/src/edits.ts";

/**
 * The blocks a lock works on, as a fake board's draft holds them, with what the run around it
 * knows: who runs it, where its moves take each block, and the blocks before the run.
 */
export interface LockDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
  /**
   * The connectors, which lock as blocks do (#1099); absent in a draft that holds none.
   */
  readonly connectors?: Map<string, SceneConnector>;
  readonly changedConnectors?: Set<string>;
  readonly writer?: string;
  readonly moves?: ReadonlyMap<string, Point>;
  readonly origin?: ReadonlyMap<string, SceneBlock>;
}

/**
 * The most blocks one lock or unlock names, as the core takes it.
 */
const MAX_LOCKED = 10_000;

/**
 * The input of a lock or an unlock as the fake board takes it.
 */
const LOCK_CALL = object({
  ids: list(text({ max: 64 }), { min: 1, max: MAX_LOCKED, unique: true }),
});

/**
 * The input field that names the one block each of these commands changes.
 */
const ONE_BLOCK: ReadonlySet<string> = new Set([
  "board.block.move",
  "board.block.resize",
  "board.block.rename",
  "board.block.reparent",
  "board.text.insert",
  "board.text.delete",
  "board.block.remove",
  "board.image.crop",
  "board.image.replace",
  "board.image.alt_text",
]);

/**
 * The ids a list field holds, or none when it is not a list of text.
 */
function idsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
}

/**
 * The blocks a call changes in a way a lock refuses.
 */
function targetsOf(call: CommandCall): string[] {
  const input = call.input;
  if (ONE_BLOCK.has(call.command)) {
    const id = input["id"];
    return typeof id === "string" ? [id] : [];
  }
  if (call.command === "board.block.style") return idsOf(input["ids"]);
  if (call.command === "board.style.paste") return idsOf(input["ids"]);
  if (call.command === "board.shape.switch") return idsOf(input["ids"]);
  if (call.command === "board.block.arrange") return idsOf(input["blocks"]);
  // Unwrapping removes the frames, so a locked one refuses it (#142).
  if (call.command === "board.frame.unwrap") return idsOf(input["ids"]);
  if (call.command === "board.block.rotate") return idsOf(input["ids"]);
  if (call.command === "board.block.link") return idsOf(input["ids"]);
  if (call.command === "board.block.fold") return idsOf(input["ids"]);
  if (call.command === "board.block.collapse") return idsOf(input["ids"]);
  if (call.command === "board.block.expand") return idsOf(input["ids"]);
  return [];
}

/**
 * The connectors a call changes in a way a lock refuses (#1099).
 */
function linesOf(call: CommandCall): string[] {
  const input = call.input;
  switch (call.command) {
    case "board.connector.reconnect":
    case "board.connector.label":
    case "board.connector.waypoints.set": {
      const id = input["id"];
      return typeof id === "string" ? [id] : [];
    }
    case "board.connector.style":
    case "board.connector.look":
    case "board.connector.reverse":
    case "board.connector.float":
    case "board.connectors.remove":
      return idsOf(input["ids"]);
    default:
      return [];
  }
}

/**
 * Whether the move of `id` to `to` is its unlocked frame's move carrying it, as far as the frame
 * moves, measured from where both were before the run.
 */
function carried(draft: LockDraft, id: string, to: unknown): boolean {
  // Where the block was before the run, and where the move takes it.
  const origin = draft.origin;
  const moves = draft.moves;
  const from = origin?.get(id);
  if (origin === undefined || moves === undefined || from === undefined) {
    return false;
  }
  if (typeof to !== "object" || to === null) return false;
  const x = Reflect.get(to, "x");
  const y = Reflect.get(to, "y");
  if (typeof x !== "number" || typeof y !== "number") return false;
  // Up the frames around it: the first that moves, unlocked, must move as far.
  const seen = new Set([id]);
  for (
    let at = from.parent;
    at !== null && !seen.has(at);
    at = origin.get(at)?.parent ?? null
  ) {
    seen.add(at);
    const frame = origin.get(at);
    const frameTo = moves.get(at);
    if (frame === undefined || frameTo === undefined || frame.locked) continue;
    return frameTo.x - frame.x === x - from.x &&
      frameTo.y - frame.y === y - from.y;
  }
  return false;
}

/**
 * Why a call is refused by a lock, or undefined when no locked block stops it.
 */
export function lockedRefusal(
  draft: LockDraft,
  call: CommandCall,
): string | undefined {
  for (const id of linesOf(call)) {
    if (draft.connectors?.get(id)?.locked === true) return "locked_block";
  }
  // A block with a line locked on it cannot be removed (#1099).
  if (call.command === "board.block.remove" && typeof call.input["id"] === "string") {
    const removed = call.input["id"];
    for (const line of draft.connectors?.values() ?? []) {
      if (line.locked === true && (line.from === removed || line.to === removed)) {
        return "locked_block";
      }
    }
  }
  for (const id of targetsOf(call)) {
    if (draft.blocks.get(id)?.locked !== true) continue;
    if (call.command === "board.block.move" && carried(draft, id, call.input)) {
      continue;
    }
    return "locked_block";
  }
  return undefined;
}

/**
 * Runs a lock, an unlock or an unlock of every block on the draft, as the core does: a block
 * already that way is left as it is, and a block that is not there refuses the call.
 */
export function lockInDraft(
  draft: LockDraft,
  call: CommandCall,
): string | undefined {
  const locked = call.command === "board.block.lock";
  // The ids to set: every locked block and line for unlock all, else the ones named.
  let ids: readonly string[];
  if (call.command === "board.block.unlock_all") {
    ids = [
      ...[...draft.blocks.values()].filter((block) => block.locked).map((
        block,
      ) => block.id),
      ...[...(draft.connectors?.values() ?? [])].filter((line) => line.locked === true).map((
        line,
      ) => line.id),
    ];
  } else {
    const read = check(LOCK_CALL, call.input);
    if (!read.ok) return "not ids";
    ids = read.value.ids;
  }
  const isLine = (id: string) => !draft.blocks.has(id) && draft.connectors?.has(id) === true;
  if (ids.some((id) => !draft.blocks.has(id) && !isLine(id))) {
    return "no such block";
  }
  // A name that is no block is a line (#1099); each is set in the name of whoever runs the call.
  const by = locked ? { kind: "person" as const, name: draft.writer ?? "You" } : null;
  for (const id of ids) {
    if (isLine(id)) {
      lockLine(draft, id, locked, by);
      continue;
    }
    const block = draft.blocks.get(id);
    if (block === undefined || block.locked === locked) continue;
    draft.blocks.set(id, { ...block, locked, lockedBy: by });
    draft.changedBlocks.add(id);
  }
  return undefined;
}

/**
 * Sets a connector's lock on the draft, in the name of `by`; a line already that way is left as
 * it is (#1099).
 */
function lockLine(
  draft: LockDraft,
  id: string,
  locked: boolean,
  by: { readonly kind: "person"; readonly name: string } | null,
): void {
  const line = draft.connectors?.get(id);
  if (line === undefined || (line.locked === true) === locked) return;
  const { locked: _locked, lockedBy: _by, ...rest } = line;
  draft.connectors?.set(
    id,
    locked ? { ...rest, locked: true, ...(by === null ? {} : { lockedBy: by }) } : rest,
  );
  draft.changedConnectors?.add(id);
}
