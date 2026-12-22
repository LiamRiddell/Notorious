/**
 * @module
 * Groups on the fake board (#188, ADR-0126), as the core plans and keeps them: `board.block.group`
 * adds a group around blocks that share a parent and stacks them as one run under it with the
 * model's `gatherRun`; `board.block.ungroup` removes each group, its members going up a level;
 * and after every run each group is fitted to its members, or removed with fewer than two, as
 * the collaboration server's `groupFits` does.
 *
 * ```mermaid
 * flowchart LR
 *   GROUP["board.block.group"] --> ADD["add the group, members into it, one run of keys"]
 *   UNGROUP["board.block.ungroup"] --> REMOVE["remove: members go up a level"]
 *   RUN["every run"] --> FIT["each group fitted, innermost first"]
 * ```
 */
import type { Rect, SceneBlock } from "@notorious/canvas";
import {
  bandOf,
  blockDefinition,
  gatherRun,
  GROUP,
  isGroupKind,
  MAX_GROUP_MEMBERS,
  plainArrangeSource,
  type PlainStackItem,
  turnedBounds,
} from "@notorious/model/blocks";
import { check, list, object, text } from "@notorious/validation";

/**
 * The blocks a run works on and the ids it changed, as a fake board's draft holds them.
 */
export interface GroupDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
}

/**
 * The input of `board.block.group` as the fake board takes it: an id is always given by the app.
 */
const GROUP_CALL = object({
  blocks: list(text({ max: 64 }), {
    min: 2,
    max: MAX_GROUP_MEMBERS,
    unique: true,
  }),
  id: text({ min: 1, max: 64 }),
});

/**
 * The upright box round `blocks`, or null for none.
 */
function boundsOf(blocks: readonly SceneBlock[]): Rect | null {
  if (blocks.length === 0) return null;
  const boxes = blocks.map((block) => turnedBounds(block, block.rotation ?? 0));
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h));
  return {
    x: left,
    y: top,
    w: Math.max(1, right - left),
    h: Math.max(1, bottom - top),
  };
}

/**
 * Why blocks `members` cannot be grouped, as the core refuses them, or undefined.
 */
function groupRefusal(
  members: readonly (SceneBlock | undefined)[],
): string | undefined {
  const parent = members[0]?.parent ?? null;
  for (const member of members) {
    if (member === undefined) return "no such block";
    if (blockDefinition(member.kind)?.canContain === true) {
      return "frames can't be grouped";
    }
    if (member.locked) return "unlock items before grouping";
    if (member.parent !== parent) {
      return "items in different frames can't be grouped";
    }
  }
  return undefined;
}

/**
 * Runs `board.block.group` on the draft; `add` adds the group as `board.block.add` would.
 * Answers why it is refused, or undefined.
 */
export function groupInDraft(
  draft: GroupDraft,
  input: Readonly<Record<string, unknown>>,
  add: (block: Readonly<Record<string, unknown>>) => string | undefined,
): string | undefined {
  const read = check(GROUP_CALL, input);
  if (!read.ok) return "not a group";
  const { blocks: ids, id } = read.value;
  const members = ids.map((member) => draft.blocks.get(member));
  const refused = groupRefusal(members);
  if (refused !== undefined) return refused;
  const box = boundsOf(members.flatMap((member) => member ?? []));
  if (box === null) return "no such block";
  // The members' new keys: one run where the topmost was, the group's key directly above.
  const items = [...draft.blocks.values()].map((block): PlainStackItem => ({
    item: "block",
    id: block.id,
    band: bandOf(block.kind),
    z: block.z,
    rect: { x: block.x, y: block.y, w: block.w, h: block.h },
  }));
  const run = gatherRun(plainArrangeSource(items), ids, 1);
  const z = run?.added[0];
  if (run === null || z === undefined) return "cannot be stacked as one group";
  // The group goes in the parent its members share, then takes its key and its members.
  const parent = members[0]?.parent ?? null;
  const added = add({
    id,
    kind: GROUP.kind,
    ...box,
    ...(parent === null ? {} : { parent }),
  });
  if (added !== undefined) return added;
  const changes = new Map(run.changes.map((change) => [change.id, change.z]));
  changes.set(id, z);
  for (const [changed, key] of changes) {
    setBlock(draft, changed, (block) => ({ ...block, z: key }));
  }
  for (const member of ids) {
    setBlock(draft, member, (block) => ({ ...block, parent: id }));
  }
  return undefined;
}

/**
 * Changes block `id` on the draft, when it is there.
 */
function setBlock(
  draft: GroupDraft,
  id: string,
  change: (block: SceneBlock) => SceneBlock,
): void {
  const block = draft.blocks.get(id);
  if (block === undefined) return;
  draft.blocks.set(id, change(block));
  draft.changedBlocks.add(id);
}

/**
 * Runs `board.block.ungroup` on the draft; `remove` removes a block as `board.block.remove` does,
 * its members going up a level. Answers why it is refused, or undefined.
 */
export function ungroupInDraft(
  draft: GroupDraft,
  groups: unknown,
  remove: (id: string) => string | undefined,
): string | undefined {
  if (!Array.isArray(groups) || groups.length === 0) return "not groups";
  const ids = groups.filter((id) => typeof id === "string");
  if (ids.length !== groups.length) return "not groups";
  for (const id of ids) {
    if (!isGroupKind(draft.blocks.get(id)?.kind)) return "not a group";
  }
  for (const id of new Set(ids)) {
    const refused = remove(id);
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * How many groups `id` sits in, one inside the next.
 */
function depthOf(draft: GroupDraft, id: string): number {
  let depth = 0;
  let at = draft.blocks.get(id)?.parent ?? null;
  while (at !== null && depth < 64 && isGroupKind(draft.blocks.get(at)?.kind)) {
    depth++;
    at = draft.blocks.get(at)?.parent ?? null;
  }
  return depth;
}

/**
 * Fits every group on the draft to its members, the innermost first, and removes one with fewer
 * than two with `remove`, as the collaboration server does after each change.
 */
export function fitGroupsInDraft(
  draft: GroupDraft,
  remove: (id: string) => void,
): void {
  const groups = [...draft.blocks.values()].filter((block) => isGroupKind(block.kind))
    .map((group) => group.id)
    .sort((first, second) => depthOf(draft, second) - depthOf(draft, first));
  for (const id of groups) {
    const members = [...draft.blocks.values()].filter((block) => block.parent === id);
    if (members.length < 2) {
      remove(id);
      continue;
    }
    const box = boundsOf(members);
    const group = draft.blocks.get(id);
    if (box === null || group === undefined) continue;
    if (
      box.x === group.x && box.y === group.y && box.w === group.w &&
      box.h === group.h
    ) continue;
    setBlock(draft, id, (block) => ({ ...block, ...box }));
  }
}
