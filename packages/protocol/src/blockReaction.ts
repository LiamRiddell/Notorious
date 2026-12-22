/**
 * @module
 * Reactions (#232, ADR-0184): a person or an agent answers a block with one emoji, and the block
 * shows how many reacted with each. A reaction is one reactor (a kind and a name, stamped by the
 * server from the session, never read from an edit) under one emoji on one block. A block holds
 * at most MAX_BLOCK_REACTIONS distinct emoji and each emoji at most MAX_REACTORS reactors; each
 * reactor adds or removes only their own.
 *
 * An emoji is exactly one emoji as a reader sees it: a pictograph with an optional skin tone or
 * presentation selector, a flag (two regional indicators or a tagged subdivision flag), a keycap,
 * or pictographs joined by zero-width joiners (a family, a profession). Plain letters, two emoji
 * side by side, combining marks stacked on an emoji and any text around one are all refused, so a
 * reaction can never carry a message or a script.
 */
import { type InferReadonly, list, object, refine, text } from "@notorious/validation";
import { LOCK_OWNER } from "./blockLock.ts";

/**
 * The most distinct emoji one block holds reactions under.
 */
export const MAX_BLOCK_REACTIONS = 20;

/**
 * The most reactors one emoji on one block lists. Past it the first in name order are kept,
 * so every replica shows the same ones.
 */
export const MAX_REACTORS = 100;

/**
 * The longest emoji, in UTF-16 units: a family with skin tones is 25, a tagged flag 14.
 */
export const MAX_REACTION_EMOJI = 32;

/**
 * One whole emoji and nothing else, as a reader sees it. The first branch is a keycap, the second
 * a flag from two regional indicators, the third a pictograph with an optional tone, selector and
 * subdivision tag sequence, then any number of joined pictographs.
 */
const SINGLE_EMOJI =
  /^(?:[0-9#*]️?⃣|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}[️\u{1F3FB}-\u{1F3FF}]?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:‍\p{Extended_Pictographic}[️\u{1F3FB}-\u{1F3FF}]?)*)$/u;

/**
 * Whether `value` is exactly one emoji (see the module comment). A value that is not text, an
 * empty one, one over MAX_REACTION_EMOJI units and a broken surrogate are all false.
 */
export function isReactionEmoji(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_REACTION_EMOJI) {
    return false;
  }
  return SINGLE_EMOJI.test(value);
}

/**
 * An emoji a reaction is made with: exactly one emoji.
 */
export const REACTION_EMOJI = refine(
  text({ min: 1, max: MAX_REACTION_EMOJI, description: "Exactly one emoji" }),
  isReactionEmoji,
  "must be exactly one emoji",
);

/**
 * Who reacted: a person or an agent and the name they wrote under, as a lock names its owner.
 */
export const REACTOR = LOCK_OWNER;

/**
 * Who reacted.
 */
export type Reactor = InferReadonly<typeof REACTOR>;

/**
 * One emoji on a block and the reactors who chose it.
 */
export const REACTION = object({
  emoji: REACTION_EMOJI,
  by: list(REACTOR, { min: 1, max: MAX_REACTORS }),
});

/**
 * One emoji on a block and the reactors who chose it.
 */
export type Reaction = InferReadonly<typeof REACTION>;

/**
 * A block's reactions as a read returns them: at most MAX_BLOCK_REACTIONS emoji, in code point
 * order, each with its reactors in kind and name order, so every replica reads the same list.
 */
export const BLOCK_REACTIONS = list(REACTION, { max: MAX_BLOCK_REACTIONS });

/**
 * Whether two reactors are the same person: the same kind and the same name.
 */
export function sameReactor(left: Reactor, right: Reactor): boolean {
  return left.kind === right.kind && left.name === right.name;
}

/**
 * The reactors of `reactions` under `emoji`, or none.
 */
export function reactorsOf(
  reactions: readonly Reaction[] | undefined,
  emoji: string,
): readonly Reactor[] {
  return reactions?.find((reaction) => reaction.emoji === emoji)?.by ?? [];
}

/**
 * Whether `reactor` reacted with `emoji` in `reactions`.
 */
export function hasReacted(
  reactions: readonly Reaction[] | undefined,
  emoji: string,
  reactor: Reactor,
): boolean {
  return reactorsOf(reactions, emoji).some((other) => sameReactor(other, reactor));
}

/**
 * What a hover on a reaction lists: the reactors' names joined by commas, an agent's marked
 * `(agent)`, at most `shown` of them (at least one) and then `and 3 more`.
 */
export function reactorsLabel(by: readonly Reactor[], shown = 10): string {
  const limit = Number.isFinite(shown) ? Math.max(1, Math.floor(shown)) : 10;
  const names = by.slice(0, limit).map((reactor) =>
    reactor.kind === "agent" ? `${reactor.name} (agent)` : reactor.name
  );
  const more = by.length - names.length;
  return more > 0 ? `${names.join(", ")} and ${more} more` : names.join(", ");
}
