/**
 * @module
 * What Clear content empties on a block (rule N1 of the interaction model, ADR-0417): its body,
 * and a title that is part of its content (a note's heading, a sticky's title line), never a title
 * that names the block (a frame's name, a picture's caption). The command and the menu both ask
 * here, so the row shows exactly where the command would change something.
 */
import type { TitleRole } from "./definition.ts";
import { blockDefinition } from "./registry.ts";

/**
 * The title roles that are content, which Clear content empties.
 */
const CONTENT_TITLES: ReadonlySet<TitleRole> = new Set<TitleRole>(["heading", "optional-line"]);

/**
 * Which of a block's fields Clear content empties: its text when its kind has a body and it holds
 * any, and its title when the title is content and holds any. Nothing for a kind this build does
 * not know.
 */
export function clearedContent(
  block: { readonly kind: string; readonly text: string; readonly title: string },
): { readonly text: boolean; readonly title: boolean } {
  const fields = blockDefinition(block.kind)?.fields;
  if (fields === undefined) return { text: false, title: false };
  return {
    text: fields.body && block.text.length > 0,
    title: CONTENT_TITLES.has(fields.title) && block.title.length > 0,
  };
}

/**
 * Whether Clear content would change the block.
 */
export function hasClearableContent(
  block: { readonly kind: string; readonly text: string; readonly title: string },
): boolean {
  const cleared = clearedContent(block);
  return cleared.text || cleared.title;
}
