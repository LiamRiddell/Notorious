/**
 * @module
 * The logic of the UI gate in `deno task verify` (ADR-0570): which
 * changed files are UI files, which stories draw them, which rendered findings block a change and
 * which only report, and the baseline of known violations in `tools/uiBaseline.json`.
 *
 * The runner that builds Storybook, starts `deno task ui:check` and prints the verdict is
 * `tools/uiGateRun.ts`; everything here is a pure function over its inputs, so it is tested
 * without a browser.
 */
import {
  boolean,
  check,
  dictionary,
  type Infer,
  list,
  literal,
  object,
  oneOf,
  text,
} from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";

/**
 * Where the baseline of known violations is kept, relative to the repository.
 */
export const BASELINE_PATH = "tools/uiBaseline.json";

/**
 * The rules whose findings block a change, because the research found no false finding of them
 * in the held-out survey and the mutation proof catches 80 percent or more of injected defects
 * ([report](../docs/research/ui-quality/report.md), sections 5 and 6). A rule joins this list
 * only with an ADR that cites a measured false positive rate; a rule never leaves it by
 * being loosened. Every other rule prints in the report a pull request description answers.
 */
export const BLOCKING_RULES: readonly string[] = Object.freeze([
  "native-disabled",
  "no-name",
  "low-contrast",
  "token-color",
  "token-radius",
]);

/**
 * The most stories one gate run draws. Two variants without the walks take about five seconds a
 * story, so forty stories take a few minutes; past this the run draws the first of them and says
 * so, never silently.
 */
export const MOST_STORIES = 40;

/**
 * The folders whose files a person sees: the UI kit and its tokens, the app, the canvas and every
 * plugin's package.
 */
const UI_FOLDERS: readonly RegExp[] = [
  /^packages\/ui\//,
  /^packages\/(app|canvas|plugin-[a-z-]+)\/(src|stories)\//,
  /^packages\/plugins\//,
];

/**
 * Files in those folders that draw nothing: tests, type declarations and documentation.
 */
const NOT_UI_FILE = /(\.test\.tsx?|\.d\.ts|\.md|\.json)$|\/tests?\//;

/**
 * True for a file whose change can change what a person sees, so the gate runs for it.
 */
export function isUiFile(path: string): boolean {
  const normal = path.replaceAll("\\", "/");
  if (/\.stories\.tsx?$/.test(normal)) return UI_FOLDERS.some((folder) => folder.test(normal));
  if (NOT_UI_FILE.test(normal)) return false;
  return UI_FOLDERS.some((folder) => folder.test(normal)) && /\.(tsx?|css)$/.test(normal);
}

/**
 * One entry of Storybook's `index.json` as the gate reads it.
 */
export interface StoryEntry {
  readonly importPath: string;
}

function withoutExtension(file: string): string {
  return file.replace(/\.stories\.tsx?$/, "").replace(/\.(tsx?|css)$/, "");
}

function repositoryPath(importPath: string): string {
  return importPath.replace(/^(\.\.\/)+/, "").replace(/^\.\//, "");
}

/**
 * The package folder of a repository path (`packages/app`), or an empty string.
 */
function packageOf(path: string): string {
  return /^(packages\/[^/]+)\//.exec(path)?.[1] ?? "";
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * True when `file` is a kit or token file: any file of `packages/ui` outside its stories, which
 * every kit story draws.
 */
function isKitFile(file: string): boolean {
  return file.startsWith("packages/ui/") && !file.startsWith("packages/ui/stories/");
}

/**
 * True when a change to `file` reaches the story file directly: the story file itself, or a
 * component of the same package whose name is the story's (`src/home/Bar.tsx` and
 * `stories/bar.stories.tsx`, compared without case).
 */
function touches(file: string, storyFile: string): boolean {
  if (file === storyFile) return true;
  if (packageOf(file) === "" || packageOf(file) !== packageOf(storyFile)) return false;
  if (!storyFile.includes("/stories/") || file.includes("/stories/")) return false;
  return withoutExtension(baseName(file)).toLowerCase() ===
    withoutExtension(baseName(storyFile)).toLowerCase();
}

/**
 * True when the story's source reaches the component more widely: it imports the file by a
 * relative path, or names the component's file name as a whole word (a story that imports a
 * harness which imports the component still names it).
 */
function mentions(file: string, storyFile: string, source: string): boolean {
  if (packageOf(file) !== packageOf(storyFile) || file.includes("/stories/")) return false;
  const stem = withoutExtension(baseName(file));
  if (relativeImports(storyFile, source).includes(withoutExtension(file))) return true;
  return stem.length >= 4 && new RegExp(`\\b${stem.replace(/[^A-Za-z0-9_]/g, "")}\\b`).test(source);
}

/**
 * The repository paths a story file imports by a relative specifier, without extensions: an import
 * of `./Bar.tsx`, `./Bar.ts` or `./Bar` from `packages/app/src/home/Home.stories.tsx` is
 * `packages/app/src/home/Bar`. Package names (`@notorious/...`) are not resolved.
 */
export function relativeImports(storyFile: string, source: string): string[] {
  const folder = storyFile.slice(0, storyFile.lastIndexOf("/")).split("/");
  const found: string[] = [];
  for (const match of source.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
    const parts = [...folder];
    for (const part of (match[1] ?? "").split("/")) {
      if (part === "..") parts.pop();
      else if (part !== "." && part !== "") parts.push(part);
    }
    found.push(withoutExtension(parts.join("/")));
  }
  return found;
}

/**
 * `count` items spread evenly and deterministically over `items`, in order: the first, then every
 * `items.length / count` th. Fewer items than `count` come back whole.
 */
export function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  const out: T[] = [];
  for (let index = 0; index < count; index++) {
    const item = items[Math.floor(index * items.length / count)];
    if (item !== undefined) out.push(item);
  }
  return out;
}

/**
 * The ids of the stories a change to `changed` can alter, and how many there were before the cap.
 * First the stories the files reach directly (a changed story file, and the story named for a
 * changed component), all kept unless they alone pass the cap. Then the wider reach, in id order and cut with `spread` so the cap
 * samples it evenly instead of taking the first stories alphabetically: the stories whose file
 * imports or names a changed component (`sources` maps a story file to its text), and for a kit
 * or token file the kit's stories. A story's id is also its own prefix, so each can be passed to
 * `ui:check --stories`.
 */
export function storiesFor(
  changed: readonly string[],
  entries: Readonly<Record<string, StoryEntry>>,
  most: number = MOST_STORIES,
  sources: Readonly<Record<string, string>> = {},
): { readonly ids: string[]; readonly total: number } {
  const files = changed.map((path) => path.replaceAll("\\", "/")).filter(isUiFile);
  const direct: string[] = [], wide: string[] = [];
  for (const id of Object.keys(entries).sort()) {
    const storyFile = repositoryPath(entries[id]?.importPath ?? "");
    const source = Object.hasOwn(sources, storyFile) ? sources[storyFile] ?? "" : "";
    if (files.some((file) => touches(file, storyFile))) direct.push(id);
    else if (
      files.some((file) =>
        (isKitFile(file) && storyFile.startsWith("packages/ui/stories/")) ||
        mentions(file, storyFile, source)
      )
    ) wide.push(id);
  }
  const kept = spread(direct, most);
  const ids = [...kept, ...spread(wide, most - kept.length)];
  return { ids, total: direct.length + wide.length };
}

/**
 * One finding of a `ui:check` JSON report, as far as the gate reads it.
 */
const FINDING = object({
  rule: text({ max: 200 }),
  category: text({ max: 200 }),
  severity: oneOf(["error", "warning"]),
  path: text({ max: 4_000 }),
  message: text({ max: 4_000 }),
  hint: text({ max: 4_000 }),
  variant: text({ max: 200 }),
  target: text({ max: 1_000 }),
});

const REPORT = object({
  findings: list(FINDING, { max: 1_000_000 }),
  failures: list(
    object({
      target: text({ max: 1_000 }),
      variant: text({ max: 200 }),
      reason: text({ max: 4_000 }),
    }),
    {
      max: 100_000,
    },
  ),
});

/**
 * One finding of a report.
 */
export type GateFinding = Infer<typeof FINDING>;

/**
 * What the gate reads of a `ui:check` report: its findings, its failed targets and the stories it
 * drew.
 */
export interface GateReport {
  readonly findings: readonly GateFinding[];
  readonly failures: readonly { readonly target: string; readonly reason: string }[];
  readonly targets: readonly string[];
}

/**
 * Reads a report's text through its schema; text that is not a report is an error, never an
 * empty pass.
 */
export function readReport(source: string, drawn: readonly string[]): GateReport {
  const parsed: unknown = JSON.parse(source);
  // The report holds more than the gate reads (pictures, variants); the schema reads only its part.
  const part = typeof parsed === "object" && parsed !== null
    ? { findings: ownValue(parsed, "findings"), failures: ownValue(parsed, "failures") }
    : parsed;
  const read = check(REPORT, part, "report");
  if (!read.ok) {
    throw new FormatError({ message: `the ui:check report is not readable: ${read.problem.path}` });
  }
  return { ...read.value, targets: drawn };
}

function ownValue(source: object, name: string): unknown {
  return Object.hasOwn(source, name) ? Object.getOwnPropertyDescriptor(source, name)?.value : null;
}

/**
 * The key two findings share when they are the same known violation: the rule and the element,
 * with the variant left out, because one defect is drawn in up to five variants.
 */
export function violationKey(finding: { readonly rule: string; readonly path: string }): string {
  return `${finding.rule}|${finding.path}`;
}

/**
 * The violations of the baseline: for each story, the blocking violations it held when it was
 * seeded.
 */
export type Violations = Record<string, string[]>;

/**
 * The baseline file. `seeded` names the stories whose violations the file holds; a story outside
 * it has not been drawn for the baseline yet, so its findings only report until `complete` is
 * true, which says every story that exists was seeded and any story outside `seeded` is new code.
 */
export interface Baseline {
  readonly complete: boolean;
  readonly seeded: readonly string[];
  readonly violations: Violations;
}

/**
 * The variants the gate draws and judges: the two where a color or a token can differ. The other
 * three (longer words, right to left, 800 by 600) are in the author's own `ui:check` run.
 */
export const GATE_VARIANTS: readonly string[] = Object.freeze(["light", "dark"]);

const BASELINE = object({
  version: literal(1),
  complete: boolean(),
  seeded: list(text({ max: 1_000 }), { max: 100_000 }),
  violations: dictionary(list(text({ max: 4_100 }), { max: 10_000 }), { max: 100_000 }),
});

/**
 * Reads the baseline's text; a file that is not a baseline is an error.
 */
export function readBaseline(source: string): Baseline {
  const read = check(BASELINE, JSON.parse(source), "baseline");
  if (!read.ok) {
    throw new FormatError({
      message: `${BASELINE_PATH}: ${read.problem.path} ${read.problem.message}`,
    });
  }
  const violations: Violations = Object.create(null);
  for (const [story, keys] of Object.entries(read.value.violations)) violations[story] = [...keys];
  return { complete: read.value.complete, seeded: [...read.value.seeded], violations };
}

/**
 * An empty baseline: nothing seeded, so nothing blocks yet.
 */
export function emptyBaseline(): Baseline {
  return { complete: false, seeded: [], violations: Object.create(null) };
}

/**
 * The baseline as written to its file: stories and keys sorted, one entry a line.
 */
export function baselineText(baseline: Baseline): string {
  const stories = Object.keys(baseline.violations)
    .filter((story) => (baseline.violations[story]?.length ?? 0) > 0).sort();
  const entries = stories.map((story) => {
    const keys = [...new Set(baseline.violations[story] ?? [])].sort();
    return `    ${JSON.stringify(story)}: [\n${
      keys.map((key) => `      ${JSON.stringify(key)}`).join(",\n")
    }\n    ]`;
  });
  const seeded = [...new Set(baseline.seeded)].sort()
    .map((story) => `    ${JSON.stringify(story)}`).join(",\n");
  return `{\n  "version": 1,\n  "complete": ${baseline.complete},\n  "seeded": [\n${seeded}\n  ],\n` +
    `  "violations": {\n${entries.join(",\n")}\n  }\n}\n`;
}

/**
 * How a run stands against the baseline.
 */
export interface Verdict {
  /**
   * Errors of blocking rules that the baseline does not hold, in a story it covers: they fail the
   * gate.
   */
  readonly blocking: readonly GateFinding[];
  /**
   * Findings of any other rule, warnings, and the errors of a story the baseline does not cover
   * yet: printed for the pull request description to answer.
   */
  readonly report: readonly GateFinding[];
  /**
   * How many blocking errors the baseline already holds.
   */
  readonly known: number;
  /**
   * Baseline entries of the stories this run drew that no finding matches any more: fixed code,
   * which `--shrink` takes off the file.
   */
  readonly stale: readonly { readonly story: string; readonly key: string }[];
  /**
   * The drawn stories the baseline does not cover yet.
   */
  readonly unseeded: readonly string[];
}

/**
 * Sorts a run's findings into those that block, those that report, and the baseline's stale entries.
 */
export function judge(
  report: GateReport,
  baseline: Baseline,
  blocking: readonly string[] = BLOCKING_RULES,
): Verdict {
  // Each finding is blocking (an error of a blocking rule in a gate variant of a covered story),
  // and then known (the baseline holds it) or new; anything else only reports. `seen` remembers
  // what this run drew, so the stale pass can tell a baseline entry the code lost from one of a
  // story not drawn.
  const seeded = new Set(baseline.seeded);
  const covers = (story: string) => baseline.complete || seeded.has(story);
  const blockingFindings: GateFinding[] = [], reported: GateFinding[] = [];
  const seen = new Set<string>();
  let known = 0;
  for (const finding of report.findings) {
    const key = violationKey(finding);
    const isBlocking = finding.severity === "error" && blocking.includes(finding.rule) &&
      GATE_VARIANTS.includes(finding.variant) && covers(finding.target);
    if (!isBlocking) {
      reported.push(finding);
      continue;
    }
    seen.add(`${finding.target}\u0000${key}`);
    if (
      Object.hasOwn(baseline.violations, finding.target) &&
      baseline.violations[finding.target]?.includes(key)
    ) {
      known++;
    } else if (!blockingFindings.some((one) => same(one, finding))) {
      blockingFindings.push(finding);
    }
  }
  const stale: { story: string; key: string }[] = [];
  for (const story of report.targets) {
    if (!Object.hasOwn(baseline.violations, story)) continue;
    for (const key of baseline.violations[story] ?? []) {
      if (!seen.has(`${story}\u0000${key}`)) stale.push({ story, key });
    }
  }
  const unseeded = baseline.complete ? [] : report.targets.filter((story) => !seeded.has(story));
  return { blocking: blockingFindings, report: reported, known, stale, unseeded };
}

function same(left: GateFinding, right: GateFinding): boolean {
  return left.target === right.target && violationKey(left) === violationKey(right);
}

/**
 * The baseline with the stale entries taken off. It never adds an entry.
 */
export function shrunk(baseline: Baseline, stale: Verdict["stale"]): Baseline {
  const gone = new Set(stale.map((entry) => `${entry.story}\u0000${entry.key}`));
  const violations: Violations = Object.create(null);
  for (const [story, keys] of Object.entries(baseline.violations)) {
    violations[story] = keys.filter((key) => !gone.has(`${story}\u0000${key}`));
  }
  return { ...baseline, violations };
}

/**
 * What `current` adds to `base` (the baseline of the branch's base) that it may not: a violation
 * in a story `base` already covered, or a `complete` that was true turned false. A story `base` did
 * not cover may gain its violations once, when it is seeded.
 */
export function grown(base: Baseline, current: Baseline): string[] {
  const added: string[] = [];
  const covered = new Set(base.seeded);
  for (const [story, keys] of Object.entries(current.violations)) {
    if (!base.complete && !covered.has(story)) continue;
    const before = Object.hasOwn(base.violations, story) ? base.violations[story] ?? [] : [];
    for (const key of keys) if (!before.includes(key)) added.push(`${story}: ${key}`);
  }
  if (base.complete && !current.complete) added.push("complete: true turned false");
  for (const story of base.seeded) {
    if (!current.seeded.includes(story)) added.push(`seeded: ${story} was taken off`);
  }
  return added.sort();
}

/**
 * One full run's contribution to the baseline: the stories it drew (those it reached) and their
 * blocking errors in the gate variants.
 */
export interface SeedRun {
  readonly report: GateReport;
  readonly stories: readonly string[];
}

/**
 * The baseline extended with the stories of `runs`: it adds the coverage and the violations of
 * stories not seeded yet, and never touches a story already seeded. A story the run did not
 * reach (a failed target) is not seeded.
 */
export function seedBaseline(
  existing: Baseline,
  runs: readonly SeedRun[],
  blocking: readonly string[] = BLOCKING_RULES,
): Baseline {
  const seeded = new Set(existing.seeded);
  const violations: Violations = Object.create(null);
  Object.assign(violations, existing.violations);
  for (const run of runs) {
    const failed = new Set(run.report.failures.map((failure) => failure.target));
    const fresh = new Set(run.stories.filter((story) => !seeded.has(story) && !failed.has(story)));
    for (const finding of run.report.findings) {
      if (!fresh.has(finding.target) || finding.severity !== "error") continue;
      if (!blocking.includes(finding.rule) || !GATE_VARIANTS.includes(finding.variant)) continue;
      const keys = (violations[finding.target] ??= []);
      const key = violationKey(finding);
      if (!keys.includes(key)) keys.push(key);
    }
    for (const story of fresh) seeded.add(story);
  }
  return { complete: existing.complete, seeded: [...seeded], violations };
}
