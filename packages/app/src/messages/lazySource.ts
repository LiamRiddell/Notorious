/**
 * @module
 * The direct source of the lazy messages: a plain import, for tests and Storybook, where there is
 * one script and nothing to wait for (ADR-0275). The page's bundle replaces this file with
 * `scriptedLazySource.ts` (tools/bundlePage.ts), so the page's first script never reaches the
 * slices imported here.
 */
import { LAZY_MESSAGES } from "./lazy.ts";
import type { LazyMessageSource } from "./lazyHost.ts";

/**
 * Every slice, in hand from the start. The plugins' words are not here: the core never imports a
 * plugin package, so a test or a story hands them in from the composition (`handInPluginWords`,
 * ADR-0401).
 */
export const lazyMessageSource: LazyMessageSource = Object.freeze<LazyMessageSource>({
  inHand: () => LAZY_MESSAGES,
  load: (name) => Promise.resolve(LAZY_MESSAGES[name]),
  plugins: () => ({}),
});
