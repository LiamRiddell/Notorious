/**
 * @module
 * Floating emoji (#984, ADR-0237): a person sends one emoji from a fixed set and it rises and
 * fades from their cursor on every other person's screen. It travels in presence as `floating`,
 * the emoji and a count that rises with each one sent, and is live only: nothing is written to
 * the board, the history or the vault. A receiver shows an emoji when a person's count changes,
 * the way it hears a summon, so a person who joins later sees none that were sent before.
 *
 * The set is fixed and its names are compared exactly, so a look-alike (a glyph, a skin tone, a
 * variation selector, a zero-width character, a letter from another script) is refused rather than
 * shown. Only people
 * send them: an agent has no pointer to rise from.
 */
import { type InferReadonly, number, object, oneOf } from "@notorious/validation";

/**
 * The emoji a person can send, by name, in the order the picker lists them and the number keys 1
 * to 8 send them. Presence carries the name, never the glyph: a name is plain ASCII, so no
 * look-alike can pass for one, and each screen draws the glyph itself (`FLOATING_GLYPHS`).
 */
export const FLOATING_EMOJI = Object.freeze(
  ["thumbs_up", "applause", "party", "laugh", "surprised", "thinking", "fire", "idea"] as const,
);

/**
 * One of the emoji a person can send, by name.
 */
export type FloatingEmoji = typeof FLOATING_EMOJI[number];

/**
 * The glyph each name is drawn as, written as code points (thumbs up, clapping hands, party
 * popper, face with tears of joy, face with open mouth, thinking face, fire, light bulb).
 */
export const FLOATING_GLYPHS: Readonly<Record<FloatingEmoji, string>> = Object.freeze({
  thumbs_up: "\u{1F44D}",
  applause: "\u{1F44F}",
  party: "\u{1F389}",
  laugh: "\u{1F602}",
  surprised: "\u{1F62E}",
  thinking: "\u{1F914}",
  fire: "\u{1F525}",
  idea: "\u{1F4A1}",
});

/**
 * Whether `value` is exactly the name of one of FLOATING_EMOJI. Anything else is false: the glyph
 * itself, text around a name, a different case, a value that is not text, and a name every
 * object inherits.
 */
export function isFloatingEmoji(value: unknown): value is FloatingEmoji {
  return typeof value === "string" && FLOATING_EMOJI.some((emoji) => emoji === value);
}

/**
 * The highest count presence carries; a writer past it starts again from 1, and a count that
 * changes in either direction is a new emoji.
 */
export const MAX_FLOATS = 1_000_000;

/**
 * The shortest time between two emoji from one person that are both sent, and both shown, in
 * milliseconds. The person's board holds the next one back, the server keeps the earlier one when
 * a writer sends sooner, and a receiver passes over one that comes sooner still.
 */
export const FLOAT_GAP_MS = 400;

/**
 * The most floating emoji one screen shows at once; a newer one waits for none and an older
 * one is dropped.
 */
export const MAX_FLOATING_SHOWN = 24;

/**
 * An emoji a person sent and how many they have sent on this board: the count is what tells a
 * receiver this is a new one, so the same emoji twice in a row still rises twice.
 */
export const FLOATING = object({
  emoji: oneOf(FLOATING_EMOJI),
  count: number({ min: 1, max: MAX_FLOATS, whole: true }),
});

/**
 * An emoji a person sent and the count it carries.
 */
export type Floating = InferReadonly<typeof FLOATING>;

/**
 * The count after `count`: one more, or 1 again past MAX_FLOATS or for anything that is not a
 * whole count from 0 up.
 */
export function nextFloatCount(count: number): number {
  return Number.isInteger(count) && count >= 0 && count < MAX_FLOATS ? count + 1 : 1;
}
