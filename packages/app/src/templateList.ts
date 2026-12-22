/**
 * @module
 * The built-in templates as a list shows them, and the line that counts a template's blocks. Vault
 * home's New board offers them with the starting points (ADR-0035, ADR-0242), which stay the
 * core's with the templates plugin on or off; the plugin's Templates dialog shows the same rows
 * (ADR-0380).
 *
 * ```mermaid
 * flowchart LR
 *   BUILT["BUILT_IN_TEMPLATES (model)"] --> LIST["BUILT_IN_LIST: without their blocks"]
 *   LIST --> HOME["Vault home: New board, From a template"]
 *   LIST --> DIALOG["The templates plugin's dialog"]
 * ```
 */
import type { Template } from "@notorious/protocol";
import { BUILT_IN_TEMPLATES } from "@notorious/model/fragment";
import { translate } from "./language.ts";
import { EXAMPLES_FEATURE, MIND_MAPS_FEATURE, pageFeatureIsOn } from "./pagePlugins.ts";

/**
 * The built-in templates as the lists show them, without their blocks (ADR-0242).
 */
export const BUILT_IN_LIST: readonly Template[] = Object.freeze(
  BUILT_IN_TEMPLATES.map(({ fragment: _fragment, ...shown }) => shown),
);

/**
 * The feature held back inside a plugin that ships (ADR-0421) that each built-in template belongs
 * to, by the template's id: the Mind map starter makes a mind map, which is held back for quality
 * (ADR-0549). The template stays in the model; only the lists leave it out.
 */
const HELD_WITH_FEATURE: ReadonlyMap<string, string> = new Map([
  ["builtin-mind-map", MIND_MAPS_FEATURE],
]);

/**
 * The built-in templates a person is offered now: none while the examples are held back (ADR-0564),
 * and otherwise every one whose feature, if it has one, is not held back.
 */
export function builtInShown(): readonly Template[] {
  return BUILT_IN_LIST.filter((template) => {
    const feature = HELD_WITH_FEATURE.get(template.id);
    return pageFeatureIsOn(EXAMPLES_FEATURE) && (feature === undefined || pageFeatureIsOn(feature));
  });
}

/**
 * Whether the New board menu has templates to offer: any built-in one is shown, or the vault keeps
 * one; with `both`, whether it has the two kinds, which a separator tells apart.
 */
export function templatesOffered(own: readonly Template[], both = false): boolean {
  const built = builtInShown().length > 0;
  return both ? built && own.length > 0 : built || own.length > 0;
}

/**
 * How many blocks a template holds, as its row says it.
 */
export function blocksLine(blocks: number): string {
  return translate("templates.blocks", { n: blocks });
}
