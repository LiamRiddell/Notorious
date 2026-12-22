/**
 * @module
 * What a block's kind is called in the language shown (ADR-0310). The model keeps its English nouns
 * (`definition.noun`) for the agents and the files it writes; the page never shows those. A kind
 * is a stable code, so the page says its noun from the catalog, one message for each form with a
 * `select` over the code, and a code this build does not know reads as "item".
 */
import { BLOCK_KINDS, type BlockKind } from "@notorious/protocol";
import { translate } from "../../language.ts";

/**
 * How a noun is said: bare ("sticky"), with its article ("a sticky"), plural ("stickies") or
 * starting a sentence ("Sticky").
 */
export type NounForm = "bare" | "indefinite" | "plural" | "title";

/**
 * The catalog message of each form.
 */
const NOUN_MESSAGES = Object.freeze(
  {
    bare: "kindNoun.bare",
    indefinite: "kindNoun.indefinite",
    plural: "kindNoun.plural",
    title: "kindNoun.title",
  } as const,
);

/**
 * Whether a value is a kind this build has a noun for. A prototype name or a look-alike is not.
 */
export function isKnownKind(kind: unknown): kind is BlockKind {
  return typeof kind === "string" && BLOCK_KINDS.some((known) => known === kind);
}

/**
 * The noun of `kind` in the language shown. A kind this build does not know is "item" (in the
 * form asked for), never the raw text it was given.
 */
export function kindNoun(kind: unknown, form: NounForm = "bare"): string {
  return translate(NOUN_MESSAGES[form], { kind: isKnownKind(kind) ? kind : "other" });
}
