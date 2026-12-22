/**
 * @module
 * What the core worker and the model worker take from this package to discover a provider's models
 * without loading the AI SDK (ADR-0539 decision 3, ADR-0536): the address rule, the fenced `fetch`,
 * discovery with its reasons and limits, and the rule for a key that is only a placeholder. The
 * package's main entry carries the turn runner, which loads the SDK and needs the stream worker's
 * permissions; this entry carries none of it.
 */
export { type CheckedAddress, checkModelAddress } from "./addressRule.ts";
export { createFencedFetch } from "./fencedFetch.ts";
export {
  discoverModels,
  type Discovery,
  type DiscoveryReason,
  MAX_DISCOVERED_MODELS,
  MAX_DISCOVERED_NAME,
  modelNamesOf,
} from "./modelDiscovery.ts";
export {
  AI_PROVIDER_KINDS,
  aiProviderKind,
  effectiveKey,
  NOT_CHAT_NAMES,
} from "./providerKinds.ts";
