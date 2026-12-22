/**
 * @module
 * Writes the kit index (`kitIndex.ts`) to `tools/devLoop/kitIndex.md`; run it with
 * `deno task devloop:kit-index` after the tokens or the kit bundle change. The kit index test
 * fails when the file is out of date.
 */
import { buildKitIndex, KIT_INDEX_PATH } from "./kitIndex.ts";

/**
 * The kit index as the current tokens file and kit bundle build it.
 */
export function currentKitIndex(): string {
  const tokens: unknown = JSON.parse(Deno.readTextFileSync("packages/ui/tokens/tokens.json"));
  return buildKitIndex(tokens, Deno.readTextFileSync("packages/ui/src/kit/bundle.css"));
}

if (import.meta.main) {
  Deno.writeTextFileSync(KIT_INDEX_PATH, currentKitIndex());
}
