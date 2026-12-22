/**
 * @module
 * `@notorious/ai-providers` (ADR-0530): the AI provider interface we own, the address rule, the
 * fenced `fetch`, the turn runner and model discovery. The SDK is imported only by
 * `./adapter` (`src/sdkAdapter.ts`), which the model worker alone loads; this entry holds none of
 * it, so the core and the page can import it without the library.
 */
export * from "./src/addressRule.ts";
export * from "./src/fencedFetch.ts";
export * from "./src/modelErrors.ts";
export * from "./src/providerTypes.ts";
export * from "./src/toolInput.ts";
export * from "./src/modelDiscovery.ts";
export * from "./src/providerKinds.ts";
export * from "./src/turnRunner.ts";
