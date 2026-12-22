/**
 * @module
 *
 * The gate that keeps the interface translatable (ADR-0272, #1057). It reads every TypeScript file
 * under `packages/app/src/` with the `notorious/no-literal-strings` lint rule and compares the
 * person-facing strings it finds with `tools/i18nBaseline.json`, the strings that were written into
 * the code when the gate was added. A string not in the baseline fails the gate: say it with
 * `translate`/`useTranslate` and an English message instead. A baseline entry the code no longer
 * holds also fails, until it is removed with `--shrink`, so the baseline only ever gets shorter as
 * screens move to the catalog. `--shrink` never adds an entry.
 *
 * Deno runs a lint plugin in process only under `deno test`, so the gate is the test
 * `tools/tests/i18nGate.test.ts`: `deno task verify` runs it with the other tests, and
 * `deno task i18n` runs it alone (takes stale entries off the
 * baseline).
 */
import { fromFileUrl, join, relative, SEPARATOR } from "@std/path";
import { check, dictionary, literal, number, object } from "@notorious/validation";
import plugin, { FORMATTING_RULE_NAME, readsFile, RULE_NAME } from "./lint/literalStrings.ts";
import {
  fallbackWhenExpected,
  FormatError,
  InvalidOperationError,
} from "@notorious/validation/errors";

/**
 * The folder the gate reads.
 */
export const GATED_FOLDER = "packages/app/src";

/**
 * Where the baseline is kept, relative to the repository.
 */
export const BASELINE_PATH = "tools/i18nBaseline.json";

/**
 * The baseline: for each file, each string written in it and how many times.
 */
const BASELINE = object({
  version: literal(1),
  strings: dictionary(
    dictionary(number({ min: 1, max: 10_000, whole: true }), { max: 5_000 }),
    { max: 2_000 },
  ),
});

/**
 * Each file's strings and how many times each is written.
 */
export type Strings = Record<string, Record<string, number>>;

/**
 * One string written in a file, with where.
 */
export interface Finding {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

/**
 * The person-facing strings the rule finds in one file's source.
 */
export function findStrings(file: string, source: string): Finding[] {
  if (!readsFile(file)) return [];
  const found = Deno.lint.runPlugin(plugin, file, source).filter((diagnostic) =>
    diagnostic.id === `notorious/${RULE_NAME}`
  );
  return found.map((diagnostic) => {
    const quoted = diagnostic.message;
    const parsed: unknown = JSON.parse(quoted);
    return {
      file,
      line: source.slice(0, diagnostic.range[0]).split("\n").length,
      text: typeof parsed === "string" ? parsed.replace(/\s+/g, " ").trim() : quoted,
    };
  });
}

/**
 * The places one file calls `Intl` or `toLocaleString` directly, as findings whose text is the
 * method; there is no baseline for these, so any one fails the gate.
 */
export function findFormatting(file: string, source: string): Finding[] {
  if (!readsFile(file)) return [];
  const found = Deno.lint.runPlugin(plugin, file, source).filter((diagnostic) =>
    diagnostic.id === `notorious/${FORMATTING_RULE_NAME}`
  );
  return found.map((diagnostic) => {
    const parsed: unknown = JSON.parse(diagnostic.message);
    return {
      file,
      line: source.slice(0, diagnostic.range[0]).split("\n").length,
      text: typeof parsed === "string" ? parsed : diagnostic.message,
    };
  });
}

/**
 * The findings of many files counted by file and string.
 */
export function countStrings(findings: readonly Finding[]): Strings {
  const out: Strings = Object.create(null);
  for (const finding of findings) {
    const file = (out[finding.file] ??= Object.create(null));
    file[finding.text] = (file[finding.text] ?? 0) + 1;
  }
  return out;
}

/**
 * How the findings stand against the baseline.
 */
export interface Comparison {
  /**
   * Findings beyond what the baseline allows: new strings, or a string written more often.
   */
  readonly added: Finding[];
  /**
   * Baseline entries the code no longer holds, as `file`, `text` and how many.
   */
  readonly stale: { readonly file: string; readonly text: string; readonly count: number }[];
}

/**
 * Compares the findings with the baseline.
 */
export function compare(findings: readonly Finding[], baseline: Strings): Comparison {
  const seen = new Map<string, number>();
  const added: Finding[] = [];
  for (const finding of findings) {
    const key = `${finding.file}\u0000${finding.text}`;
    const used = (seen.get(key) ?? 0) + 1;
    seen.set(key, used);
    const allowed = Object.hasOwn(baseline, finding.file)
      ? baseline[finding.file]?.[finding.text] ?? 0
      : 0;
    if (used > allowed) added.push(finding);
  }
  const stale: Comparison["stale"][number][] = [];
  for (const [file, texts] of Object.entries(baseline)) {
    for (const [text, count] of Object.entries(texts)) {
      const now = seen.get(`${file}\u0000${text}`) ?? 0;
      if (now < count) stale.push({ file, text, count: count - now });
    }
  }
  return { added, stale };
}

/**
 * The baseline with what the code no longer holds taken out; nothing is added.
 */
export function shrunk(findings: readonly Finding[], baseline: Strings): Strings {
  const now = countStrings(findings);
  const out: Strings = Object.create(null);
  for (const [file, texts] of Object.entries(baseline)) {
    for (const [text, count] of Object.entries(texts)) {
      const kept = Math.min(count, now[file]?.[text] ?? 0);
      if (kept > 0) (out[file] ??= Object.create(null))[text] = kept;
    }
  }
  return out;
}

/**
 * The baseline as written to its file: sorted, one string a line.
 */
export function baselineText(strings: Strings): string {
  const lines: string[] = [];
  const files = Object.keys(strings).sort();
  files.forEach((file, fileIndex) => {
    const texts = Object.entries(strings[file] ?? {}).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0
    );
    lines.push(`    ${JSON.stringify(file)}: {`);
    texts.forEach(([text, count], index) => {
      lines.push(`      ${JSON.stringify(text)}: ${count}${index < texts.length - 1 ? "," : ""}`);
    });
    lines.push(`    }${fileIndex < files.length - 1 ? "," : ""}`);
  });
  return `{\n  "version": 1,\n  "strings": {\n${lines.join("\n")}\n  }\n}\n`;
}

/**
 * Reads the baseline file's text; a file that is not a baseline is an error.
 */
export function readBaseline(text: string): Strings {
  const read = check(BASELINE, JSON.parse(text), "baseline");
  if (!read.ok) {
    throw new FormatError({
      message: `${BASELINE_PATH}: ${read.problem.path} ${read.problem.message}`,
    });
  }
  const out: Strings = Object.create(null);
  for (const [file, texts] of Object.entries(read.value.strings)) {
    out[file] = Object.assign(Object.create(null), texts);
  }
  return out;
}

async function listSources(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      const full = join(folder, entry.name);
      if (entry.isDirectory) await walk(full);
      else if (entry.isFile && /\.tsx?$/.test(entry.name)) {
        out.push(relative(root, full).split(SEPARATOR).join("/"));
      }
    }
  };
  await walk(join(root, GATED_FOLDER));
  return out.sort();
}

/**
 * Every direct use of `Intl` or `toLocaleString` under the gated folder.
 */
export async function findAllFormatting(root: string): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const file of await listSources(root)) {
    out.push(...findFormatting(file, await Deno.readTextFile(join(root, file))));
  }
  return out;
}

/**
 * Every finding under the gated folder.
 */
export async function findAll(root: string): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const file of await listSources(root)) {
    out.push(...findStrings(file, await Deno.readTextFile(join(root, file))));
  }
  return out;
}

/**
 * The repository this gate belongs to.
 */
export const REPOSITORY_ROOT: string = fromFileUrl(new URL("../", import.meta.url));

/**
 * Writes the first baseline, from everything the code says now. It refuses when a baseline
 * exists: the baseline only shrinks, and a string is never added to it.
 */
export async function writeFirstBaseline(root: string): Promise<number> {
  const path = join(root, BASELINE_PATH);
  const exists = await Deno.stat(path).then(
    () => true,
    (error: unknown) => fallbackWhenExpected(error, false, Deno.errors.NotFound),
  );
  if (exists) {
    throw new InvalidOperationError({
      message: `${BASELINE_PATH} exists; the baseline only shrinks`,
    });
  }
  const findings = await findAll(root);
  await Deno.writeTextFile(path, baselineText(countStrings(findings)));
  return findings.length;
}
