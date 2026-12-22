/**
 * @module
 * The fake board's frame options (ADR-0090, #179), as the core plans them: `board.frame.preset`
 * sets a frame's preset and resizes it from its top left corner (custom keeps its size),
 * `board.frame.hide` and `.show` set whether it hides its contents, and `board.frame.fit` moves
 * and resizes it to its direct children with the core's own plan, the children left where they
 * are. `board.frame.reorder` moves frames before or after another of their level and
 * `board.frame.organize` takes every frame's place away (#139), the level's frames given fresh
 * keys in their new order. A block that is no frame, or an input out of shape, is refused, never
 * thrown.
 */
import type { SceneBlock } from "@notorious/canvas";
import { CommandError } from "@notorious/commands";
import { planFit } from "@notorious/plugin-frames/commands";
import {
  blockDefinition,
  FRAME_PRESET_SIZES,
  FRAME_PRESETS,
  type FramePreset,
  inFrameOrder,
  keepsPreset,
  keysBetween,
} from "@notorious/model/blocks";

/**
 * The blocks a command changes, read and written by id.
 */
export interface FrameDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
}

/**
 * Each preset by its name, so a prototype word or a look-alike is no preset.
 */
const PRESETS: ReadonlyMap<string, FramePreset> = new Map(
  FRAME_PRESETS.map((preset): [string, FramePreset] => [preset, preset]),
);

/**
 * Whether a block is a frame.
 */
function isFrame(block: SceneBlock | undefined): block is SceneBlock {
  return block !== undefined &&
    blockDefinition(block.kind)?.canContain === true;
}

/**
 * Sets `block` on the draft, marking it changed.
 */
function put(draft: FrameDraft, block: SceneBlock): void {
  draft.blocks.set(block.id, block);
  draft.changedBlocks.add(block.id);
}

/**
 * The frames `ids` names, or why not.
 */
function framesOf(draft: FrameDraft, ids: unknown): SceneBlock[] | string {
  if (!Array.isArray(ids) || ids.length === 0) return "not ids";
  const frames: SceneBlock[] = [];
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if (!isFrame(block)) return "bad_block";
    frames.push(block);
  }
  return frames;
}

/**
 * Hides or shows the content of the frames `ids` names: undefined when applied, why not when
 * refused.
 */
function contentHiddenInDraft(
  draft: FrameDraft,
  ids: unknown,
  contentHidden: boolean,
): string | undefined {
  const frames = framesOf(draft, ids);
  if (typeof frames === "string") return frames;
  for (const frame of frames) {
    if (frame.contentHidden !== contentHidden) {
      put(draft, { ...frame, contentHidden });
    }
  }
  return undefined;
}

/**
 * Turns clipping on or off for the frames `ids` names: undefined when applied, why not when
 * refused.
 */
function clipInDraft(
  draft: FrameDraft,
  ids: unknown,
  clip: unknown,
): string | undefined {
  const frames = framesOf(draft, ids);
  if (typeof frames === "string") return frames;
  if (typeof clip !== "boolean") return "not true or false";
  for (const frame of frames) {
    if ((frame.clip === true) !== clip) put(draft, { ...frame, clip });
  }
  return undefined;
}

/**
 * Runs one frame command on the draft: undefined when it is applied, why not when refused, or
 * null for a command that is not a frame option.
 */
export function frameInDraft(
  draft: FrameDraft,
  command: string,
  input: Readonly<Record<string, unknown>>,
): string | undefined | null {
  switch (command) {
    case "board.frame.preset":
      return presetInDraft(draft, input["id"], input["preset"]);
    case "board.frame.hide":
    case "board.frame.show":
      return contentHiddenInDraft(draft, input["ids"], command === "board.frame.hide");
    // Clipping changes only how the canvas draws what a frame holds (#134).
    case "board.frame.clip":
      return clipInDraft(draft, input["ids"], input["clip"]);
    case "board.frame.fit":
      return fitInDraft(draft, input["ids"]);
    case "board.frame.reorder":
      return reorderInDraft(
        draft,
        input["ids"],
        input["frame"],
        input["place"],
      );
    case "board.frame.organize":
      for (const block of draft.blocks.values()) {
        if (!isFrame(block) || block.frameOrder === undefined) continue;
        const { frameOrder: _key, ...rest } = block;
        put(draft, rest);
      }
      return undefined;
    default:
      return null;
  }
}

/**
 * Sets a frame's preset, resizing it from its top left corner unless it is custom.
 */
function presetInDraft(
  draft: FrameDraft,
  id: unknown,
  name: unknown,
): string | undefined {
  const frame = typeof id === "string" ? draft.blocks.get(id) : undefined;
  if (frame === undefined) return "no such block";
  if (!isFrame(frame)) return "bad_block";
  const preset = typeof name === "string" ? PRESETS.get(name) : undefined;
  if (preset === undefined) return "not a preset";
  const size = preset === "custom" ? { w: frame.w, h: frame.h } : FRAME_PRESET_SIZES[preset];
  put(draft, { ...frame, preset, w: size.w, h: size.h });
  return undefined;
}

/**
 * Fits frames to their direct children with the core's plan, each move and resize applied in
 * turn; a resize out of a preset's proportions makes the frame custom, as the core does.
 */
function fitInDraft(draft: FrameDraft, ids: unknown): string | undefined {
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
    return "not ids";
  }
  // The core's own plan over the draft's blocks, its refusal answered by its code.
  let operations;
  try {
    operations = planFit(ids, {
      block: (id) => draft.blocks.get(id),
      childrenOf: (id) =>
        [...draft.blocks.values()].flatMap((block) => block.parent === id ? [block.id] : []),
    });
  } catch (error) {
    if (error instanceof CommandError) return error.code;
    throw error;
  }
  // Each frame's move, then its resize, as the board applies them.
  for (const operation of operations) {
    if (operation.action !== "move" && operation.action !== "resize") {
      return "not a fit";
    }
    const frame = draft.blocks.get(operation.id);
    if (frame === undefined) return "no such block";
    if (operation.action === "move") {
      put(draft, { ...frame, x: operation.x, y: operation.y });
      continue;
    }
    const kept = frame.preset === undefined ||
      keepsPreset(frame.preset, operation.w, operation.h);
    put(draft, {
      ...frame,
      w: operation.w,
      h: operation.h,
      ...(kept ? {} : { preset: "custom" as const }),
    });
  }
  return undefined;
}

/**
 * The frame a frame is ordered within: the frame around it, or null for the board.
 */
function levelOf(draft: FrameDraft, frame: SceneBlock): string | null {
  const parent = frame.parent === null ? undefined : draft.blocks.get(frame.parent);
  return isFrame(parent) ? parent.id : null;
}

/**
 * Moves frames `ids` before or after `beside`, in the order given, giving the frames of their
 * level fresh keys in the new order; refused for another level or the frame itself.
 */
function reorderInDraft(
  draft: FrameDraft,
  ids: unknown,
  beside: unknown,
  place: unknown,
): string | undefined {
  const moved = framesOf(draft, ids);
  if (typeof moved === "string") return moved;
  const target = typeof beside === "string" ? draft.blocks.get(beside) : undefined;
  if (target === undefined) return "no such block";
  if (!isFrame(target)) return "bad_block";
  if (place !== "before" && place !== "after") return "not a place";
  const level = levelOf(draft, target);
  if (
    moved.some((frame) => frame.id === target.id || levelOf(draft, frame) !== level)
  ) {
    return "invalid";
  }
  const movedIds = new Set(moved.map((frame) => frame.id));
  const rest = inFrameOrder(
    [...draft.blocks.values()].filter((block) =>
      isFrame(block) && levelOf(draft, block) === level &&
      !movedIds.has(block.id)
    ),
  );
  // The level without the moved frames, the moved ones put beside the target, then every frame
  // of the level keyed again in that order.
  const at = rest.findIndex((frame) => frame.id === target.id) +
    (place === "after" ? 1 : 0);
  const order = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
  const keys = keysBetween(null, null, order.length) ?? [];
  order.forEach((frame, index) => {
    const key = keys[index];
    if (key !== undefined && frame.frameOrder !== key) {
      put(draft, { ...frame, frameOrder: key });
    }
  });
  return undefined;
}
