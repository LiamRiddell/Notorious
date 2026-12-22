/**
 * @module
 * What a person's run makes before it reaches the board's actor, for content (#1668, #1674,
 * ADR-0477): the new documents of commands that ask for their own (`resolveCreatedContent`), then
 * the copies of the pointed blocks a paste carries (`resolvePastedContent`). Each swaps or
 * rewrites the run's calls and vouches for the assets it made in the run's grants.
 */
import type { CommandCall } from "@notorious/protocol";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import {
  type CommandLookup,
  type CreateContentParts,
  resolveCreatedContent,
} from "./contentCreate.ts";
import {
  type PasteContentParts,
  type PastedContent,
  resolvePastedContent,
} from "./contentPaste.ts";

/**
 * The parts a run's content resolves with: a paste's, and the making of a new document.
 */
export type RunContentParts = PasteContentParts & CreateContentParts;

/**
 * Makes the new documents the run asks for, then copies the pointed blocks it pastes.
 */
export async function resolveRunContent(
  parts: RunContentParts,
  lookup: CommandLookup,
  board: string,
  commands: readonly CommandCall[],
  grants: readonly PointerGrant[],
): Promise<PastedContent> {
  const created = await resolveCreatedContent(parts, lookup, board, commands, grants);
  if (!created.ok) return created;
  return await resolvePastedContent(parts, board, created.commands, created.grants);
}
