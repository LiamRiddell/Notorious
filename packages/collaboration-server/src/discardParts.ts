/**
 * @module
 * The parts of a block a discard puts back beside its place, size, title, text and look
 * (ADR-0055, ADR-0671): the board's tags it carries, its layer, its place in the stacking order,
 * its mirroring, its fold, a frame's options and place among frames, the board a link card opens
 * and an image's picture. Split from `threadDiscard.ts`, which decides which parts go back; this
 * module says how each part is read out of the history, copied from an earlier block and turned
 * back into the commands a person would run.
 *
 * A tag and a layer are named by id in the history and by name on the board, so the commands take
 * the name the board gives them at the end of the history. One the board no longer has, or a layer
 * that is locked, cannot take a block back; it is named among those left out.
 *
 * ```mermaid
 * flowchart LR
 *   CLAIM["A part the thread changed"] --> READ["partsChanged: the block<br/>before and after"]
 *   READ --> COPY["withPart: the block's fields<br/>from before"]
 *   READ --> CALLS["partCalls: tag, untag, move_to_layer,<br/>restack, flip, fold, retarget, replace"]
 * ```
 */
import type { HistoryBlock } from "@notorious/model";
import type { CommandCall, Layer } from "@notorious/protocol";

/**
 * The parts of a block, beside the ones `threadDiscard.ts` names, that a writer changes on their own.
 */
export type ExtraPart =
  | "tags"
  | "layer"
  | "order"
  | "flip"
  | "folded"
  | "frameOptions"
  | "frameOrder"
  | "target"
  | "picture";

/**
 * Every extra part, in the order their commands run: a flip before the rotation it turns over.
 */
export const EXTRA_PARTS: readonly ExtraPart[] = Object.freeze([
  "tags",
  "layer",
  "order",
  "flip",
  "folded",
  "frameOptions",
  "frameOrder",
  "target",
  "picture",
]);

/**
 * What the commands of the extra parts need to know about the board at the end of the history.
 */
export interface PartNames {
  /**
   * The name the board gives tag `id`, or null when the board no longer has it.
   */
  tagName(id: string): string | null;
  /**
   * The layer the board has under `id` (Default for none), or null when it no longer has it.
   */
  layer(id: string | undefined): Layer | null;
  /**
   * Notes that a tag or a layer cannot be put back because the board no longer has it or it is
   * locked, so the plan names it among those left out, by the name it had after change `from`.
   */
  leftOutTag(id: string, from: number): void;
  leftOutLayer(id: string | undefined, from: number): void;
}

/**
 * True when the two lists hold the same ids, whatever their order.
 */
function sameIds(left: readonly string[] | undefined, right: readonly string[] | undefined) {
  const first = new Set(left ?? []);
  const second = new Set(right ?? []);
  return first.size === second.size && [...first].every((id) => second.has(id));
}

/**
 * The extra parts that differ between two states of one block, found by comparing them, so a write
 * of the same value changes nothing.
 */
export function extraPartsChanged(before: HistoryBlock, after: HistoryBlock): ExtraPart[] {
  const parts: ExtraPart[] = [];
  if (!sameIds(before.tags, after.tags)) parts.push("tags");
  if ((before.layer ?? null) !== (after.layer ?? null)) parts.push("layer");
  if (before.z !== after.z) parts.push("order");
  if ((before.flipX ?? false) !== (after.flipX ?? false)) parts.push("flip");
  else if ((before.flipY ?? false) !== (after.flipY ?? false)) parts.push("flip");
  if ((before.folded ?? false) !== (after.folded ?? false)) parts.push("folded");
  if ((before.clip ?? null) !== (after.clip ?? null)) parts.push("frameOptions");
  else if ((before.contentHidden ?? null) !== (after.contentHidden ?? null)) {
    parts.push("frameOptions");
  }
  if ((before.frameOrder ?? null) !== (after.frameOrder ?? null)) parts.push("frameOrder");
  if ((before.target ?? null) !== (after.target ?? null)) parts.push("target");
  if (JSON.stringify(before.image ?? null) !== JSON.stringify(after.image ?? null)) {
    parts.push("picture");
  }
  return parts;
}

/**
 * `fields` with the extra part `part` taken from `earlier`. A field `earlier` did not have is taken
 * off, which a plain spread of the fields could not do.
 */
export function withExtraPart(
  fields: HistoryBlock,
  earlier: HistoryBlock,
  part: ExtraPart,
): HistoryBlock {
  // Each part names the fields a writer changes together; a field left out stays left out.
  switch (part) {
    case "tags": {
      const { tags: _tags, ...rest } = fields;
      return earlier.tags === undefined ? rest : { ...rest, tags: earlier.tags };
    }
    case "layer": {
      const { layer: _layer, ...rest } = fields;
      return earlier.layer === undefined ? rest : { ...rest, layer: earlier.layer };
    }
    case "order":
      return { ...fields, z: earlier.z };
    case "flip": {
      const { flipX: _flipX, flipY: _flipY, ...rest } = fields;
      return {
        ...rest,
        ...(earlier.flipX === undefined ? {} : { flipX: earlier.flipX }),
        ...(earlier.flipY === undefined ? {} : { flipY: earlier.flipY }),
      };
    }
    case "folded": {
      const { folded: _folded, ...rest } = fields;
      return earlier.folded === undefined ? rest : { ...rest, folded: earlier.folded };
    }
    case "frameOptions": {
      const { clip: _clip, contentHidden: _hidden, ...rest } = fields;
      return {
        ...rest,
        ...(earlier.clip === undefined ? {} : { clip: earlier.clip }),
        ...(earlier.contentHidden === undefined ? {} : { contentHidden: earlier.contentHidden }),
      };
    }
    case "frameOrder": {
      const { frameOrder: _order, ...rest } = fields;
      return earlier.frameOrder === undefined ? rest : { ...rest, frameOrder: earlier.frameOrder };
    }
    case "target": {
      const { target: _target, ...rest } = fields;
      return earlier.target === undefined ? rest : { ...rest, target: earlier.target };
    }
    case "picture": {
      const { image: _image, ...rest } = fields;
      return earlier.image === undefined ? rest : { ...rest, image: earlier.image };
    }
  }
}

/**
 * The commands that put the tags of block `id` back as `target` carried them: a tag it carried and
 * no longer does goes on by name, one it carries now and did not comes off.
 */
function tagCalls(
  id: string,
  target: HistoryBlock,
  now: HistoryBlock,
  names: PartNames,
  from: number,
): CommandCall[] {
  const calls: CommandCall[] = [];
  const wanted = new Set(target.tags ?? []);
  const carried = new Set(now.tags ?? []);
  for (const tag of wanted) {
    if (carried.has(tag)) continue;
    const name = names.tagName(tag);
    if (name === null) names.leftOutTag(tag, from);
    else calls.push({ command: "board.block.tag", input: { ids: [id], name } });
  }
  for (const tag of carried) {
    const name = wanted.has(tag) ? null : names.tagName(tag);
    if (name !== null) calls.push({ command: "board.block.untag", input: { ids: [id], name } });
  }
  return calls;
}

/**
 * The command that puts block `id` back on the layer `target` was on, by the layer's name; none
 * when the board no longer has the layer or it is locked, which is named among those left out.
 */
function layerCalls(
  id: string,
  target: HistoryBlock,
  now: HistoryBlock,
  names: PartNames,
  from: number,
): CommandCall[] {
  if ((target.layer ?? null) === (now.layer ?? null)) return [];
  const layer = names.layer(target.layer);
  if (layer === null || layer.locked) {
    names.leftOutLayer(target.layer, from);
    return [];
  }
  return [{ command: "board.block.move_to_layer", input: { ids: [id], layer: layer.name } }];
}

/**
 * The commands that mirror block `id` as `target` was: one flip across each axis it differs on.
 */
function flipCalls(id: string, target: HistoryBlock, now: HistoryBlock): CommandCall[] {
  const calls: CommandCall[] = [];
  if ((target.flipX ?? false) !== (now.flipX ?? false)) {
    calls.push({ command: "board.block.flip", input: { ids: [id], axis: "horizontal" } });
  }
  if ((target.flipY ?? false) !== (now.flipY ?? false)) {
    calls.push({ command: "board.block.flip", input: { ids: [id], axis: "vertical" } });
  }
  return calls;
}

/**
 * The commands that show or hide, and clip or unclip, frame `id` as `target` was.
 */
function frameCalls(id: string, target: HistoryBlock, now: HistoryBlock): CommandCall[] {
  const calls: CommandCall[] = [];
  if (target.clip !== undefined && target.clip !== now.clip) {
    calls.push({ command: "board.frame.clip", input: { ids: [id], clip: target.clip } });
  }
  if (target.contentHidden !== undefined && target.contentHidden !== now.contentHidden) {
    calls.push({
      command: target.contentHidden ? "board.frame.hide" : "board.frame.show",
      input: { ids: [id] },
    });
  }
  return calls;
}

/**
 * The commands that turn the extra part `part` of block `id` from `now` back into `target`'s; none
 * when it already matches or cannot go back. A fold is not here: it goes back after the
 * connectors, which it follows: the plan runs a fold that goes back at the end (`PlanWriter`).
 */
export function extraPartCalls(
  id: string,
  part: ExtraPart,
  target: HistoryBlock,
  now: HistoryBlock,
  names: PartNames,
  from: number,
): CommandCall[] {
  // One command family per part, each built only when the part differs.
  switch (part) {
    case "tags":
      return tagCalls(id, target, now, names, from);
    case "layer":
      return layerCalls(id, target, now, names, from);
    case "order":
      return target.z === now.z ? [] : [{
        command: "board.block.restack",
        input: { blocks: [{ id, z: target.z === "" ? null : target.z }] },
      }];
    case "flip":
      return flipCalls(id, target, now);
    case "folded":
      return (target.folded === true) === (now.folded === true) ? [] : [{
        command: "board.block.fold",
        input: { ids: [id], folded: target.folded === true },
      }];
    case "frameOptions":
      return frameCalls(id, target, now);
    case "frameOrder":
      return (target.frameOrder ?? null) === (now.frameOrder ?? null) ? [] : [{
        command: "board.block.restack",
        input: { blocks: [{ id, frameOrder: target.frameOrder ?? null }] },
      }];
    case "target":
      return target.target === undefined || target.target === now.target ? [] : [{
        command: "board.link.retarget",
        input: { block: id, target: target.target },
      }];
    case "picture":
      return target.image === undefined ||
          JSON.stringify(target.image) === JSON.stringify(now.image)
        ? []
        : [{ command: "board.image.replace", input: { id, image: { ...target.image } } }];
  }
}
