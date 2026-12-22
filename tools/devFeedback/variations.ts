/**
 * @module
 * Design mode's variations (ADR-0639): what the agent may propose for one element, and the checks
 * that turn a proposal into a stylesheet the page can wear. The agent never writes CSS text. It
 * answers strict JSON, each variation a list of rules (a selector made only of the element and the
 * tags and classes below it, and declarations) and the kit component props the change would use.
 * This module reads that JSON through a schema, judges every selector, property and value against
 * a short grammar, and builds the stylesheet itself, so nothing the agent wrote reaches a page
 * unchecked. Everything here is pure, so the server, the dev loop and the page share one reading.
 *
 * ```mermaid
 * flowchart LR
 *   Reply[Agent reply text] --> Json[One JSON object]
 *   Json --> Schema[Schema: sizes, names]
 *   Schema --> Judge{Selector, property, value}
 *   Judge -->|kit tokens and layout words only| Sheet[Stylesheet scoped to data-nv]
 *   Judge -->|anything else| Refused[Variation refused with its reason]
 * ```
 */
import { canvasTokenFamily } from "./canvasKinds.ts";
import {
  newRepeatMemory,
  plainClause,
  REASON_LENGTH,
  rememberVariation,
  type RepeatMemory,
  repeatRefusal,
  shown,
  TITLE_WORDS,
  unpreviewableReason,
  wordingRefusal,
} from "./variationWording.ts";
import { check, type Infer, list, number, object, optional, text } from "@notorious/validation";

/**
 * Every size limit of design mode.
 */
export const VARIATION_LIMITS = {
  /**
   * Variations in one round.
   */
  variations: 5,
  rules: 6,
  declarations: 12,
  props: 6,
  title: 60,
  // The words a title may hold.
  titleWords: TITLE_WORDS,
  // The longest one line reason, in characters.
  summary: REASON_LENGTH,
  rationale: 280,
  /**
   * The longest stylesheet one round may build, in characters.
   */
  stylesheet: 12_000,
  /**
   * The most rounds one thread keeps.
   */
  rounds: 8,
  /**
   * The longest reply text read, in characters.
   */
  reply: 60_000,
  note: 400,
  /**
   * The longest reason for an empty reply the card shows, in characters; a longer one is cut at a
   * word. The schema reads up to `reasonRead` and refuses more.
   */
  reason: 200,
  reasonRead: 1_000,
} as const;

/**
 * The properties a variation may set: how a part looks (color, type, space, shape, depth) and how
 * its children are laid out. Nothing here loads a resource or runs anything.
 */
const ALLOWED_PROPERTIES: ReadonlySet<string> = new Set([
  "color",
  "background-color",
  "border-color",
  "border-style",
  "border-width",
  "border-radius",
  "box-shadow",
  "outline-color",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "gap",
  "row-gap",
  "column-gap",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-transform",
  "text-decoration",
  "text-align",
  "display",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "opacity",
]);

/**
 * The words besides kit tokens a value may use: layout and style keywords that name no size, color
 * or weight. `0` is the one number.
 */
const ALLOWED_KEYWORDS: ReadonlySet<string> = new Set([
  "0",
  "none",
  "auto",
  "inherit",
  "initial",
  "unset",
  "normal",
  "transparent",
  "currentcolor",
  "solid",
  "dashed",
  "dotted",
  "hidden",
  "flex",
  "inline-flex",
  "grid",
  "block",
  "inline-block",
  "inline",
  "contents",
  "row",
  "row-reverse",
  "column",
  "column-reverse",
  "wrap",
  "nowrap",
  "wrap-reverse",
  "start",
  "end",
  "center",
  "flex-start",
  "flex-end",
  "stretch",
  "baseline",
  "space-between",
  "space-around",
  "space-evenly",
  "left",
  "right",
  "justify",
  "uppercase",
  "lowercase",
  "capitalize",
  "underline",
  "line-through",
]);

/**
 * The pseudo classes a selector may end in: states of the element itself.
 */
const ALLOWED_STATES: ReadonlySet<string> = new Set([
  "hover",
  "focus-visible",
  "focus-within",
  "active",
]);

/**
 * The shape of a kit token's name: two dashes, then lowercase words, digits and dashes.
 */
export const TOKEN_NAME = /^--[a-z][a-z0-9]*(?:-[a-z0-9]+){0,8}$/;

/**
 * The shape of one value word that uses a token: `var(--name)` with no fallback.
 */
const TOKEN_USE = /^var\((--[a-z][a-z0-9]*(?:-[a-z0-9]+){0,8})\)$/;

/**
 * Names every object inherits, refused wherever the agent names a property, token, tag or class.
 */
const INHERITED_NAMES: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "tostring",
  "valueof",
  "hasownproperty",
]);

/**
 * The family a kit token belongs to, from its name: `--space-4` is space, `--primary` is a color.
 * A property takes the tokens of its own family only, so `padding: var(--primary)` is refused.
 */
export function tokenFamily(token: string): string {
  const head = /^--([a-z]+)-/.exec(token)?.[1] ?? "";
  if (
    ["space", "radius", "shadow", "font", "opacity", "stroke", "text", "z", "scale"].includes(head)
  ) {
    return head;
  }
  if (["duration", "ease"].includes(head)) return "motion";
  if (["control", "dialog", "icon", "block", "bp"].includes(head)) return "size";
  return "color";
}

/**
 * The family of token each property may use; a property that is not here takes no token at all
 * (its values are keywords).
 */
const PROPERTY_FAMILY: ReadonlyMap<string, string> = new Map([
  ["color", "color"],
  ["background-color", "color"],
  ["border-color", "color"],
  ["outline-color", "color"],
  ["box-shadow", "shadow"],
  ["border-radius", "radius"],
  ["border-width", "stroke"],
  ["padding", "space"],
  ["padding-top", "space"],
  ["padding-right", "space"],
  ["padding-bottom", "space"],
  ["padding-left", "space"],
  ["margin", "space"],
  ["margin-top", "space"],
  ["margin-right", "space"],
  ["margin-bottom", "space"],
  ["margin-left", "space"],
  ["gap", "space"],
  ["row-gap", "space"],
  ["column-gap", "space"],
  ["font-family", "font"],
  ["font-size", "text"],
  ["line-height", "text"],
  ["letter-spacing", "text"],
  ["font-weight", "font"],
  ["opacity", "opacity"],
]);

/**
 * What the agent says about one declaration.
 */
const declarationSchema = object({
  property: text({ min: 1, max: 40 }),
  value: text({ min: 1, max: 160 }),
});

/**
 * One rule: where it applies (`&` is the element) and what it sets.
 */
const ruleSchema = object({
  selector: text({ min: 1, max: 100 }),
  declarations: list(declarationSchema, { min: 1, max: VARIATION_LIMITS.declarations }),
});

/**
 * The reasons for a variation, as a senior designer and front end engineer would write them.
 */
export const rationaleSchema = object({
  changed: text({ min: 1, max: VARIATION_LIMITS.rationale }),
  why: text({ min: 1, max: VARIATION_LIMITS.rationale }),
  accessibility: text({ min: 1, max: VARIATION_LIMITS.rationale }),
});

/**
 * A kit component prop the variation would set when it is picked: the component, the prop and the
 * value.
 */
export const propSchema = object({
  component: text({ min: 1, max: 41, pattern: /^[A-Z][A-Za-z0-9]{0,40}$/ }),
  prop: text({ min: 1, max: 31, pattern: /^[a-z][A-Za-z0-9]{0,30}$/ }),
  value: text({ min: 1, max: 40, pattern: /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/ }),
});

/**
 * The fields of a variation that are read before its rationale.
 */
const variationFields = {
  title: text({ min: 1, max: VARIATION_LIMITS.title }),
  // The one line reason of the panel's row. Optional in the schema so a round stored before it
  // existed still reads; a new reply must hold it, which `judgeVariation` enforces for a reply.
  reason: optional(text({ min: 1, max: VARIATION_LIMITS.summary * 3 })),
  // A variation made only of kit props (Button variant: outline) has no style rules; one with
  // neither rules nor props is refused by `judgeVariation`, which names it plainly.
  rules: list(ruleSchema, { max: VARIATION_LIMITS.rules }),
  props: list(propSchema, { max: VARIATION_LIMITS.props }),
};

/**
 * One variation as the agent proposes it.
 */
export const proposedVariationSchema = object({ ...variationFields, rationale: rationaleSchema });

/**
 * One variation as it arrives in a streamed reply, before its rationale: the row's words, the rules
 * and the props. The rationale is read after the last variation.
 */
export const streamedVariationSchema = object(variationFields);

/**
 * One rationale as a streamed reply's trailing list holds it.
 */
export const streamedRationaleSchema = rationaleSchema;

/**
 * The whole reply: variations, and a short plain reason when there are none.
 */
export const variationReplySchema = object({
  variations: list(proposedVariationSchema, { max: VARIATION_LIMITS.variations }),
  reason: optional(text({ max: VARIATION_LIMITS.reasonRead })),
});

/**
 * One variation as the agent proposed it.
 */
export type ProposedVariation = Infer<typeof proposedVariationSchema>;

/**
 * What a variation is judged against.
 */
export interface VariationKit {
  /**
   * The custom properties the kit defines (`--space-4`); a value may use only these.
   */
  readonly tokens: ReadonlySet<string>;
  /**
   * The kit's component names (`Button`); a prop change may name only these. Left out, the shape is
   * checked and the name is not.
   */
  readonly components?: ReadonlySet<string>;
  /**
   * The text of the kit's declaration file, from which the props of a component are quoted to the
   * agent. It judges nothing.
   */
  readonly declarations?: string;
  /**
   * Set when the element is a block the board draws on its canvas, with its kind. No CSS rule or
   * component prop reaches such a block: its variation may only set tokens, on `&`, which the page
   * puts on its root so the scene reads them and redraws.
   */
  readonly canvasKind?: string;
}

/**
 * A variation the checks accepted, with its stylesheet written for one scope.
 */
export interface JudgedVariation {
  readonly title: string;
  readonly reason?: string | undefined;
  readonly rationale: ProposedVariation["rationale"];
  readonly props: ProposedVariation["props"];
  /**
   * The kit tokens the variation uses, each once, in order of use.
   */
  readonly tokens: readonly string[];
  /**
   * The rules, as selectors relative to the element (`&`, `& > span`) with their declarations.
   */
  readonly rules: ProposedVariation["rules"];
}

/**
 * The answer of reading a reply: the variations that passed, and why each other one did not.
 */
export type Judgment =
  | {
    readonly ok: true;
    readonly variations: readonly JudgedVariation[];
    readonly refused: readonly string[];
  }
  | {
    readonly ok: false;
    /**
     * The words the person reads: plain, with no schema or grammar wording.
     */
    readonly reason: string;
    /**
     * The technical detail, for the log only; never shown.
     */
    readonly detail?: string;
    /**
     * Set when every variation of a well formed reply failed the checks, so asking again with the
     * reasons can help.
     */
    readonly leftOut?: true;
    /**
     * Set when the reply was well formed and held no variation: `explained` when the agent gave
     * a plain reason (shown), `silent` when it gave none (the loop retries once).
     */
    readonly empty?: "explained" | "silent";
  };

/**
 * The custom property names a stylesheet text defines, each `--name`. The kit's tokens file is
 * read through this; a name with a character outside the token shape is skipped.
 */
export function kitTokenNames(css: string): Set<string> {
  const names = new Set<string>();
  // A token named inside a comment is not defined by the kit.
  const live = css.replace(/\/\*[\s\S]*?\*\//g, " ");
  for (const match of live.matchAll(/(?:^|[\s;{])(--[a-z0-9-]+)\s*:/g)) {
    const name = match[1];
    if (name !== undefined && TOKEN_NAME.test(name)) names.add(name);
  }
  return names;
}

/**
 * The component names a kit declaration file exports as props interfaces (`ButtonProps` is
 * `Button`).
 */
export function kitComponentNames(declarations: string): Set<string> {
  const names = new Set<string>();
  for (const match of declarations.matchAll(/interface\s+([A-Z][A-Za-z0-9]*)Props\b/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/**
 * Takes the one JSON object out of a reply: the reply itself, or the content of one fenced block
 * when the reply is that block alone. Prose around the JSON is a refusal, never guessed at.
 */
export function replyJson(reply: string): string | null {
  const trimmed = reply.trim();
  if (trimmed === "" || trimmed.length > VARIATION_LIMITS.reply) return null;
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  const body = (fenced?.[1] ?? trimmed).trim();
  return body.startsWith("{") && body.endsWith("}") ? body : null;
}

/**
 * Judges a selector: `&`, then at most three descendant parts that are a tag or a class, then at
 * most one state of the element. Answers ok, or the reason it is refused.
 */
export function judgeSelector(selector: string): { readonly ok: true } | {
  readonly ok: false;
  readonly reason: string;
} {
  const parts = selector.trim().split(/\s+/);
  if (parts[0] === undefined || !/^&(?::[a-z-]+)?$/.test(parts[0]) || parts.length > 4) {
    return { ok: false, reason: `selector "${shown(selector)}" must start at the element (&)` };
  }
  const states = [parts[0], ...parts.slice(1)].filter((part) => part.includes(":"));
  if (states.length > 1 || (states[0] !== undefined && states[0] !== parts.at(-1))) {
    return { ok: false, reason: `selector "${shown(selector)}" may end in one state only` };
  }
  for (const part of parts.slice(1)) {
    const named = /^(?:[a-z][a-z0-9-]{0,30}|\.[a-z][a-z0-9_-]{0,40})(?::([a-z-]+))?$/.exec(part);
    const state = named?.[1];
    if (named === null || INHERITED_NAMES.has(part.replace(/^\./, "").split(":")[0] ?? "")) {
      return { ok: false, reason: `selector part "${shown(part)}" is not a tag or a class` };
    }
    if (state !== undefined && !ALLOWED_STATES.has(state)) {
      return { ok: false, reason: `state "${shown(state)}" is not allowed` };
    }
  }
  const own = /^&:([a-z-]+)$/.exec(parts[0])?.[1];
  if (own !== undefined && !ALLOWED_STATES.has(own)) {
    return { ok: false, reason: `state "${shown(own)}" is not allowed` };
  }
  return { ok: true };
}

/**
 * Judges one declaration against the kit, answering the tokens it uses or the reason it is
 * refused.
 */
export function judgeDeclaration(
  property: string,
  value: string,
  kit: VariationKit,
  state?: string,
): { readonly ok: true; readonly tokens: readonly string[] } | {
  readonly ok: false;
  readonly reason: string;
} {
  const custom = property.startsWith("--");
  if (INHERITED_NAMES.has(property.toLowerCase().replace(/^-+/, ""))) {
    return { ok: false, reason: `property "${shown(property)}" is not allowed` };
  }
  if (custom ? !kit.tokens.has(property) : !ALLOWED_PROPERTIES.has(property)) {
    return { ok: false, reason: `property "${shown(property)}" is not one a variation may set` };
  }
  const words = value.trim().split(/\s+/);
  if (words.length > 4 || (custom && words.length !== 1)) {
    return { ok: false, reason: `value for ${property} has too many parts` };
  }
  const tokens: string[] = [];
  const family = custom
    ? (kit.canvasKind === undefined ? undefined : canvasTokenFamily(property)) ??
      tokenFamily(property)
    : PROPERTY_FAMILY.get(property);
  for (const word of words) {
    const use = TOKEN_USE.exec(word)?.[1];
    if (use !== undefined && kit.tokens.has(use)) {
      if (family !== tokenFamily(use)) {
        return {
          ok: false,
          reason: `${shown(use)} is a ${tokenFamily(use)} token, not for ${shown(property)}`,
        };
      }
      tokens.push(use);
    } else if (!custom && use === undefined && ALLOWED_KEYWORDS.has(word)) continue;
    else return { ok: false, reason: `value "${shown(word)}" is not a kit token` };
  }
  const hiding = hidingReason(property, words, state);
  return hiding === null ? { ok: true, tokens } : { ok: false, reason: hiding };
}

/**
 * Why a declaration is refused though every word in it is allowed: it would hide the element or its
 * text, or take away the focus ring. A safe value that makes the preview useless is still refused.
 */
function hidingReason(
  property: string,
  words: readonly string[],
  state: string | undefined,
): string | null {
  const value = words.join(" ");
  if (property === "display" && value === "none") return "display none would hide the element";
  if (property === "opacity" && value === "0") return "opacity 0 would hide the element";
  if (property === "font-size" && value === "0") return "font size 0 would hide the text";
  if (property === "color" && value === "transparent") {
    return "a transparent color would hide the text";
  }
  if (
    property === "outline-color" && ["transparent", "inherit", "initial", "unset"].includes(value)
  ) {
    return "the outline is the focus ring, which a variation may recolor but not remove";
  }
  const focus = state === "focus-visible" || state === "focus-within";
  if (focus && property === "box-shadow" && ["none", "0"].includes(value)) {
    return "the shadow can be the focus ring, which a variation may restyle but not remove";
  }
  return null;
}

/**
 * Why a variation of a block the canvas draws is refused before its values are read, or null. The
 * canvas paints from tokens and ignores CSS, so a component prop, a rule on a descendant or state
 * and a declaration of an ordinary property would show nothing there, or style the page's root.
 */
function canvasRefusal(proposed: ProposedVariation): string | null {
  if (proposed.props.length > 0) return "canvas block takes no component props";
  for (const rule of proposed.rules) {
    if (rule.selector.trim() !== "&") return "canvas block rules are on & only";
    for (const declaration of rule.declarations) {
      if (!declaration.property.startsWith("--")) {
        return "canvas block rules set kit tokens only";
      }
    }
  }
  return null;
}

/**
 * Judges one proposed variation: every rule, declaration and prop. Answers the accepted variation
 * or the first reason it is refused.
 */
export function judgeVariation(
  proposed: ProposedVariation,
  kit: VariationKit,
  strict = false,
): { readonly ok: true; readonly variation: JudgedVariation } | {
  readonly ok: false;
  readonly reason: string;
} {
  if (proposed.rules.length === 0 && proposed.props.length === 0) {
    return { ok: false, reason: "the variation changes nothing: it has no rules and no props" };
  }
  const canvas = kit.canvasKind === undefined ? null : canvasRefusal(proposed);
  if (canvas !== null) return { ok: false, reason: canvas };
  const tokens: string[] = [];
  for (const rule of proposed.rules) {
    const selector = judgeSelector(rule.selector);
    if (!selector.ok) return selector;
    const state = /:([a-z-]+)$/.exec(rule.selector.trim())?.[1];
    for (const declaration of rule.declarations) {
      const judged = judgeDeclaration(declaration.property, declaration.value, kit, state);
      if (!judged.ok) return judged;
      for (const token of judged.tokens) if (!tokens.includes(token)) tokens.push(token);
    }
  }
  for (const prop of proposed.props) {
    if (kit.components !== undefined && !kit.components.has(prop.component)) {
      return { ok: false, reason: `"${shown(prop.component)}" is not a kit component` };
    }
  }
  const wording = strict ? wordingRefusal(proposed) : null;
  if (wording !== null) return { ok: false, reason: wording };
  const { title, reason, rationale, props, rules } = proposed;
  return { ok: true, variation: { title, reason, rationale, props, tokens, rules } };
}

/**
 * What the person is told when the agent proposed nothing and gave no reason, after the loop asked
 * once more.
 */
export const NO_VARIATIONS_WORDS =
  "Claude did not propose any variations for this element. Revise the brief or try again.";

/**
 * What the person is told when a reply was not in the shape the loop reads. The schema's own wording
 * goes to the log, never to the card.
 */
const REPLY_SHAPE_WORDS =
  "Claude's reply was not in the shape I expect, so nothing was shown. Try again.";

/**
 * The thread's progress line when a round ends, in the words the pill and the card agree on: the
 * pill reads "No variations" only for `none`.
 */
export const ROUND_PROGRESS = {
  ready: "Variations ready",
  none: "No variations",
  /**
   * A revise round that held nothing new: the rounds the owner already has stay.
   */
  kept: "No new variations",
} as const;

/**
 * The reason an agent gave for proposing nothing, as plain words the card may show: control
 * characters dropped, spaces collapsed, cut at a word to `VARIATION_LIMITS.reason` characters. Text
 * that is not plain prose (markup, braces, backticks, a dollar sign, a link, an object's inherited
 * name) is not shown at all, and null is answered, as it is for no reason.
 */
export function plainReason(value: string | undefined): string | null {
  if (value === undefined) return null;
  const words = value.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
  if (!/^[\p{L}\p{N} .,:'"()!?%&+\-/]+$/u.test(words) || !/\p{L}{2}/u.test(words)) return null;
  if (words.includes("//") || INHERITED_NAMES.has(words.toLowerCase())) return null;
  if (words.length <= VARIATION_LIMITS.reason) return words;
  const cut = words.slice(0, VARIATION_LIMITS.reason);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[ .,:;]+$/, "")}...`;
}

type Refusal = Extract<Judgment, { readonly ok: false }>;

/**
 * What a streamed row's rationale says until the rationale has been read, and what it says when the
 * reply ended without one. They fill the three parts a stored rationale must have.
 */
export const RATIONALE_WORDS = {
  pending: "Still being written.",
  missing: "The reply ended before this look's rationale arrived.",
} as const;

/**
 * A rationale made of one fixed sentence, for a row shown before its rationale is read.
 */
export function placeholderRationale(
  words: string,
): { changed: string; why: string; accessibility: string } {
  return { changed: words, why: words, accessibility: words };
}

/**
 * The reply with its trailing `rationales` list folded into the variations. The reply is written
 * with the rationales after the variations so each row can be shown as soon as it is complete; a
 * reply that holds each rationale inside its variation reads as it always did. A variation with no
 * rationale in either place gets the sentence that says so, so the row still shows.
 */
function withRationales(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, "rationales")) {
    return value;
  }
  const { variations, rationales, ...rest } = Object.fromEntries(Object.entries(value));
  if (!Array.isArray(variations) || !Array.isArray(rationales)) return value;
  return {
    ...rest,
    variations: variations.map((each: unknown, index) => {
      if (typeof each !== "object" || each === null || Object.hasOwn(each, "rationale")) {
        return each;
      }
      return {
        ...each,
        rationale: rationales[index] ?? placeholderRationale(RATIONALE_WORDS.missing),
      };
    }),
  };
}

/**
 * Reads the reply into its schema, or the plain refusal for each way it can fail.
 */
function readReply(
  reply: string,
): { readonly ok: true; readonly value: Infer<typeof variationReplySchema> } | Refusal {
  if (reply.trim().length > VARIATION_LIMITS.reply) {
    return {
      ok: false,
      reason: `The reply was longer than the ${VARIATION_LIMITS.reply.toLocaleString("en-US")} ` +
        "characters I read, so nothing was shown. Try again, or ask for fewer variations.",
    };
  }
  const body = replyJson(reply);
  if (body === null) {
    return { ok: false, reason: "The reply was not one JSON object, so nothing was shown." };
  }
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { ok: false, reason: "The reply was not valid JSON, so nothing was shown." };
  }
  const read = check(variationReplySchema, withRationales(value), "reply");
  if (!read.ok) {
    return { ok: false, reason: REPLY_SHAPE_WORDS, detail: read.problem.message.slice(0, 300) };
  }
  return { ok: true, value: read.value };
}

/**
 * The refusal for a reply that held no variation: the agent's own plain reason when it gave one,
 * and otherwise the plain words, marked so the loop asks once more.
 */
function emptyRefusal(said: string | undefined): Refusal {
  const reason = plainReason(said);
  if (reason === null) {
    return { ok: false, reason: NO_VARIATIONS_WORDS, empty: "silent" };
  }
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
  return {
    ok: false,
    reason: `Claude did not propose any variations for this element: ${sentence} ` +
      "Revise the brief or try again.",
    empty: "explained",
  };
}

/**
 * Judges one proposed variation as a reply is judged: the checks of `judgeVariation` with the
 * wording rules, the kit props the page can preview, and the repeat of an earlier look. `memory`
 * holds the variations judged before, in order, so a streamed reply and the whole reply give the
 * same answer.
 */
export function judgeProposal(
  proposed: ProposedVariation,
  kit: VariationKit,
  previewable: readonly string[] | undefined,
  memory: RepeatMemory,
): { readonly ok: true; readonly variation: JudgedVariation } | {
  readonly ok: false;
  readonly reason: string;
} {
  const judged = judgeVariation(proposed, kit, true);
  // A variation that repeats an earlier one, or looks the same as A, is dropped with its reason.
  const blocked = previewable === undefined
    ? null
    : unpreviewableReason(proposed.props, previewable);
  const repeat = judged.ok ? repeatRefusal(proposed, memory) : null;
  const outcome = judged.ok && blocked !== null
    ? { ok: false as const, reason: blocked }
    : repeat ?? judged;
  if (judged.ok) rememberVariation(proposed, memory, outcome.ok);
  return outcome;
}

/**
 * Reads an agent's reply: strict JSON through the schema, then each variation through the checks.
 * A variation that fails is dropped and named in `refused` in plain words; a reply with no
 * variation left is refused whole, in plain words, with the technical detail kept apart for the log.
 */
export function judgeReply(
  reply: string,
  kit: VariationKit,
  limit?: number,
  previewable?: readonly string[],
): Judgment {
  const read = readReply(reply);
  if (!read.ok) return read;
  if (read.value.variations.length === 0) return emptyRefusal(read.value.reason);
  // Judge each proposal alone: one bad variation is named and dropped, the others still show.
  const variations: JudgedVariation[] = [];
  const refused: string[] = [];
  const details: string[] = [];
  const memory = newRepeatMemory();
  for (const [index, proposed] of read.value.variations.slice(0, limit).entries()) {
    const outcome = judgeProposal(proposed, kit, previewable, memory);
    if (outcome.ok) variations.push(outcome.variation);
    else {
      refused.push(`Variation ${index + 1} was left out: it ${plainClause(outcome.reason)}.`);
      details.push(`variation ${index + 1}: ${outcome.reason}`);
    }
  }
  if (variations.length === 0) {
    return {
      ok: false,
      reason: `${refused.join(" ")} Revise the brief or try again.`.slice(
        0,
        VARIATION_LIMITS.note * 2,
      ),
      detail: details.join("; ").slice(0, 600),
      leftOut: true,
    };
  }
  return { ok: true, variations, refused };
}

/**
 * The attribute value one variation wears: the thread, the round and the variation's place, 1 for
 * the first. Place 0 is the original, which has no rules.
 */
export function scopeValue(threadId: string, round: number, place: number): string {
  return `${threadId}-r${round}-v${place}`;
}

/**
 * Whether `scope` has the shape `scopeValue` makes, so it can sit inside an attribute selector.
 */
export function isScopeValue(scope: string): boolean {
  return /^fb-[0-9a-z]{6,12}-[0-9a-f]{6}-r[0-9]{1,3}-v[0-9]{1,2}$/.test(scope);
}

/**
 * How many times the scope's attribute is written in a selector. Each repeat adds one class of
 * specificity, so a variation outweighs the kit's own selectors without `!important`, which no
 * value may use. The kit's state selectors are not outweighed, see `REST_ONLY`.
 */
export const SCOPE_WEIGHT = 4;

/**
 * The properties a kit component changes with its state (a hover fill, a pressed shade, a focus
 * ring). A variation's rest rule sets these only while the element is at rest, so the kit's own
 * hover, pressed and focus feedback still shows in the preview; a variation that wants its own
 * feedback says so with a state rule, which is weighed above the kit's.
 */
const STATE_VARIED: ReadonlySet<string> = new Set([
  "color",
  "background-color",
  "border-color",
  "box-shadow",
  "outline-color",
  "opacity",
  "text-decoration",
]);

/**
 * The states the kit gives feedback in, left out of a variation's rest rule for the properties in
 * `STATE_VARIED`.
 */
const REST_ONLY = ":not(:hover):not(:active):not(:focus-visible)";

/**
 * The selector of one rule for a scope: `&` is the element carrying the scope's attribute. With
 * `rest` the element's own states are left out.
 */
function scopedSelector(selector: string, scope: string, rest: boolean): string {
  const [first = "&", ...more] = selector.trim().split(/\s+/);
  const attribute = `[data-nv="${scope}"]`.repeat(SCOPE_WEIGHT);
  const head = `${attribute}${rest ? REST_ONLY : ""}${first.slice(1)}`;
  return [head, ...more].join(" ");
}

/**
 * One rule's declarations as text.
 */
function declarationsText(declarations: JudgedVariation["rules"][number]["declarations"]): string {
  return declarations.map((declaration) =>
    `${declaration.property}:${declaration.value.trim().split(/\s+/).join(" ")}`
  ).join(";");
}

/**
 * The stylesheet text of one judged variation for `scope`. The scope must be a scope value; any
 * other is a refusal, since it would sit inside a selector. A rule with no state of its own is
 * written twice when it sets properties the kit varies by state: once for the rest of what it sets,
 * and once for those properties at rest only.
 */
export function variationCss(variation: JudgedVariation, scope: string): string {
  if (!isScopeValue(scope)) return "";
  const lines: string[] = [];
  for (const rule of variation.rules) {
    const hasState = /:[a-z-]+$/.test(rule.selector.trim());
    const varied = hasState
      ? []
      : rule.declarations.filter((declaration) => STATE_VARIED.has(declaration.property));
    const fixed = rule.declarations.filter((declaration) => !varied.includes(declaration));
    if (fixed.length > 0) {
      lines.push(`${scopedSelector(rule.selector, scope, false)}{${declarationsText(fixed)}}`);
    }
    if (varied.length > 0) {
      lines.push(`${scopedSelector(rule.selector, scope, true)}{${declarationsText(varied)}}`);
    }
  }
  return lines.join("\n");
}

/**
 * The shape of one line of a variation's stylesheet, as `variationCss` writes it: the scope's
 * attribute four times, a rest guard or not, up to three descendant parts and one state, and then
 * declarations of lowercase properties and values made of words and `var(--token)` only.
 */
const SAFE_LINE = new RegExp(
  '^(?:\\[data-nv="fb-[0-9a-z]{6,12}-[0-9a-f]{6}-r[0-9]{1,3}-v[0-9]{1,2}"\\]){4}' +
    "(?::not\\(:hover\\):not\\(:active\\):not\\(:focus-visible\\))?" +
    "(?::(?:hover|focus-visible|focus-within|active))?" +
    "(?: (?:[a-z][a-z0-9-]{0,30}|\\.[a-z][a-z0-9_-]{0,40})(?::(?:hover|focus-visible|focus-within|active))?){0,3}" +
    "\\{(?:-{0,2}[a-z][a-z0-9-]{0,40}:(?:[a-z0-9-]+|var\\(--[a-z0-9-]+\\))(?: (?:[a-z0-9-]+|var\\(--[a-z0-9-]+\\))){0,3})" +
    "(?:;-{0,2}[a-z][a-z0-9-]{0,40}:(?:[a-z0-9-]+|var\\(--[a-z0-9-]+\\))(?: (?:[a-z0-9-]+|var\\(--[a-z0-9-]+\\))){0,3})*\\}$",
);

/**
 * The page's own check of a stylesheet before it is applied: every line must have the shape
 * `variationCss` writes, so a stylesheet that was changed on the way (an at rule, a url, a rule on
 * another element) is never applied. The empty text passes, being no rule.
 */
export function isSafeSheet(css: string): boolean {
  if (css.length > VARIATION_LIMITS.stylesheet * VARIATION_LIMITS.variations) return false;
  return css.split("\n").every((line) => line === "" || SAFE_LINE.test(line));
}

/**
 * A round of variations as the store keeps it: what was asked and what passed the checks.
 */
export const roundSchema = object({
  round: number({ min: 1, max: VARIATION_LIMITS.rounds, whole: true }),
  note: optional(text({ max: VARIATION_LIMITS.note })),
  from: optional(number({ min: 0, max: VARIATION_LIMITS.variations, whole: true })),
  fromRound: optional(number({ min: 1, max: VARIATION_LIMITS.rounds, whole: true })),
  variations: list(proposedVariationSchema, { min: 1, max: VARIATION_LIMITS.variations }),
  refused: list(text({ max: VARIATION_LIMITS.note }), { max: VARIATION_LIMITS.variations }),
});

/**
 * One stored round.
 */
export type StoredRound = Infer<typeof roundSchema>;
