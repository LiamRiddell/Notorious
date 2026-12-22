/**
 * @module
 * The wording rules of a variation row (ADR-0646): a title that names the visible change in a few
 * words, one short line of reason, and the key that tells two variations apart. They are pure and
 * hold no state; the judge in `variations.ts` applies them to a new reply and the stored rounds read
 * back through `reasonLine`.
 */

/**
 * The words a title may hold: it names the visible change, as "Quiet outline" does.
 */
export const TITLE_WORDS = { min: 2, max: 4 } as const;

/**
 * The longest one line reason of a variation, in characters: the row of the panel shows it whole.
 */
export const REASON_LENGTH = 90;

/**
 * A value for a message: cut short and with every control character dropped.
 */
export function shown(value: string): string {
  return value.replace(/[^\x20-\x7e]/g, "?").slice(0, 40);
}

/**
 * Words a title may not be made of alone: they name no visible change.
 */
const VAGUE_TITLE_WORDS: ReadonlySet<string> = new Set([
  "round",
  "variation",
  "option",
  "version",
  "design",
  "look",
  "style",
  "alternative",
  "take",
  "new",
  "variant",
  "original",
]);

/**
 * The number of words in `text`, a word being a run of letters or digits.
 */
export function wordCount(words: string): number {
  return words.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)?.length ?? 0;
}

/**
 * Why a new reply's title or one line reason is refused, or null when both are right: the title
 * names the visible change in 2 to 4 words and is never a vague word ("Round", "Option B"), and the
 * reason is one sentence of at most `REASON_LENGTH` characters. The refusal is the plain
 * clause that finishes "Variation 2 was left out: it ...", kept apart from the log's detail.
 */
export function wordingRefusal(
  proposed: { readonly title: string; readonly reason?: string | undefined },
): string | null {
  const title = proposed.title.trim();
  const { min, max } = TITLE_WORDS;
  const count = wordCount(title);
  if (count < min || count > max) {
    return `title "${shown(title)}" must name the visible change in ${min} to ${max} words`;
  }
  const tokens = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (tokens.every((token) => VAGUE_TITLE_WORDS.has(token) || /^[a-z0-9]$/.test(token))) {
    return `title "${shown(title)}" is a vague word, not a visible change`;
  }
  const reason = (proposed.reason ?? "").trim();
  if (reason === "") return "reason is missing: one sentence for the row";
  if (reason.length > REASON_LENGTH) {
    return `reason is longer than ${REASON_LENGTH} characters`;
  }
  if (/[.!?]\s+\S/.test(reason)) return "reason must be one sentence";
  return null;
}

/**
 * The key two variations share when they would look the same: their rules (selectors and
 * declarations, in any order) and their props, in any order.
 */
export function variationKey(
  variation: {
    readonly rules: readonly {
      readonly selector: string;
      readonly declarations: readonly { readonly property: string; readonly value: string }[];
    }[];
    readonly props: readonly {
      readonly component: string;
      readonly prop: string;
      readonly value: string;
    }[];
  },
): string {
  const rules = variation.rules.map((rule) =>
    `${rule.selector.trim()}{${
      rule.declarations.map((declaration) =>
        `${declaration.property}:${declaration.value.trim().split(/\s+/).join(" ")}`
      ).sort().join(";")
    }}`
  ).sort();
  const props = variation.props.map((prop) => `${prop.component}.${prop.prop}=${prop.value}`)
    .sort();
  return JSON.stringify([rules, props]);
}

/**
 * The properties that are spacing, shadow or scale steps: a variation that differs from another only
 * in these is the same look at another size.
 */
const SOFT_PROPERTY =
  /^(padding|margin|gap|row-gap|column-gap|box-shadow|text-shadow|font-size|width|height|min-width|min-height|max-width|max-height)(-|$)/;

/**
 * The properties that make a look a different look: its color family (text, fill, border and
 * outline colors) and its shape (radius and the border itself).
 */
const IDENTITY_PROPERTY = /color|^background|^fill|^stroke|^border|radius|^outline/;

/**
 * The props that are a scale change, not a different look: `size`.
 */
const SCALE_PROPS: ReadonlySet<string> = new Set(["size"]);

/**
 * The key two variations share when they differ only in scale: the same props apart from `size`,
 * and rules that differ only in spacing, shadow or size steps. It is `variationKey` with every
 * such declaration and the `size` prop left out, and the rules left with nothing dropped.
 */
export function lookKey(
  variation: Parameters<typeof variationKey>[0],
): string {
  return variationKey({
    props: variation.props.filter((each) => !SCALE_PROPS.has(each.prop)),
    rules: variation.rules
      .map((rule) => ({
        selector: rule.selector,
        declarations: rule.declarations.filter((each) => !SOFT_PROPERTY.test(each.property)),
      }))
      .filter((rule) => rule.declarations.length > 0),
  });
}

/**
 * What makes a variation a different look from variation A: its props apart from `size` (the
 * variant, the tone), the declarations that set a color or the shape, and any rule on a part of the
 * element other than the element itself (structure). Two variations with the same identity differ
 * only in size, spacing, shadow or type.
 */
export function identityKey(
  variation: Parameters<typeof variationKey>[0],
): string {
  return variationKey({
    props: variation.props.filter((each) => !SCALE_PROPS.has(each.prop)),
    rules: variation.rules
      .map((rule) => ({
        selector: rule.selector,
        declarations: rule.declarations.filter((each) => IDENTITY_PROPERTY.test(each.property)),
      }))
      .filter((rule) => rule.declarations.length > 0 || rule.selector.trim() !== "&"),
  });
}

/**
 * The one line reason of a variation as the row shows it: the reason the agent gave, else the first
 * sentence of `why` (a round stored before the reason existed), cut at a word to the limit.
 */
export function reasonLine(
  variation: { readonly reason?: string | undefined; readonly rationale: { readonly why: string } },
): string {
  const given = (variation.reason ?? "").trim();
  const base = given !== ""
    ? given
    : (/^.*?[.!?](?=\s|$)/.exec(variation.rationale.why.trim())?.[0] ??
      variation.rationale.why.trim());
  if (base.length <= REASON_LENGTH) return base;
  const cut = base.slice(0, REASON_LENGTH - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[ .,:;]+$/, "")}\u2026`;
}

/**
 * The refusal of a variation that sets the same props as an earlier one and differs from it only in
 * spacing or shadow steps.
 */
export const LOOKS_SAME = {
  ok: false as const,
  reason: "repeats an earlier variation: only spacing, shadow or size steps differ",
};

/**
 * The refusal of a variation that does not change the variant, the tone, the color family or the
 * shape from variation A.
 */
export const SAME_IDENTITY = {
  ok: false as const,
  reason: "repeats variation A: no change of variant, tone, color or shape",
};

/**
 * The refusal of a variation whose rules and props equal an earlier one's.
 */
export const REPEATED = {
  ok: false as const,
  reason: "repeats an earlier variation: the same rules and props",
};

/**
 * The kit props an element can preview now: each `data-<name>` look attribute it carries, as the
 * camel case prop name ("data-icon-size" is "iconSize"). The page shows a prop by writing that
 * attribute, so these are the only props whose change can be seen on the element.
 */
export function previewableProps(attributes: Readonly<Record<string, string>>): string[] {
  const names: string[] = [];
  for (const name of Object.keys(attributes)) {
    const match = /^data-([a-z]+(?:-[a-z]+)*)$/.exec(name);
    const prop = match?.[1];
    if (prop === undefined || KIT_STATE_ATTRIBUTES.has(prop)) continue;
    names.push(prop.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()));
  }
  return names;
}

/**
 * Data attributes that say what an element is or is doing, not a look the kit lets a prop change.
 */
const KIT_STATE_ATTRIBUTES: ReadonlySet<string> = new Set([
  "slot",
  "state",
  "region",
  "testid",
  "component",
]);

/**
 * What the judge remembers of a round's variations to spot a repeat: the exact keys, the scale
 * keys, and the identity of variation A (the first one kept).
 */
export interface RepeatMemory {
  readonly exact: Set<string>;
  readonly looks: Set<string>;
  first: string | null;
}

/**
 * An empty memory, for a new round.
 */
export function newRepeatMemory(): RepeatMemory {
  return { exact: new Set(), looks: new Set(), first: null };
}

/**
 * True when every declaration sets a custom property (a token), as a canvas block's variation does.
 */
function onlyTokens(variation: Parameters<typeof variationKey>[0]): boolean {
  const declarations = variation.rules.flatMap((rule) => rule.declarations);
  return declarations.length > 0 && declarations.every((each) => each.property.startsWith("--"));
}

/**
 * The refusal of a variation that repeats an earlier one, or null: the same rules and props, no
 * change of variant, tone, color or shape from A, or the same look at another size.
 */
export function repeatRefusal(
  proposed: Parameters<typeof variationKey>[0],
  memory: RepeatMemory,
): typeof REPEATED | typeof SAME_IDENTITY | typeof LOOKS_SAME | null {
  if (memory.exact.has(variationKey(proposed))) return REPEATED;
  // A block drawn on the canvas is made of token values (custom properties), which the identity
  // and size rules, written for page properties, cannot read: only an exact repeat counts.
  if (onlyTokens(proposed)) return null;
  if (memory.first !== null && identityKey(proposed) === memory.first) return SAME_IDENTITY;
  return memory.looks.has(lookKey(proposed)) ? LOOKS_SAME : null;
}

/**
 * Remembers a judged variation; `kept` is true when it is shown, and the first one kept is A.
 */
export function rememberVariation(
  proposed: Parameters<typeof variationKey>[0],
  memory: RepeatMemory,
  kept: boolean,
): void {
  memory.exact.add(variationKey(proposed));
  memory.looks.add(lookKey(proposed));
  if (kept) memory.first ??= identityKey(proposed);
}

/**
 * Why a variation's props cannot be seen on the element, or null when each can: a prop the element
 * carries no look attribute for changes nothing the owner can see, so its row would look like the
 * original. The reason is the plain clause that finishes "it ...".
 */
export function unpreviewableReason(
  props: readonly { readonly component: string; readonly prop: string }[],
  previewable: readonly string[],
): string | null {
  const blocked = props.find((use) => !previewable.includes(use.prop));
  if (blocked === undefined) return null;
  return `previews: ${shown(blocked.component)} ${
    shown(blocked.prop)
  } cannot be seen on this element`;
}

/**
 * A technical reason a variation was refused, as the plain clause that finishes "Variation 2 was
 * left out: it ...". The detail stays in the log.
 */
export function plainClause(detail: string): string {
  if (/too many parts/.test(detail)) return "gave a value made of too many parts";
  if (/is a \w+ token, not for/.test(detail)) return "used a token on a property it does not suit";
  if (/would hide|focus ring|outline is|shadow can be/.test(detail)) {
    return "hid the element or its focus ring";
  }
  if (/^canvas block/.test(detail)) {
    return "styled a canvas block with something other than its tokens";
  }
  if (/is not a kit component/.test(detail)) return "named a component the kit does not have";
  if (/changes nothing/.test(detail)) return "changed nothing";
  if (/^title|^reason/.test(detail)) return "had a title or reason that does not follow the rules";
  if (/^repeats variation A/.test(detail)) {
    return "changed only the size, spacing or shadow from variation A, not the variant, tone, color or shape";
  }
  if (/only spacing, shadow or size/.test(detail)) {
    return "looked like an earlier variation at another size, with only spacing, shadow or size changed";
  }
  if (/^repeats/.test(detail)) return "repeated another variation";
  if (/^previews/.test(detail)) return "used a prop that cannot be seen on this element";
  if (/^selector|^state /.test(detail)) return "used a selector the preview cannot place";
  if (/^property /.test(detail)) return "set a property the preview does not allow";
  if (/^value /.test(detail)) return "used a value that is not a kit token";
  return "used something the kit does not allow";
}
