/**
 * @module
 * The license check: every third-party package in `deno.lock` must carry a license that is
 * compatible with the AGPL-3.0 core (docs/business/plan.md). npm packages are looked up in
 * the npm registry; JSR packages are accepted by scope, for scopes whose license has been
 * checked by hand. Anything unknown fails, naming the package. Each npm answer is kept in
 * `.cache/licenses.json` (`licenseCache.ts`), so a later run looks up only what the lock added
 * and passes offline (#1205); a registry that cannot be reached fails with the package named.
 * With `--notices` it then writes `THIRD_PARTY_NOTICES.md` from `packageNotices.ts` (#1201).
 */
import { join } from "@std/path";
import { check, dictionary, fieldsOf, text, union, unknownValue } from "@notorious/validation";
import { FormatError, ignoreExpected, IOError, TimeoutError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { printError, printLine } from "./terminal.ts";
import {
  collectNotices,
  keptPart,
  MAX_REGISTRY_ANSWER,
  readLimited,
  renderNotices,
} from "./packageNotices.ts";
import {
  cachedLookup,
  cacheKey,
  LICENSE_CACHE_PATH,
  type LicenseLookup,
  loadLicenseCache,
  renderLicenseCache,
  saveLicenseCache,
} from "./licenseCache.ts";

/**
 * SPDX identifiers that may be combined with an AGPL-3.0 work.
 */
export const COMPATIBLE_LICENSES: readonly string[] = [
  "0BSD",
  "AGPL-3.0",
  "AGPL-3.0-only",
  "AGPL-3.0-or-later",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC0-1.0",
  "CC-BY-4.0",
  "GPL-3.0",
  "GPL-3.0-only",
  "GPL-3.0-or-later",
  "ISC",
  "LGPL-3.0",
  "LGPL-3.0-only",
  "LGPL-3.0-or-later",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Python-2.0",
  "Unlicense",
  "Zlib",
];

/**
 * JSR scopes whose packages are all under a compatible license (checked by hand).
 */
export const TRUSTED_JSR_SCOPES: Readonly<Record<string, string>> = {
  "@std": "MIT",
  "@deno": "MIT",
};

/**
 * npm packages whose registry entry names no license, each with the license its own license file
 * states, read by hand. khroma, which Mermaid uses for its colors (#1263), ships an MIT license
 * file, but its `package.json` lost the field at version 2.0.0. Keyed by `name@version`, so a new
 * version is read again by hand before it passes.
 */
export const CHECKED_NPM_LICENSES: ReadonlyMap<string, string> = new Map([
  ["khroma@2.1.0", "MIT"],
]);

/**
 * The license read by hand for an npm package whose registry entry names none, or undefined.
 */
export function checkedLicense(name: string, version: string): string | undefined {
  return CHECKED_NPM_LICENSES.get(`${name}@${version}`);
}

/**
 * True when an SPDX expression is acceptable. `A OR B` passes when either side does,
 * `A AND B` when both do; brackets are read left to right.
 */
export function isCompatible(expression: string): boolean {
  const cleaned = expression.trim().replace(/^\((.*)\)$/, "$1").trim();
  if (cleaned === "") return false;
  if (/\s+OR\s+/.test(cleaned)) return cleaned.split(/\s+OR\s+/).some(isCompatible);
  if (/\s+AND\s+/.test(cleaned)) return cleaned.split(/\s+AND\s+/).every(isCompatible);
  return COMPATIBLE_LICENSES.includes(cleaned.replace(/\+$/, "-or-later"));
}

/**
 * One locked package.
 */
export interface LockedPackage {
  readonly registry: "npm" | "jsr";
  readonly name: string;
  readonly version: string;
}

/**
 * Splits a lockfile key such as `@scope/name@1.2.3` or `name@1.2.3_peer@2`.
 */
export function splitKey(key: string): { name: string; version: string } | undefined {
  const match = /^((?:@[^/@]+\/)?[^/@]+)@([^_]+)/.exec(key);
  return match === null ? undefined : { name: match[1] ?? "", version: match[2] ?? "" };
}

/**
 * One registry's packages in a deno.lock, keyed by `name@version`. Only the keys are read.
 */
const LOCK_SECTION = dictionary(unknownValue(), { max: 100_000 });

/**
 * The npm section of a deno.lock, read on its own so a malformed one is skipped without losing
 * the JSR section.
 */
const NPM_SECTION = fieldsOf({ npm: LOCK_SECTION });

/**
 * The JSR section of a deno.lock, read on its own.
 */
const JSR_SECTION = fieldsOf({ jsr: LOCK_SECTION });

/**
 * Lists the packages in a parsed deno.lock. A missing or malformed section lists none.
 */
export function lockedPackages(lock: unknown): LockedPackage[] {
  const npm = check(NPM_SECTION, lock);
  const jsr = check(JSR_SECTION, lock);
  const sections = [
    { registry: "npm", keys: npm.ok ? Object.keys(npm.value.npm) : [] },
    { registry: "jsr", keys: jsr.ok ? Object.keys(jsr.value.jsr) : [] },
  ] as const;
  const found: LockedPackage[] = [];
  for (const { registry, keys } of sections) {
    for (const key of keys) {
      const parts = splitKey(key);
      if (parts !== undefined) found.push({ registry, ...parts });
    }
  }
  return found;
}

/**
 * The license an npm registry entry names: an SPDX expression, or an older entry's object
 * with the expression in its `type`.
 */
const NPM_LICENSE = fieldsOf({
  license: union([text({ max: 1_000 }), fieldsOf({ type: text({ max: 1_000 }) })]),
});

/**
 * The license an npm registry entry names, or undefined when it names none in a known form.
 */
export function licenseOf(entry: unknown): string | undefined {
  const read = check(NPM_LICENSE, entry);
  if (!read.ok) return undefined;
  const license = read.value.license;
  return typeof license === "string" ? license : license.type;
}

/**
 * How long the npm registry may take to answer for one version before the check gives up on it.
 */
export const REGISTRY_TIMEOUT_MS = 15_000;

/**
 * How the check reaches the npm registry: `fetch` unless a test gives another. The signal ends
 * the request after `REGISTRY_TIMEOUT_MS`.
 */
export type RegistryFetch = (address: string, signal: AbortSignal) => Promise<Response>;

/**
 * Reaches the registry with `fetch`.
 */
const fetchRegistry: RegistryFetch = (address, signal) => fetch(address, { signal });

/**
 * The failures a registry lookup reports as a problem with the package named, rather than
 * stopping the check: the registry unreachable, slow or answering in a form it should not.
 */
const LOOKUP_FAILURES = [IOError, TimeoutError, FormatError];

/**
 * Asks the registry for one version's entry, turning a network failure into an IOError and a
 * request past its time into a TimeoutError, each naming the package.
 */
async function requestEntry(
  name: string,
  version: string,
  fetcher: RegistryFetch,
): Promise<Response> {
  const address = `https://registry.npmjs.org/${name.replace("/", "%2F")}/` +
    encodeURIComponent(version);
  try {
    return await fetcher(address, AbortSignal.timeout(REGISTRY_TIMEOUT_MS));
  } catch (error) {
    ignoreExpected(error, TypeError, DOMException);
    if (isTimeout(error)) throw lateAnswer(`${name}@${version}`, error);
    throw new IOError({
      message: `the npm registry could not be reached for ${name}@${version}`,
      cause: error,
    });
  }
}

/**
 * Whether `error` is the abort `AbortSignal.timeout` raises, which `fetch` throws while waiting
 * for the headers and the body's reader throws while the body streams.
 */
function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

/**
 * The TimeoutError for a registry that took longer than `REGISTRY_TIMEOUT_MS` over `label`.
 */
function lateAnswer(label: string, cause: unknown): TimeoutError {
  return new TimeoutError({
    message: `the npm registry did not answer for ${label} within ${REGISTRY_TIMEOUT_MS / 1000} s`,
    cause,
  });
}

/**
 * Reads a version entry's body under `MAX_REGISTRY_ANSWER`, turning a connection lost while it
 * streams into an IOError that says what was being read, and a body still streaming when the
 * request's time ran out into a TimeoutError naming the package.
 */
async function readEntry(
  response: Response,
  label: string,
  what: string,
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return await readLimited(response, MAX_REGISTRY_ANSWER, what);
  } catch (error) {
    ignoreExpected(error, TypeError, DOMException);
    if (isTimeout(error)) throw lateAnswer(label, error);
    throw new IOError({ message: `the connection was lost while reading ${what}`, cause: error });
  }
}

/**
 * Reads the license of an npm package version from the registry: undefined when the registry
 * has no such version or its entry names no license. A registry that cannot be reached, answers
 * with an error or sends more than `MAX_REGISTRY_ANSWER` bytes or text that is not JSON throws
 * an IOError, TimeoutError or FormatError naming the package.
 */
export async function npmLicense(
  name: string,
  version: string,
  fetcher: RegistryFetch = fetchRegistry,
): Promise<string | undefined> {
  const response = await requestEntry(name, version, fetcher);
  if (response.status === 404) {
    await response.body?.cancel();
    return undefined;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new IOError({
      message: `the npm registry answered ${response.status} for ${name}@${version}`,
    });
  }
  const what = `the npm registry's entry for ${name}@${version}`;
  const body = await readEntry(response, `${name}@${version}`, what);
  try {
    return licenseOf(JSON.parse(new TextDecoder().decode(body)));
  } catch (error) {
    ignoreExpected(error, SyntaxError);
    throw new FormatError({ message: `${what} is not JSON`, cause: error });
  }
}

/**
 * A lookup that, once a lookup has failed as `LOOKUP_FAILURES` name, fails every later one at
 * once with an IOError that says why, rather than waiting on a registry that is down once per
 * package.
 */
export function stopAfterFailure(lookup: LicenseLookup): LicenseLookup {
  let failure: string | undefined;
  return async (name, version) => {
    if (failure !== undefined) {
      throw new IOError({ message: `not looked up, since ${failure}` });
    }
    try {
      return await lookup(name, version);
    } catch (error) {
      ignoreExpected(error, ...LOOKUP_FAILURES);
      failure = error instanceof Error ? error.message : String(error);
      throw error;
    }
  };
}

/**
 * The problem a JSR package raises, if any: only scopes checked by hand are trusted.
 */
function jsrProblem(pkg: LockedPackage): string | undefined {
  const scope = pkg.name.split("/")[0] ?? "";
  if (Object.hasOwn(TRUSTED_JSR_SCOPES, scope)) return undefined;
  return `jsr:${pkg.name}@${pkg.version}: scope ${scope} has not been checked; add it to TRUSTED_JSR_SCOPES once its license is confirmed`;
}

/**
 * The problem an npm package raises, if any: no license, one not compatible with AGPL-3.0, or a
 * lookup that failed, named with the package and how to recover.
 */
async function npmProblem(pkg: LockedPackage, lookup: LicenseLookup): Promise<string | undefined> {
  const label = `npm:${pkg.name}@${pkg.version}`;
  let license: string | undefined;
  try {
    license = (await lookup(pkg.name, pkg.version)) ?? checkedLicense(pkg.name, pkg.version);
  } catch (error) {
    ignoreExpected(error, ...LOOKUP_FAILURES);
    const reason = error instanceof Error ? error.message : String(error);
    // A malformed answer is the registry's to fix; a connection is the person's.
    const advice = error instanceof FormatError
      ? "run again later"
      : "check the connection and run again";
    return `${label}: ${reason}; ${advice}`;
  }
  if (license === undefined) return `${label}: no license found`;
  if (!isCompatible(license)) return `${label}: ${license} is not compatible with AGPL-3.0`;
  return undefined;
}

/**
 * Checks every locked package; returns one problem per package that fails, a lookup that
 * failed among them.
 */
export async function checkLicenses(
  packages: readonly LockedPackage[],
  lookup: LicenseLookup = npmLicense,
): Promise<string[]> {
  const problems: string[] = [];
  for (const pkg of packages) {
    const problem = pkg.registry === "jsr" ? jsrProblem(pkg) : await npmProblem(pkg, lookup);
    if (problem !== undefined) problems.push(problem);
  }
  return problems;
}

/**
 * Reads the lock file under `root`; a missing one holds no packages.
 */
async function readLock(root: string): Promise<unknown> {
  try {
    return JSON.parse(await Deno.readTextFile(join(root, "deno.lock")));
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return {};
  }
}

/**
 * Writes `THIRD_PARTY_NOTICES.md` under `root` for every locked package (`--notices`), keeping
 * the typefaces above its packages heading; writes nothing when any package cannot be read.
 */
async function writeNotices(root: string, packages: readonly LockedPackage[]): Promise<void> {
  const path = join(root, "THIRD_PARTY_NOTICES.md");
  let existing = "";
  try {
    existing = await Deno.readTextFile(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  const { notices, problems } = await collectNotices(packages);
  if (problems.length > 0) {
    printError(`Notices: ${problems.length} problem(s)\n${problems.join("\n")}`);
    Deno.exit(1);
  }
  await Deno.writeTextFile(path, renderNotices(keptPart(existing), notices));
  printLine(`Notices: ${notices.length} packages written to THIRD_PARTY_NOTICES.md.`);
}

/**
 * Keeps the answers for the packages `deno.lock` still pins, when they differ from what the
 * cache held. A cache that cannot be saved is logged and the check goes on, since the answers
 * were only kept to save the next run its lookups.
 */
async function keepAnswers(
  root: string,
  packages: readonly LockedPackage[],
  loaded: ReadonlyMap<string, string>,
  answers: ReadonlyMap<string, string>,
): Promise<void> {
  const locked = new Set(packages.map((pkg) => cacheKey(pkg.name, pkg.version)));
  const kept = new Map([...answers].filter(([key]) => locked.has(key)));
  if (renderLicenseCache(kept) === renderLicenseCache(loaded)) return;
  try {
    await saveLicenseCache(root, kept);
  } catch (error) {
    const failure = logFailure(error);
    printError(`Licenses: the answers were not kept in ${LICENSE_CACHE_PATH}: ${failure.message}`);
  }
}

if (import.meta.main) {
  const notices = Deno.args.includes("--notices");
  const root = Deno.args.find((argument) => !argument.startsWith("--")) ?? Deno.cwd();
  const packages = lockedPackages(await readLock(root));
  const loaded = await loadLicenseCache(root);
  const answers = new Map(loaded);
  const problems = await checkLicenses(
    packages,
    cachedLookup(answers, stopAfterFailure(npmLicense)),
  );
  await keepAnswers(root, packages, loaded, answers);
  if (problems.length > 0) {
    printError(`Licenses: ${problems.length} problem(s)\n${problems.join("\n")}`);
    Deno.exit(1);
  }
  printLine(`Licenses: ${packages.length} packages, all compatible with AGPL-3.0.`);
  if (notices) await writeNotices(root, packages);
}
