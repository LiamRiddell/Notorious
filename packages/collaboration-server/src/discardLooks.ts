/**
 * @module
 * How a block's look (its style), its turn and its link are put back when a thread's work is taken
 * off a board (ADR-0055): the style as one patch of the fields that differ, the turn and the link
 * as the commands a person would run. Split from `threadDiscard.ts`, which decides what goes back.
 */
import type { HistoryBlock } from "@notorious/model";
import { type CommandCall, STYLE_FIELDS } from "@notorious/protocol";

/**
 * The style patch that turns style `now` into style `target`: each field the two differ in, at
 * the target's value or null (reset to the kind's default) when the target has none; null when
 * the two styles are the same. Only the fields the style command takes are looked at.
 */
export function stylePatch(
  target: HistoryBlock["style"],
  now: HistoryBlock["style"],
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  for (const field of STYLE_FIELDS) {
    const wanted: unknown = Reflect.get(target, field) ?? null;
    if (wanted !== (Reflect.get(now, field) ?? null)) patch[field] = wanted;
  }
  return Object.keys(patch).length === 0 ? null : patch;
}

/**
 * The commands that turn the style, the angle or the link of block `id` from `now` back into
 * `target`'s; none when it already matches.
 */
export function lookCalls(
  id: string,
  aspect: "style" | "rotation" | "link",
  target: HistoryBlock,
  now: HistoryBlock,
): CommandCall[] {
  if (aspect === "style") {
    const patch = stylePatch(target.style, now.style);
    return patch === null ? [] : [{ command: "board.block.style", input: { ids: [id], patch } }];
  }
  if (aspect === "rotation") {
    const rotation = target.rotation ?? 0;
    return rotation === (now.rotation ?? 0)
      ? []
      : [{ command: "board.block.rotate", input: { ids: [id], rotation } }];
  }
  const href = target.href ?? null;
  return href === (now.href ?? null)
    ? []
    : [{ command: "board.block.link", input: { ids: [id], href } }];
}
