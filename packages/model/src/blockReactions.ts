/**
 * @module
 * How a block keeps its reactions (#232, ADR-0184). A reaction is one key on the block's own map,
 * `reaction.<kind>.<emoji>.<name>` set to true, so two people reacting to one sticky at once both
 * keep theirs, and a person taking theirs back touches no other key: no key is ever shared between
 * two reactors, and no list is rewritten. The key holds the reactor's kind (`person` or `agent`),
 * the emoji (which never holds a dot) and the name last (which may).
 *
 * A read is lenient the way a tag's is: a key whose kind, emoji or name is not valid, or whose
 * value is not true, reads as nothing, and what a merge stores past the limits (more than
 * MAX_BLOCK_REACTIONS emoji, more than MAX_REACTORS names under one emoji) reads as the first ones
 * in string and name order, so every replica shows the same reactions. Nothing read is ever
 * written back.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["block map: reaction.person.emoji.Ana = true"] --> SCAN["storedReactionsOf: valid keys, grouped"]
 *   SCAN --> ORDER["emoji in string order, reactors by kind and name"]
 *   ORDER --> LIMIT["first 20 emoji, first 100 reactors each"]
 *   LIMIT --> BLOCK_VIEW["block.reactions"]
 * ```
 */
import {
  isReactionEmoji,
  LOCK_OWNER,
  MAX_BLOCK_REACTIONS,
  MAX_REACTORS,
  type Reaction,
  type Reactor,
} from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * The prefix of a block's key for each reaction it holds.
 */
export const REACTION_KEY_PREFIX = "reaction.";

/**
 * A block's key for the reaction of `reactor` with `emoji`.
 */
export function reactionKey(reactor: Reactor, emoji: string): string {
  return `${REACTION_KEY_PREFIX}${reactor.kind}.${emoji}.${reactor.name}`;
}

/**
 * The emoji and reactor a block's key names, or undefined for a key that is not a valid reaction.
 */
export function parseReactionKey(
  key: string,
): { readonly emoji: string; readonly reactor: Reactor } | undefined {
  if (!key.startsWith(REACTION_KEY_PREFIX)) return undefined;
  const rest = key.slice(REACTION_KEY_PREFIX.length);
  const kindEnd = rest.indexOf(".");
  if (kindEnd < 0) return undefined;
  const kind = rest.slice(0, kindEnd);
  const afterKind = rest.slice(kindEnd + 1);
  const emojiEnd = afterKind.indexOf(".");
  if (emojiEnd < 0) return undefined;
  const emoji = afterKind.slice(0, emojiEnd);
  const reactor = check(LOCK_OWNER, { kind, name: afterKind.slice(emojiEnd + 1) });
  // A reaction by nobody is no reaction: a name has at least one character.
  if (!reactor.ok || reactor.value.name === "" || !isReactionEmoji(emoji)) {
    return undefined;
  }
  return { emoji, reactor: reactor.value };
}

/**
 * Two reactors in the order every replica lists them: by kind, then by name.
 */
function byReactor(left: Reactor, right: Reactor): number {
  if (left.kind !== right.kind) return left.kind < right.kind ? -1 : 1;
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
}

/**
 * Every valid reaction a block's stored value holds: grouped by emoji, in string order, each
 * emoji's reactors in kind and name order, and no more than the limits allow (see the module
 * comment). Empty for a value that is not an object. The value is read key by key, so a key such
 * as `reaction.person.x.__proto__` stays an ordinary key.
 */
export function storedReactionsOf(value: unknown): Reaction[] {
  if (typeof value !== "object" || value === null) return [];
  const grouped = new Map<string, Reactor[]>();
  for (const key of Object.keys(value)) {
    if (!key.startsWith(REACTION_KEY_PREFIX) || Reflect.get(value, key) !== true) continue;
    const parsed = parseReactionKey(key);
    if (parsed === undefined) continue;
    const reactors = grouped.get(parsed.emoji) ?? [];
    reactors.push(parsed.reactor);
    grouped.set(parsed.emoji, reactors);
  }
  if (grouped.size === 0) return [];
  return [...grouped]
    .toSorted(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .slice(0, MAX_BLOCK_REACTIONS)
    .map(([emoji, reactors]) => ({
      emoji,
      by: reactors.toSorted(byReactor).slice(0, MAX_REACTORS),
    }));
}

/**
 * A block with the reactions its stored value holds (`storedReactionsOf`), the field left out
 * when it holds none: how the board reads a block.
 */
export function withReactions<Shape extends { readonly reactions?: readonly Reaction[] }>(
  block: Shape,
  stored: unknown,
): Shape {
  const reactions = storedReactionsOf(stored);
  return reactions.length === 0 ? block : { ...block, reactions };
}

/**
 * The reactions a file or a message says a block held (an exported node's `notoriousReactions`,
 * #894): read leniently, so a file another tool wrote or edited by hand loses only the entry it
 * got wrong. An entry needs a valid emoji and a list of reactors; a reactor needs a kind and a
 * name; the same emoji or reactor twice reads once; and no more than MAX_BLOCK_REACTIONS emoji and
 * MAX_REACTORS reactors under one are kept. The entries are read field by field from their own
 * properties, so a name such as `__proto__` or `constructor` is an ordinary one. What a board does
 * with the result is its own business: nothing read here is a reaction until the board writes it.
 */
export function readReactions(value: unknown): Reaction[] {
  if (!Array.isArray(value)) return [];
  // Entries are grouped by emoji, each emoji's reactors by kind and name, so a repeat reads once.
  const grouped = new Map<string, Map<string, Reactor>>();
  for (const entry of value) {
    const emoji = ownString(entry, "emoji");
    if (grouped.size >= MAX_BLOCK_REACTIONS && !grouped.has(emoji)) continue;
    const by = typeof entry === "object" && entry !== null && Object.hasOwn(entry, "by")
      ? Reflect.get(entry, "by")
      : undefined;
    if (!isReactionEmoji(emoji) || !Array.isArray(by)) continue;
    const reactors = grouped.get(emoji) ?? new Map<string, Reactor>();
    for (const candidate of by) {
      if (reactors.size >= MAX_REACTORS) break;
      const reactor = check(LOCK_OWNER, {
        kind: ownString(candidate, "kind"),
        name: ownString(candidate, "name"),
      });
      if (!reactor.ok || reactor.value.name === "") continue;
      reactors.set(`${reactor.value.kind}.${reactor.value.name}`, reactor.value);
    }
    if (reactors.size > 0) grouped.set(emoji, reactors);
  }
  return [...grouped]
    .toSorted(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([emoji, reactors]) => ({ emoji, by: [...reactors.values()].toSorted(byReactor) }));
}

/**
 * The string a value holds in its own property `name`, or "" for anything else.
 */
function ownString(value: unknown, name: string): string {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, name)) return "";
  const field = Reflect.get(value, name);
  return typeof field === "string" ? field : "";
}
