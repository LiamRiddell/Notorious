/**
 * @module
 * The page's source of the lazy messages (ADR-0275): the second script, brought in on first use
 * through the core's bound function, which also carries CodeMirror (ADR-0167). `tools/bundlePage.ts`
 * maps `lazySource.ts` to this file when it bundles the page, which is how the first script comes
 * to hold none of the slices. The plugins' words the script carried are in hand once it has loaded
 * (`plugins`, ADR-0401).
 */
import { codemirrorLoaded, loadCodemirror } from "../codemirror/host.ts";
import { NotFoundError } from "@notorious/validation/errors";
import type { LazyMessageSource, SliceMessages } from "./lazyHost.ts";
import type { SliceName } from "./lazy.ts";

/**
 * The slice from what the second script handed back, or undefined when it is not there.
 */
function sliceOf(
  slices: Readonly<Record<string, SliceMessages>> | undefined,
  name: SliceName,
): SliceMessages | undefined {
  return slices !== undefined && Object.hasOwn(slices, name) ? slices[name] : undefined;
}

/**
 * The slices of the second script: in hand once it has loaded, asked for through the loader
 * (which shares one load between callers and tries again after a refusal) before that. The page's
 * translator is made before the script loads, so it asks for each slice by name.
 */
export const lazyMessageSource: LazyMessageSource = Object.freeze<LazyMessageSource>({
  inHand: () => codemirrorLoaded()?.messages ?? {},
  load: async (name) => {
    const slice = sliceOf((await loadCodemirror()).messages, name);
    if (slice === undefined) {
      throw new NotFoundError({
        message: `the second script holds no messages for ${name}`,
        part: "page",
        context: { slice: name },
      });
    }
    return slice;
  },
  plugins: () => codemirrorLoaded()?.pluginWords ?? {},
});
