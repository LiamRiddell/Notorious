/**
 * @module
 * Flips on the stories' in-memory board (#163, ADR-0218): `board.block.flip` runs the model's own
 * flip rules (`planFlip`) over the draft's blocks and connectors, as the core plans it, and writes
 * what they change: each block's place, flags and angle, each mirrored connector end's anchor and
 * each mirrored line's bends. A block the draft does not hold refuses the whole change; one locked
 * in place is left out. A flip that changes nothing writes nothing, so it makes no undo step.
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import {
  AUTO_ANCHOR,
  FLIP_AXES,
  type FlipAxis,
  type FlipPlan,
  type FlipSource,
  planFlip,
} from "@notorious/model/blocks";

/**
 * The parts of the stories' board draft a flip reads and writes.
 */
export interface FlipDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly connectors: Map<string, SceneConnector>;
  readonly changedBlocks: Set<string>;
  readonly changedConnectors: Set<string>;
}

/**
 * The draft as the flip rules read it: its blocks, what each frame and group holds, and its
 * connectors with every end that names no anchor read as `auto`.
 */
function draftSource(draft: FlipDraft): FlipSource {
  const children = new Map<string, string[]>();
  for (const block of draft.blocks.values()) {
    if (block.parent === null) continue;
    children.set(block.parent, [
      ...(children.get(block.parent) ?? []),
      block.id,
    ]);
  }
  return {
    block: (id) => draft.blocks.get(id),
    childrenOf: (id) => children.get(id) ?? [],
    connectors: () =>
      [...draft.connectors.values()].map((connector) => ({
        ...connector,
        fromAnchor: connector.fromAnchor ?? AUTO_ANCHOR,
        toAnchor: connector.toAnchor ?? AUTO_ANCHOR,
      })),
  };
}

/**
 * Writes a flip's plan into the draft: the blocks' places, flags and angles, a flag of false and
 * an angle of 0 stored as none, then the connectors' ends and bends.
 */
function writePlan(draft: FlipDraft, plan: FlipPlan): void {
  // Each block takes its new place, flags and angle; a flag of false and an angle of 0 go.
  for (const change of plan.blocks) {
    const block = draft.blocks.get(change.id);
    if (block === undefined) continue;
    const { flipX: _x, flipY: _y, rotation: _rotation, ...rest } = block;
    const flipX = change.flipX ?? block.flipX === true;
    const flipY = change.flipY ?? block.flipY === true;
    const rotation = change.rotation ?? block.rotation ?? 0;
    draft.blocks.set(block.id, {
      ...rest,
      x: change.x ?? block.x,
      y: change.y ?? block.y,
      ...(flipX ? { flipX: true } : {}),
      ...(flipY ? { flipY: true } : {}),
      ...(rotation === 0 ? {} : { rotation }),
    });
    draft.changedBlocks.add(block.id);
  }
  // Then each mirrored end's anchor and each mirrored line's bends.
  for (const end of plan.ends) {
    const connector = draft.connectors.get(end.connector);
    if (connector === undefined) continue;
    const anchor = end.end === "from" ? { fromAnchor: end.anchor } : { toAnchor: end.anchor };
    draft.connectors.set(connector.id, { ...connector, ...anchor });
    draft.changedConnectors.add(connector.id);
  }
  for (const line of plan.lines) {
    const connector = draft.connectors.get(line.connector);
    if (connector === undefined) continue;
    draft.connectors.set(connector.id, {
      ...connector,
      waypoints: [...line.points],
    });
    draft.changedConnectors.add(connector.id);
  }
}

/**
 * Whether a value is one of the two axes a flip takes.
 */
function isAxis(value: unknown): value is FlipAxis {
  return FLIP_AXES.some((axis) => axis === value);
}

/**
 * Flips the blocks `ids` on `axis` in the draft, or answers why not: not a list of ids, an axis
 * that is neither, or a block the draft does not hold.
 */
export function flipInDraft(
  draft: FlipDraft,
  ids: unknown,
  axis: unknown,
): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "not ids";
  if (!isAxis(axis)) return "not an axis";
  const named = ids.filter((id) => typeof id === "string");
  if (
    named.length !== ids.length || named.some((id) => !draft.blocks.has(id))
  ) {
    return "no such block";
  }
  writePlan(draft, planFlip(named, axis, draftSource(draft)));
  return undefined;
}
