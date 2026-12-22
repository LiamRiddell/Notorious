/**
 * @module
 * Reactions on the stories' in-memory board (#232, ADR-0184): `board.block.react` adds the
 * writer's own reaction with an emoji to a block, or takes it back, as the core does: exactly one
 * emoji, at most 20 distinct emoji on a block and 100 reactors under one, and a locked block takes
 * reactions all the same. The writer is the person (Sam) unless a draft names someone else.
 */
import type { SceneBlock } from "@notorious/canvas";
import {
  isReactionEmoji,
  MAX_BLOCK_REACTIONS,
  MAX_REACTORS,
  type Reaction,
} from "@notorious/protocol";

/**
 * The person on the harness's board, as presence names them.
 */
export const HARNESS_PERSON = "Sam";

/**
 * The parts of the stories' board draft a reaction reads and writes.
 */
export interface ReactionDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
  readonly writer?: string;
}

/**
 * Adds the writer's reaction `emoji` to block `id`, or takes it back with `on` false, or answers
 * why not.
 */
export function reactInDraft(
  draft: ReactionDraft,
  id: unknown,
  emoji: unknown,
  on: unknown,
): string | undefined {
  const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
  if (block === undefined) return "no such block";
  if (!isReactionEmoji(emoji)) return "emoji must be exactly one emoji";
  if (typeof on !== "boolean") return "not true or false";
  // Work out whether this writer already reacts with the emoji; nothing changes if so.
  const reactor = {
    kind: "person" as const,
    name: draft.writer ?? HARNESS_PERSON,
  };
  const reactions = block.reactions ?? [];
  const under = reactions.find((reaction) => reaction.emoji === emoji);
  const has = under?.by.some((other) => other.kind === reactor.kind && other.name === reactor.name);
  if (has === on) return undefined;
  // Adding is refused past the caps on emoji per block and reactors per emoji.
  if (on && under === undefined && reactions.length >= MAX_BLOCK_REACTIONS) {
    return "a block holds reactions under at most 20 emoji";
  }
  if (on && (under?.by.length ?? 0) >= MAX_REACTORS) {
    return "an emoji lists at most 100 reactors";
  }
  // Store the new list, or drop the field when no reaction is left.
  const next = changed(reactions, emoji, reactor, on);
  const { reactions: _old, ...rest } = block;
  draft.blocks.set(
    block.id,
    next.length === 0 ? rest : { ...rest, reactions: next },
  );
  draft.changedBlocks.add(block.id);
  return undefined;
}

/**
 * `reactions` with `reactor` added under `emoji` or taken away, emoji in string order, the
 * reactors under one in name order, and an emoji nobody holds left out.
 */
function changed(
  reactions: readonly Reaction[],
  emoji: string,
  reactor: { readonly kind: "person"; readonly name: string },
  on: boolean,
): Reaction[] {
  const others = reactions.filter((reaction) => reaction.emoji !== emoji);
  const before = reactions.find((reaction) => reaction.emoji === emoji)?.by ??
    [];
  const kept = before.filter((other) => other.kind !== reactor.kind || other.name !== reactor.name);
  const by = (on ? [...kept, reactor] : kept).toSorted((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  );
  const all = by.length === 0 ? others : [...others, { emoji, by }];
  return all.toSorted((left, right) => left.emoji < right.emoji ? -1 : 1);
}
