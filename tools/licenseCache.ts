/**
 * @module
 * The license check's answers kept between runs (#1205), so the `licenses` step of
 * `deno task verify` is fast and works offline once every locked package has been looked up.
 * The cache maps `name@version` to the license the npm registry named for that version; a
 * published version never changes, so an answer once read stays true. A package the cache does
 * not hold is looked up and added. A cache file that is missing, malformed or of another format
 * is read as empty, and the answers are looked up again.
 *
 * ```mermaid
 * flowchart LR
 *   CHECK["checkLicenses"] --> CACHED{"in .cache/licenses.json?"}
 *   CACHED -->|yes| ANSWER["the license"]
 *   CACHED -->|no| REGISTRY["registry.npmjs.org"]
 *   REGISTRY --> ANSWER
 *   REGISTRY --> SAVE["saved for the next run"]
 * ```
 */
import { join } from "@std/path";
import { check, dictionary, fieldsOf, literal, text } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * Where the answers are kept, under the repository root. `.cache/` is ignored by git and by
 * every gate.
 */
export const LICENSE_CACHE_PATH = ".cache/licenses.json";

/**
 * The format of the cache file. A file of any other format is read as empty.
 */
export const LICENSE_CACHE_FORMAT = 1;

/**
 * The most answers the cache holds, the same limit the lock file's sections are read under.
 */
export const MAX_CACHED_LICENSES = 100_000;

/**
 * Looks up the license an npm package version names, or undefined when it names none.
 */
export type LicenseLookup = (name: string, version: string) => Promise<string | undefined>;

/**
 * A cache key: an npm name, scoped or plain, then `@` and a version.
 */
const CACHE_KEY = /^(?:@[\w.~-]{1,214}\/)?[\w.~-]{1,214}@[\w.+-]{1,256}$/;

/**
 * The cache file: its format and the answers, each an SPDX expression as the registry gave it.
 */
const LICENSE_CACHE = fieldsOf({
  format: literal(LICENSE_CACHE_FORMAT),
  licenses: dictionary(text({ max: 1_000 }), { max: MAX_CACHED_LICENSES, names: CACHE_KEY }),
});

/**
 * The key one package version is kept under.
 */
export function cacheKey(name: string, version: string): string {
  return `${name}@${version}`;
}

/**
 * Reads the cache file's text. Text that is not JSON, or JSON that is not the cache's format,
 * reads as empty, so a cache cut short by a quit mid-save is looked up again, never trusted.
 */
export function readLicenseCache(raw: string): Map<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    ignoreExpected(error, SyntaxError);
    return new Map();
  }
  const read = check(LICENSE_CACHE, parsed);
  return read.ok ? new Map(Object.entries(read.value.licenses)) : new Map();
}

/**
 * The cache file's text for `answers`: formatted, with the keys sorted, so the file reads the
 * same whatever order the packages were looked up in.
 */
export function renderLicenseCache(answers: ReadonlyMap<string, string>): string {
  // `fromEntries` makes each key an own field, so no key can reach the object's prototype.
  const licenses = Object.fromEntries(
    [...answers.entries()]
      .filter(([key]) => CACHE_KEY.test(key))
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0),
  );
  return `${JSON.stringify({ format: LICENSE_CACHE_FORMAT, licenses }, null, 2)}\n`;
}

/**
 * A lookup that answers from `answers` first and asks `lookup` only for a version it does not
 * hold, keeping each license `lookup` names in `answers`. A version that names no license is
 * not kept, so it is asked again on the next run.
 */
export function cachedLookup(answers: Map<string, string>, lookup: LicenseLookup): LicenseLookup {
  return async (name, version) => {
    const key = cacheKey(name, version);
    const kept = answers.get(key);
    if (kept !== undefined) return kept;
    const license = await lookup(name, version);
    if (license !== undefined && CACHE_KEY.test(key)) answers.set(key, license);
    return license;
  };
}

/**
 * Loads the cache under `root`; a missing file holds no answers.
 */
export async function loadLicenseCache(root: string): Promise<Map<string, string>> {
  try {
    return readLicenseCache(await Deno.readTextFile(join(root, LICENSE_CACHE_PATH)));
  } catch (error) {
    ignoreExpected(error, Deno.errors.NotFound);
    return new Map();
  }
}

/**
 * Saves `answers` under `root`. The file is written beside its place and then moved into it, so
 * a quit mid-save leaves the old cache or none, never half of one.
 */
export async function saveLicenseCache(
  root: string,
  answers: ReadonlyMap<string, string>,
): Promise<void> {
  const path = join(root, LICENSE_CACHE_PATH);
  await Deno.mkdir(join(root, ".cache"), { recursive: true });
  await Deno.writeTextFile(`${path}.partial`, renderLicenseCache(answers));
  await Deno.rename(`${path}.partial`, path);
}
