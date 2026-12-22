/**
 * @module
 * How a discard puts back the board's own tags and layers, as the board's list of them, apart
 * from the blocks that carry them (ADR-0055, ADR-0671). A tag or a layer the thread made goes off
 * the board again unless another writer has used it since, a tag the thread renamed or recolored
 * goes back to its name and color, and a layer the thread renamed, hid or locked goes back too.
 * Each part follows the rule of a block's parts: it goes back unless another writer changed the
 * same part since, which keeps it, and a tag or a layer the thread removed is named among those
 * left out, since a removed one comes back under a new id and the blocks that named it would not
 * follow.
 *
 * ```mermaid
 * flowchart LR
 *   CHANGES["Changes after the first<br/>of the thread"] --> CLAIMS["The tags and layers<br/>the thread changed, each part"]
 *   CHANGES -->|"another writer: same part,<br/>or put it on a block"| KEEP["Kept"]
 *   CLAIMS --> CALLS["tag.remove, tag.rename, tag.recolor,<br/>layer.remove, rename, hidden, locked"]
 * ```
 */
import type { HistoryBlock } from "@notorious/model";
import { type CommandCall, DEFAULT_LAYER_ID, type Layer, type Tag } from "@notorious/protocol";
import type { ReplayIndex } from "./replayIndex.ts";

/**
 * A part of a tag or a layer the thread changed: the point just before it first changed it, and
 * whether another writer has changed the same part since.
 */
export interface DefinitionClaim {
  readonly from: number;
  spoiled: boolean;
}

/**
 * The parts of a tag a writer changes on their own.
 */
type TagPart = "exists" | "name" | "color";

/**
 * The parts of a layer a writer changes on their own.
 */
type LayerPart = "exists" | "name" | "hidden" | "locked";

/**
 * The parts of the board's tags and layers the thread changed.
 */
export class DefinitionClaims {
  readonly tags = new Map<string, Map<TagPart, DefinitionClaim>>();
  readonly layers = new Map<string, Map<LayerPart, DefinitionClaim>>();

  /**
   * Records that the thread changed `part` of a tag or a layer after `from`, unless it already had.
   */
  claim<Part extends string>(
    parts: Map<string, Map<Part, DefinitionClaim>>,
    id: string,
    part: Part,
    from: number,
  ): void {
    let held = parts.get(id);
    if (held === undefined) parts.set(id, held = new Map());
    if (!held.has(part)) held.set(part, { from, spoiled: false });
  }

  /**
   * Marks the thread's claim on `part` of a tag or a layer, if any, as changed by another writer.
   */
  spoil<Part extends string>(
    parts: Map<string, Map<Part, DefinitionClaim>>,
    id: string,
    part: Part,
  ): void {
    const held = parts.get(id)?.get(part);
    if (held !== undefined) held.spoiled = true;
  }
}

/**
 * The parts of tag `id` that change `point` changed.
 */
function tagPartsChanged(index: ReplayIndex, id: string, point: number): TagPart[] {
  const before = index.tagAt(id, point - 1);
  const after = index.tagAt(id, point);
  if ((before === null) !== (after === null)) return ["exists"];
  if (before === null || after === null) return [];
  const parts: TagPart[] = [];
  if (before.name !== after.name) parts.push("name");
  if (before.color !== after.color) parts.push("color");
  return parts;
}

/**
 * The parts of layer `id` that change `point` changed.
 */
function layerPartsChanged(index: ReplayIndex, id: string, point: number): LayerPart[] {
  const before = index.layerAt(id, point - 1);
  const after = index.layerAt(id, point);
  if ((before === null) !== (after === null)) return ["exists"];
  if (before === null || after === null) return [];
  const parts: LayerPart[] = [];
  if (before.name !== after.name) parts.push("name");
  if (before.hidden !== after.hidden) parts.push("hidden");
  if (before.locked !== after.locked) parts.push("locked");
  return parts;
}

/**
 * Notes what change `point` did to the board's tags and layers, named by `tags` and `layers`: the
 * thread's change claims each part it changed; another writer's change spoils the thread's claims
 * on the same parts, and keeps a tag or a layer it changed in any way.
 */
export function noteDefinitions(
  index: ReplayIndex,
  claims: DefinitionClaims,
  point: number,
  change: { readonly tags: readonly string[]; readonly layers: readonly string[] },
  ours: boolean,
): void {
  for (const id of change.tags) {
    for (const part of tagPartsChanged(index, id, point)) {
      if (ours) claims.claim(claims.tags, id, part, point - 1);
      else {
        claims.spoil(claims.tags, id, part);
        claims.spoil(claims.tags, id, "exists");
      }
    }
  }
  for (const id of change.layers) {
    // Default is every board's own: it is stored when an order of layers keys it, never made.
    if (id === DEFAULT_LAYER_ID) continue;
    for (const part of layerPartsChanged(index, id, point)) {
      if (ours) claims.claim(claims.layers, id, part, point - 1);
      else {
        claims.spoil(claims.layers, id, part);
        claims.spoil(claims.layers, id, "exists");
      }
    }
  }
}

/**
 * Notes that another writer's change `point` put a block on a tag or a layer, or took it off one,
 * which keeps that tag or layer on the board: block `id` before and after the change.
 */
export function noteUse(
  claims: DefinitionClaims,
  before: HistoryBlock | null,
  after: HistoryBlock | null,
): void {
  for (const tag of [...(before?.tags ?? []), ...(after?.tags ?? [])]) {
    claims.spoil(claims.tags, tag, "exists");
  }
  for (const block of [before, after]) {
    if (block?.layer !== undefined) claims.spoil(claims.layers, block.layer, "exists");
  }
}

/**
 * What the plan for the board's tags and layers is.
 */
export interface DefinitionPlan {
  /**
   * The commands to run last, after the blocks are put back.
   */
  readonly calls: readonly CommandCall[];
  /**
   * The commands to run first: a layer the thread locked is unlocked before a block on it is
   * changed, since a locked layer refuses every change to its blocks.
   */
  readonly first: readonly CommandCall[];
  /**
   * The tags and layers put back, and those kept because another writer changed them since.
   */
  readonly restored: number;
  readonly kept: number;
  /**
   * The names of the tags and layers the thread removed, which a discard cannot bring back under
   * the same id.
   */
  readonly tagsLeftOut: readonly string[];
  readonly layersLeftOut: readonly string[];
}

/**
 * True when two names read the same on the board, whatever their case.
 */
function sameName(left: string, right: string): boolean {
  return left.normalize("NFKC").toLowerCase() === right.normalize("NFKC").toLowerCase();
}

/**
 * The commands that put a tag the thread changed back, by the name the board gives it at the end
 * of the history (a command names a tag by its name as the run starts), and whether a part stays
 * because another writer changed it since, or its old name is taken.
 */
function tagCalls(
  index: ReplayIndex,
  id: string,
  parts: ReadonlyMap<TagPart, DefinitionClaim>,
  now: Tag,
): { calls: CommandCall[]; kept: boolean } {
  const calls: CommandCall[] = [];
  const exists = parts.get("exists");
  if (exists !== undefined) {
    // A tag the thread made goes, unless another writer used it since.
    if (exists.spoiled) return { calls, kept: true };
    calls.push({ command: "board.tag.remove", input: { name: now.name } });
    return { calls, kept: false };
  }
  let kept = false;
  const name = parts.get("name");
  const before = name === undefined ? null : index.tagAt(id, name.from);
  const taken = before !== null &&
    index.tagsAt(index.length - 1).some((other) =>
      other.id !== id && sameName(other.name, before.name)
    );
  if (name !== undefined && (name.spoiled || taken)) kept = true;
  else if (name !== undefined && before !== null && before.name !== now.name) {
    calls.push({ command: "board.tag.rename", input: { name: now.name, to: before.name } });
  }
  const color = parts.get("color");
  const earlier = color === undefined ? null : index.tagAt(id, color.from);
  if (color !== undefined && color.spoiled) kept = true;
  else if (earlier !== null && earlier.color !== now.color) {
    calls.push({ command: "board.tag.recolor", input: { name: now.name, color: earlier.color } });
  }
  return { calls, kept };
}

/**
 * The commands that put a layer the thread changed back, by the name the board gives it at the end
 * of the history, and whether a part stays.
 */
function layerCalls(
  index: ReplayIndex,
  id: string,
  parts: ReadonlyMap<LayerPart, DefinitionClaim>,
  now: Layer,
): { calls: CommandCall[]; kept: boolean } {
  const calls: CommandCall[] = [];
  const exists = parts.get("exists");
  if (exists !== undefined) {
    if (exists.spoiled) return { calls, kept: true };
    calls.push({ command: "board.layer.remove", input: { name: now.name } });
    return { calls, kept: false };
  }
  let kept = false;
  for (const [part, claim] of parts) {
    const before = index.layerAt(id, claim.from);
    const taken = part === "name" && before !== null &&
      index.layersAt(index.length - 1).some((other) =>
        other.id !== id && sameName(other.name, before.name)
      );
    if (claim.spoiled || taken) kept = true;
    else if (before !== null) calls.push(...layerPartCalls(part, before, now));
  }
  return { calls, kept };
}

/**
 * The command that puts one part of a layer back, none when it already is.
 */
function layerPartCalls(part: LayerPart, before: Layer, now: Layer): CommandCall[] {
  // One command per part, built only when the part differs.
  switch (part) {
    case "name":
      return before.name === now.name ? [] : [{
        command: "board.layer.rename",
        input: { name: now.name, to: before.name },
      }];
    case "hidden":
      return before.hidden === now.hidden ? [] : [{
        command: "board.layer.set_hidden",
        input: { name: now.name, hidden: before.hidden },
      }];
    case "locked":
      return before.locked === now.locked ? [] : [{
        command: "board.layer.set_locked",
        input: { name: now.name, locked: before.locked },
      }];
    case "exists":
      return [];
  }
}

/**
 * True for the command that unlocks a layer.
 */
function isUnlock(call: CommandCall): boolean {
  const input: unknown = call.input;
  return call.command === "board.layer.set_locked" && typeof input === "object" &&
    input !== null && Reflect.get(input, "locked") === false;
}

/**
 * Turns the thread's claims on the board's tags and layers into commands, checked against the board
 * at the end of `index`'s history. A tag or a layer the thread removed is named among those left
 * out. A layer is changed by name before its blocks are looked at, so one the thread locked is
 * changed while it can still be.
 */
export function planDefinitions(index: ReplayIndex, claims: DefinitionClaims): DefinitionPlan {
  const last = index.length - 1;
  const calls: CommandCall[] = [];
  const first: CommandCall[] = [];
  const tagsLeftOut = new Set<string>();
  const layersLeftOut = new Set<string>();
  let restored = 0;
  let kept = 0;
  // A tag the board no longer has was removed by the thread: it is only named. Any other goes back by name.
  for (const [id, parts] of claims.tags) {
    const now = index.tagAt(id, last);
    if (now === null) {
      const gone = parts.get("exists");
      const before = gone === undefined ? null : index.tagAt(id, gone.from);
      if (before !== null) tagsLeftOut.add(before.name);
      continue;
    }
    const planned = tagCalls(index, id, parts, now);
    calls.push(...planned.calls);
    if (planned.calls.length > 0) restored++;
    if (planned.kept) kept++;
  }
  // Layers follow the same rule, and a command that unlocks one runs first (`first`).
  for (const [id, parts] of claims.layers) {
    const now = index.layerAt(id, last);
    if (now === null) {
      const gone = parts.get("exists");
      const before = gone === undefined ? null : index.layerAt(id, gone.from);
      if (before !== null) layersLeftOut.add(before.name);
      continue;
    }
    const planned = layerCalls(index, id, parts, now);
    for (const call of planned.calls) (isUnlock(call) ? first : calls).push(call);
    if (planned.calls.length > 0) restored++;
    if (planned.kept) kept++;
  }
  return {
    calls,
    first,
    restored,
    kept,
    tagsLeftOut: [...tagsLeftOut],
    layersLeftOut: [...layersLeftOut],
  };
}
