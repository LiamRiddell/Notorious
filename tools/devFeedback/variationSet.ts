/**
 * @module
 * What the server tells the page about a thread's variations (ADR-0639): the labels of every
 * variation of every round, one variation as the page reads it with the stylesheet built for its
 * scope, and the set of a thread's rounds. Built from the stored rounds in `variations.ts`, each
 * variation judged against the kit again, so nothing a file holds is served unchecked.
 */
import { type Infer, list, number, object, oneOf, optional, text } from "@notorious/validation";
import { reasonLine } from "./variationWording.ts";
import {
  judgeVariation,
  propSchema,
  rationaleSchema,
  scopeValue,
  type StoredRound,
  TOKEN_NAME,
  VARIATION_LIMITS,
  variationCss,
  type VariationKit,
} from "./variations.ts";

/**
 * `label` made different from every label in `used` by adding a prime for each earlier use (a
 * second round made from B names its variations B1′, B2′), and remembers it.
 */
function unique(label: string, used: Set<string>): string {
  let candidate = label;
  while (used.has(candidate)) candidate += "\u2032";
  used.add(candidate);
  return candidate;
}

/**
 * The labels of every variation of every round, in order. The first round is A, B, C. A round that
 * revises a variation is named after it: the round made from B holds B1, B2, B3, and the round made
 * from B2 holds B21, B22; a round made from the original holds O1, O2. A label an earlier round already holds gets a prime (B1′), so no two
 * variations of a thread share one. A round cut short of its base
 * (a hand edited file) falls back to the letters.
 */
export function roundLabels(
  rounds: readonly Pick<StoredRound, "round" | "from" | "fromRound" | "variations">[],
): string[][] {
  const labels: string[][] = [];
  const used = new Set<string>();
  for (const [index, round] of rounds.entries()) {
    const baseRound = (round.fromRound ?? round.round - 1) - 1;
    const base = round.from === undefined || index === 0
      ? null
      : round.from === 0
      ? "O"
      : labels[baseRound]?.[round.from - 1] ?? null;
    labels.push(
      round.variations.map((_, place) => {
        const plain = base === null
          ? String.fromCharCode(65 + Math.min(place, 25))
          : `${base}${place + 1}`;
        return unique(plain, used);
      }),
    );
  }
  return labels;
}

/**
 * One variation as the page reads it: the card's words and the stylesheet for its scope.
 */
export const shownVariationSchema = object({
  label: text({ min: 1, max: 24 }),
  scope: text({ min: 10, max: 80 }),
  title: text({ min: 1, max: VARIATION_LIMITS.title }),
  reason: text({ max: VARIATION_LIMITS.summary }),
  rationale: rationaleSchema,
  tokens: list(text({ max: 80, pattern: TOKEN_NAME }), { max: 40 }),
  props: list(propSchema, { max: VARIATION_LIMITS.props }),
  css: text({ max: VARIATION_LIMITS.stylesheet }),
});

/**
 * One variation as the page reads it.
 */
export type ShownVariation = Infer<typeof shownVariationSchema>;

/**
 * The states a thread's variations are in, as the page sees them.
 */
export const VARIATION_PHASES = [
  "none",
  "generating",
  "ready",
  "refused",
  "picked",
  "applied",
  "discarded",
] as const;

/**
 * One round as the card lists it: its number, the note that made it and what it was made from.
 */
export const roundSummarySchema = object({
  round: number({ min: 1, max: VARIATION_LIMITS.rounds, whole: true }),
  note: optional(text({ max: VARIATION_LIMITS.note })),
  fromLabel: optional(text({ max: 24 })),
  count: number({ min: 0, max: VARIATION_LIMITS.variations, whole: true }),
});

/**
 * What the server tells the page about a thread's variations.
 */
export const variationSetSchema = object({
  phase: oneOf(VARIATION_PHASES),
  round: number({ min: 0, max: VARIATION_LIMITS.rounds, whole: true }),
  reason: optional(text({ max: VARIATION_LIMITS.note * 2 })),
  note: optional(text({ max: VARIATION_LIMITS.note })),
  from: optional(number({ min: 0, max: VARIATION_LIMITS.variations, whole: true })),
  fromLabel: optional(text({ max: 24 })),
  /**
   * The newest round, which `round` is when the page asked for no other.
   */
  latest: number({ min: 0, max: VARIATION_LIMITS.rounds, whole: true }),
  /**
   * Every round the thread holds, oldest first, so the card can show an earlier one again.
   */
  rounds: list(roundSummarySchema, { max: VARIATION_LIMITS.rounds }),
  picked: optional(number({ min: 1, max: VARIATION_LIMITS.variations, whole: true })),
  /**
   * The variations a round that is still being written has yet to bring (0 when every row is in and
   * the rationales are still arriving); absent when the round is whole. The rows that have arrived
   * can be worn and picked.
   */
  arriving: optional(number({ min: 0, max: VARIATION_LIMITS.variations, whole: true })),
  variations: list(shownVariationSchema, { max: VARIATION_LIMITS.variations }),
  refused: list(text({ max: VARIATION_LIMITS.note }), { max: VARIATION_LIMITS.variations }),
});

/**
 * The page's reading of a thread's variations.
 */
export type VariationSet = Infer<typeof variationSetSchema>;

/**
 * Builds what the page reads from a stored round: each variation judged again against the kit (a
 * hand edited file is refused as an agent's reply is), its scope and its stylesheet. A variation
 * that no longer passes is left out, and the stylesheet is cut when it would pass its cap.
 */
export function shownVariations(
  threadId: string,
  round: StoredRound,
  kit: VariationKit,
  labels: readonly string[] = [],
): ShownVariation[] {
  const listed: ShownVariation[] = [];
  let used = 0;
  // Each stored variation is judged again, leniently: a round saved before the wording rules still shows.
  for (const [index, proposed] of round.variations.entries()) {
    const judged = judgeVariation(proposed, kit);
    if (!judged.ok) continue;
    const scope = scopeValue(threadId, round.round, index + 1);
    const css = variationCss(judged.variation, scope);
    used += css.length;
    if (used > VARIATION_LIMITS.stylesheet) break;
    const { title, rationale, tokens, props } = judged.variation;
    const reason = reasonLine(judged.variation);
    const label = labels[index] ?? String.fromCharCode(65 + Math.min(index, 25));
    listed.push({
      label,
      scope,
      title,
      reason,
      rationale,
      tokens: [...tokens],
      props: [...props],
      css,
    });
  }
  return listed;
}
