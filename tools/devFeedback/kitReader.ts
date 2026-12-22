/**
 * @module
 * Reads the kit's own files for design mode (ADR-0639): the tokens a variation may use and the
 * components it may name. Both come from the kit's files in the repository, so a token added to the
 * kit is allowed at once and nothing is listed twice. A reading is kept until its file changes.
 */
import { join } from "@std/path";
import { loggedFallback } from "@notorious/validation/errorReports";
import { kitComponentNames, kitTokenNames, type VariationKit } from "./variations.ts";

/**
 * The kit's tokens file, relative to the repository.
 */
export const KIT_TOKENS_FILE = "packages/ui/tokens/tokens.css";

/**
 * The kit's type declarations, which hold every component's props, relative to the repository.
 */
export const KIT_DECLARATIONS_FILE = "packages/ui/src/kit/index.d.ts";

/**
 * The files' times and what was read from them.
 */
interface Kept {
  readonly stamp: string;
  readonly kit: VariationKit;
}

const kept = new Map<string, Kept>();

/**
 * A text for the file's change: its size and modified time, or empty when it cannot be read.
 */
async function stampOf(path: string): Promise<string> {
  const details = await Deno.stat(path).catch((error: unknown) =>
    loggedFallback(error, null, "process", Deno.errors.NotFound)
  );
  return details === null ? "" : `${details.size}:${details.mtime?.getTime() ?? 0}`;
}

/**
 * The kit as design mode judges against it: its tokens and its component names. A kit file that
 * cannot be read gives an empty set, so every value is refused rather than let through.
 */
export async function readKit(root: string): Promise<VariationKit> {
  const tokensPath = join(root, KIT_TOKENS_FILE);
  const declarationsPath = join(root, KIT_DECLARATIONS_FILE);
  const stamp = `${await stampOf(tokensPath)}|${await stampOf(declarationsPath)}`;
  const earlier = kept.get(root);
  if (earlier !== undefined && earlier.stamp === stamp) return earlier.kit;
  const read = (path: string) =>
    Deno.readTextFile(path).catch((error: unknown) =>
      loggedFallback(error, "", "process", Deno.errors.NotFound)
    );
  const declarations = await read(declarationsPath);
  const kit: VariationKit = {
    tokens: kitTokenNames(await read(tokensPath)),
    components: kitComponentNames(declarations),
    declarations,
  };
  kept.set(root, { stamp, kit });
  return kit;
}

/**
 * The most components whose props a prompt quotes, and the most characters of each.
 */
const QUOTED_PROPS = { components: 3, characters: 4_500, comment: 240 } as const;

/**
 * The props interface of kit component `name` as the declaration file writes it, each doc comment
 * cut to a short length so the values and what they mean stay while a long interface fits. Null
 * when the name is not a plain component name or the file declares no such interface.
 */
export function componentPropsText(declarations: string, name: string): string | null {
  // The name goes into a pattern, so only a plain component name is let in.
  if (!/^[A-Z][A-Za-z0-9]{0,40}$/.test(name)) return null;
  const found = new RegExp(`^export interface ${name}Props\\b[^\\n]*\\{\\n[\\s\\S]*?\\n\\}`, "m")
    .exec(declarations);
  if (found === null) return null;
  const shortened = found[0].replace(
    /\/\*\*([\s\S]*?)\*\//g,
    (_whole, body: string) => {
      const words = body.replace(/\s*\n\s*\*?\s*/g, " ").trim();
      return `/** ${
        words.length > QUOTED_PROPS.comment ? `${words.slice(0, QUOTED_PROPS.comment)}...` : words
      } */`;
    },
  );
  return shortened.slice(0, QUOTED_PROPS.characters);
}

/**
 * The props of the kit components named in `names` (the picked element's component and the ones
 * around it), as the declaration file writes them, nearest first, each once. A name the kit does
 * not declare is left out, so only the kit's own text is quoted; a name a bundler numbered
 * (`Button4`) is read as the kit's own (`Button`).
 */
export function quotedComponentProps(
  declarations: string | undefined,
  names: readonly string[],
): string[] {
  if (declarations === undefined) return [];
  const quoted: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    if (quoted.length >= QUOTED_PROPS.components) break;
    // A bundler numbers a component it had to rename (`Button4`), so the plain name is tried too.
    const found = [name, name.replace(/[0-9]+$/, "")].find((candidate) =>
      !seen.has(candidate) && componentPropsText(declarations, candidate) !== null
    );
    if (found === undefined) continue;
    seen.add(found);
    const text = componentPropsText(declarations, found);
    if (text !== null) quoted.push(text);
  }
  return quoted;
}

/**
 * The families of the kit's tokens with how many each holds ("space 14, radius 16"), for a prompt
 * that points the agent at the file without copying it.
 */
export function tokenFamilies(tokens: ReadonlySet<string>): string {
  const counts = new Map<string, number>();
  for (const name of tokens) {
    const family = name.slice(2).split("-")[0] ?? "";
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  return [...counts].sort((left, right) => right[1] - left[1]).slice(0, 24)
    .map(([family, count]) => `${family} ${count}`).join(", ");
}
