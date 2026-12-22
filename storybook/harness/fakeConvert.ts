/**
 * @module
 * `board.block.convert` in the story board (#173, ADR-0225), as the core applies it in outline:
 * every block named is checked first, so a block that is missing, locked in place or not a
 * sticky, a text block or a note refuses the whole change; each block then takes the new kind,
 * its default size about its middle, and a title the new kind has no row for goes into its text
 * as a first line. Style the new kind does not take leaves the block. The core's hidden field
 * that restores it on converting back is not modeled here: the core's own tests cover it.
 */
import type { SceneBlock } from "@notorious/canvas";
import {
  blockDefinition,
  CONVERTIBLE_KINDS,
  type ConvertibleKind,
  isConvertibleKind,
} from "@notorious/model/blocks";
import type { CommandDraft } from "./fakeBoard/commandDraft.ts";

/**
 * Rounds a length to two decimal places, as the core's plan does.
 */
function hundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The block as the kind `to`: its default size about the old middle, its title in its text when
 * the kind has none, and only the style fields the kind declares.
 */
function converted(block: SceneBlock, to: ConvertibleKind): SceneBlock {
  const definition = blockDefinition(to);
  const size = definition?.defaultSize ?? { w: block.w, h: block.h };
  const folded = definition?.fields.title === "none" && block.title !== "";
  const text = folded ? `${block.title}${block.text === "" ? "" : "\n"}${block.text}` : block.text;
  const style = Object.fromEntries(
    Object.entries(block.style).filter(([field]) => Object.hasOwn(definition?.style ?? {}, field)),
  );
  return {
    ...block,
    kind: to,
    title: folded ? "" : block.title,
    text,
    style,
    x: hundredths(block.x + block.w / 2 - size.w / 2),
    y: hundredths(block.y + block.h / 2 - size.h / 2),
    w: size.w,
    h: size.h,
  };
}

/**
 * Converts every block `ids` names to `kind`, or answers why the whole change is refused.
 */
export function convertInDraft(
  draft: CommandDraft,
  ids: unknown,
  kind: unknown,
): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "not ids";
  const target = CONVERTIBLE_KINDS.find((each) => each === kind);
  if (target === undefined) return "not a kind that converts";
  const blocks: SceneBlock[] = [];
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if (!isConvertibleKind(block.kind)) {
      return "not a sticky, a text block or a note";
    }
    if (block.locked) return "locked_block";
    blocks.push(block);
  }
  for (const block of blocks) {
    if (block.kind === target) continue;
    draft.blocks.set(block.id, converted(block, target));
    draft.changedBlocks.add(block.id);
  }
  return undefined;
}
