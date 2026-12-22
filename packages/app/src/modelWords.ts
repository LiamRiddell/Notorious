/**
 * @module
 * The words Settings, Agents says about a model (#926, #1440, ADR-0207), shared by the list of
 * models and the Add model form: a provider's name and line in the language shown, how a row
 * reads (the name the person gave it or the provider's, the provider, and the ends of its key
 * or its address, never the key), and a refusal cut to a line. The provider list may name the
 * provider a row picks; nothing else here names one.
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["A model as listed, no key"] --> ROW["modelRowText: title, provider, key ends or address"]
 *   KIND["A provider kind"] --> LABEL["providerLabel, providerHint"]
 *   FAILURE["A refusal"] --> LINE["refusalLine: one line"]
 * ```
 */
import {
  type AgentModelView,
  KEY_END_LENGTH,
  MAX_KEY_START,
  type ModelProviderKind,
  modelProviderKind,
} from "@notorious/protocol";
import { translate as say } from "./language.ts";

/**
 * The longest refusal said, in characters.
 */
export const MAX_REFUSAL = 200;

/**
 * A provider kind's name in the language shown. The protocol keeps the English label for agents
 * and the page says the kind's id from the catalog (ADR-0310); an id that is no kind is "Model".
 */
export function providerLabel(id: unknown): string {
  const kind = modelProviderKind(id);
  return kind === undefined
    ? say("agentModels.modelFallback")
    : say("agentModels.providerLabel", { kind: kind.id });
}

/**
 * A provider kind's one-line hint in the language shown; its own hint for a kind this build does
 * not know.
 */
export function providerHint(kind: ModelProviderKind): string {
  const known = modelProviderKind(kind.id);
  return known === undefined ? kind.hint : say("agentModels.providerHint", { kind: known.id });
}

/**
 * What a row of the models list draws, as the kit's ModelRow takes it: the name the person gave
 * the model, or the provider's; the provider, with the provider's name for the model after it
 * when the person renamed it; and how it is reached, the ends of the key for a provider whose
 * address is fixed and the address for the others. Never the key: the view has none.
 */
export interface ModelRowText {
  readonly title: string;
  readonly provider: string;
  readonly keyStart?: string;
  readonly keyEnd?: string;
  readonly address?: string;
}

/**
 * How a model reads in the list (`ModelRowText`). The ends of a key are cut again to what a row
 * shows, so a view that carried more draws no more.
 */
export function modelRowText(model: AgentModelView): ModelRowText {
  const kind = modelProviderKind(model.provider);
  const label = providerLabel(model.provider);
  const renamed = model.name !== undefined && model.name !== model.model;
  const provider = renamed ? `${label} · ${model.model}` : label;
  const title = renamed && model.name !== undefined ? model.name : model.model;
  if (kind?.fixedEndpoint === true) {
    return {
      title,
      provider,
      ...(model.keyStart === undefined ? {} : { keyStart: model.keyStart.slice(0, MAX_KEY_START) }),
      ...(model.keyEnd === undefined ? {} : { keyEnd: model.keyEnd.slice(-KEY_END_LENGTH) }),
    };
  }
  return { title, provider, address: model.endpoint };
}

/**
 * What a form or a row says when the core refuses: its reason, cut to a line, or `fallback` for
 * a failure with no reason of its own.
 */
export function refusalLine(failure: unknown, fallback: string): string {
  const reason = failure instanceof Error ? failure.message.trim().slice(0, MAX_REFUSAL) : "";
  return reason === "" ? fallback : reason;
}

/**
 * What the Add model form says when the core refuses: its reason, cut to a line.
 */
export function addRefusal(failure: unknown): string {
  return refusalLine(failure, say("agentModels.addRefused"));
}
