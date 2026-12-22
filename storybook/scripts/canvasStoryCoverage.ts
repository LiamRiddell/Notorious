/**
 * @module
 * Which story plays each canvas part and each audited canvas interaction (#1377, the 0.8.0
 * Storybook goal). The list is kept in storybook/canvasCoverage.json: every module in
 * packages/canvas/src is either a part a person sees, with the stories that play it, or a module
 * that draws nothing, with the reason; every row of the audit tables in
 * docs/features/canvas-interactions.md (#21) names the stories that play it. A story is named as
 * `packages/<package>/stories/<file>.stories.tsx#<Export>`, and it counts only when that export
 * is there, has a play function, is not kept out of the tests and pins no theme, so
 * `deno task storybook:test` runs it in light and in dark.
 * storybook/tests/canvasStoryCoverage.test.ts reads the repository with these and fails on any
 * gap, with no browser. Everything here but `readCanvasCoverage` is pure, so each rule is tested
 * on any text.
 */
import { join } from "@std/path";
import { readOptionalText } from "../../tools/optionalPage.ts";
import { type Infer, list, object, read, text } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";

/**
 * The longest text the list holds in one field: longer than any module name, row or reason.
 */
const MAX_FIELD = 600;

/**
 * The most stories one entry names, and the most entries a list holds.
 */
const MAX_STORIES = 40;
const MAX_ENTRIES = 1_000;

/**
 * A story as the list names it: a story file of a package, then `#` and its export's name.
 */
const STORY_REFERENCE =
  /^(packages\/[a-z][a-zA-Z-]*\/stories\/[a-z][a-zA-Z0-9]*\.stories\.tsx)#([A-Z][A-Za-z0-9]*)$/;

/**
 * A module of packages/canvas/src as the list names it: its path inside that folder.
 */
const MODULE_PATH = /^(?:[a-z][a-zA-Z0-9]*\/)*[a-z][a-zA-Z0-9]*\.ts$/;

/**
 * The stories one entry names: at least one, each written as STORY_REFERENCE says.
 */
const STORIES = list(text({ max: MAX_FIELD, pattern: STORY_REFERENCE }), {
  min: 1,
  max: MAX_STORIES,
  unique: true,
});

/**
 * The list of canvas parts and interactions with the stories that play them.
 */
export const CANVAS_COVERAGE = object({
  parts: list(
    object({
      module: text({ max: MAX_FIELD, pattern: MODULE_PATH }),
      part: text({ min: 1, max: MAX_FIELD }),
      stories: STORIES,
    }),
    { max: MAX_ENTRIES },
  ),
  unseen: list(
    object({
      module: text({ max: MAX_FIELD, pattern: MODULE_PATH }),
      why: text({ min: 1, max: MAX_FIELD }),
    }),
    { max: MAX_ENTRIES },
  ),
  interactions: list(
    object({
      section: text({ min: 1, max: MAX_FIELD }),
      interaction: text({ min: 1, max: MAX_FIELD }),
      stories: STORIES,
    }),
    { max: MAX_ENTRIES },
  ),
});

/**
 * The list as it is read.
 */
export type CanvasCoverage = Infer<typeof CANVAS_COVERAGE>;

/**
 * Reads the list from its JSON text, refusing text that is not JSON or not the list's shape.
 */
export function coverageFromJson(json: string): CanvasCoverage {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new FormatError({ message: "storybook/canvasCoverage.json is not JSON", cause: error });
  }
  return read(CANVAS_COVERAGE, value, "canvasCoverage.json");
}

/**
 * One row of an audit table: the section it is under and the interaction it names.
 */
export interface AuditRow {
  /**
   * The `## ` heading the table sits under.
   */
  readonly section: string;
  /**
   * The row's first cell, as written.
   */
  readonly interaction: string;
}

/**
 * The first cell of a table row: the text between its first two pipes, trimmed.
 */
function firstCell(line: string): string {
  const end = line.indexOf("|", 1);
  return (end === -1 ? line.slice(1) : line.slice(1, end)).trim();
}

/**
 * Every row of every audit table in `markdown`: the tables whose header's first cell is
 * `Interaction`, each row with the `## ` section above it. The header and the rule under it are
 * not rows, and a table of another kind is not read.
 */
export function auditRows(markdown: string): AuditRow[] {
  const rows: AuditRow[] = [];
  let section = "";
  let inAudit = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith("## ")) section = line.slice(3).trim();
    if (!line.startsWith("|")) {
      inAudit = false;
      continue;
    }
    const cell = firstCell(line);
    if (cell === "Interaction") inAudit = true;
    else if (inAudit && !/^-+$/.test(cell) && cell.length > 0) {
      rows.push({ section, interaction: cell });
    }
  }
  return rows;
}

/**
 * The sections the audit tables sit under.
 */
export function auditSections(rows: readonly AuditRow[]): Set<string> {
  return new Set(rows.map((row) => row.section));
}

/**
 * A story named in the list: its file from the repository's root and its export's name.
 */
export interface StoryReference {
  readonly file: string;
  readonly story: string;
}

/**
 * The file and export a story reference names, or undefined when it is not written as one.
 */
export function storyReference(reference: string): StoryReference | undefined {
  const match = STORY_REFERENCE.exec(reference);
  if (match === null) return undefined;
  const [, file, story] = match;
  return file === undefined || story === undefined ? undefined : { file, story };
}

/**
 * What the check needs to know of one story.
 */
export interface StoryFacts {
  /**
   * Whether it has a play function: its own, one a helper it spreads gives it, or the file's.
   */
  readonly plays: boolean;
  /**
   * Whether a tag keeps it out of the tests (`!test`), so it never runs.
   */
  readonly skipsTests: boolean;
  /**
   * Whether it pins a theme in its globals, so it runs in that theme alone.
   */
  readonly pinsTheme: boolean;
}

/**
 * A play function in a stretch of story source: `play:`, `play(`, or `play,` and `play }` as
 * shorthand.
 */
const PLAY = /(?<![\w$.])play\s*[:(,}]/;

/**
 * A tag that keeps a story out of the tests.
 */
const SKIPS_TESTS = /tags\s*:\s*\[[^\]]*["']!test["']/;

/**
 * A theme pinned in a story's globals.
 */
const PINS_THEME = /globals\s*:\s*\{[^}]*\btheme\b/;

/**
 * The source of the file's default export, `const meta ... = {` up to the next blank line, or
 * nothing when the file has none written that way.
 */
export function metaSource(source: string): string {
  const start = source.search(/(?:^|\n)const meta\b/);
  if (start === -1) return "";
  const end = source.indexOf("\n};", start);
  return source.slice(start, end === -1 ? undefined : end);
}

/**
 * The source each export of `source` is written in: from `export const Name` to the next export.
 */
export function exportSources(source: string): Map<string, string> {
  const sources = new Map<string, string>();
  const parts = source.split(/\nexport const /);
  for (const part of parts.slice(1)) {
    const name = /^([A-Z][A-Za-z0-9]*)\b/.exec(part)?.[1];
    // A later export of the same name would not compile; the first is kept.
    if (name !== undefined && !sources.has(name)) {
      sources.set(name, part.split(/\n\/\*\*/)[0] ?? "");
    }
  }
  return sources;
}

/**
 * Whether a story's source takes its fields from a helper of the same file that has a play
 * function: the story made by a call (`= helper(`) or spreading one (`...helper(`, `...Helper`),
 * where `helper` is a function or a constant defined in `source` with `play` in it.
 */
function spreadsAPlay(body: string, source: string): boolean {
  for (const match of body.matchAll(/(?:\.\.\.|=\s*)([A-Za-z][A-Za-z0-9]*)\b/g)) {
    const name = match[1];
    if (name === undefined) continue;
    const definition = new RegExp(`\\n(?:export )?(?:async )?(?:function|const) ${name}\\b`)
      .exec(source);
    if (definition === null) continue;
    const rest = source.slice(definition.index + 1);
    const end = rest.search(/\n(?:export |function |const |\/\*\*)/);
    if (PLAY.test(end === -1 ? rest : rest.slice(0, end))) return true;
  }
  return false;
}

/**
 * Every story export of a story file's source, by name, with what the check needs of it.
 */
export function storiesIn(source: string): Map<string, StoryFacts> {
  const meta = metaSource(source);
  const metaPlays = PLAY.test(meta);
  const stories = new Map<string, StoryFacts>();
  for (const [name, body] of exportSources(source)) {
    stories.set(name, {
      plays: metaPlays || PLAY.test(body) || spreadsAPlay(body, source),
      skipsTests: SKIPS_TESTS.test(meta) || SKIPS_TESTS.test(body),
      pinsTheme: PINS_THEME.test(meta) || PINS_THEME.test(body),
    });
  }
  return stories;
}

/**
 * What the check reads from the repository: the list, the audit's rows, the canvas's modules
 * and the stories of each story file the list names (none for a file that is not there).
 */
export interface CoverageInputs {
  readonly coverage: CanvasCoverage;
  readonly rows: readonly AuditRow[];
  readonly modules: readonly string[];
  readonly storyFiles: ReadonlyMap<string, ReadonlyMap<string, StoryFacts>>;
}

/**
 * What is wrong with one story reference, or undefined when it names a story that plays in both
 * themes.
 */
export function storyProblem(
  reference: string,
  storyFiles: ReadonlyMap<string, ReadonlyMap<string, StoryFacts>>,
): string | undefined {
  const named = storyReference(reference);
  if (named === undefined) return `${reference} is not written as file#Export`;
  const stories = storyFiles.get(named.file);
  if (stories === undefined) return `${named.file} is not a story file`;
  const facts = stories.get(named.story);
  if (facts === undefined) return `${named.file} has no story ${named.story}`;
  if (!facts.plays) return `${reference} has no play function`;
  if (facts.skipsTests) return `${reference} is kept out of the tests`;
  if (facts.pinsTheme) return `${reference} pins one theme`;
  return undefined;
}

/**
 * The problems with the modules: one not listed, listed twice, or listed but not there.
 */
export function moduleProblems(coverage: CanvasCoverage, modules: readonly string[]): string[] {
  const problems: string[] = [];
  const listed = [...coverage.parts, ...coverage.unseen].map((entry) => entry.module);
  const counts = new Map<string, number>();
  for (const module of listed) counts.set(module, (counts.get(module) ?? 0) + 1);
  const present = new Set(modules);
  for (const module of modules) {
    if (!counts.has(module)) {
      problems.push(`packages/canvas/src/${module} is neither a part with stories nor unseen`);
    }
  }
  for (const [module, count] of counts) {
    if (count > 1) problems.push(`packages/canvas/src/${module} is listed ${count} times`);
    if (!present.has(module)) problems.push(`packages/canvas/src/${module} is not there`);
  }
  return problems;
}

/**
 * The key an interaction is matched by: its section and its first cell.
 */
function rowKey(section: string, interaction: string): string {
  return JSON.stringify([section, interaction]);
}

/**
 * The problems with the interactions: an audit row with no entry, an entry for a row the audit's
 * sections no longer hold, and an entry listed twice. An entry in a section the audit does not
 * have is an interaction beyond the audit, kept with its stories like the rest.
 */
export function interactionProblems(
  coverage: CanvasCoverage,
  rows: readonly AuditRow[],
): string[] {
  const problems: string[] = [];
  const listed = new Map<string, number>();
  for (const entry of coverage.interactions) {
    const key = rowKey(entry.section, entry.interaction);
    listed.set(key, (listed.get(key) ?? 0) + 1);
  }
  const audited = new Set(rows.map((row) => rowKey(row.section, row.interaction)));
  for (const row of rows) {
    if (!listed.has(rowKey(row.section, row.interaction))) {
      problems.push(`the audit's "${row.interaction}" (${row.section}) names no story`);
    }
  }
  const sections = auditSections(rows);
  for (const entry of coverage.interactions) {
    const key = rowKey(entry.section, entry.interaction);
    const stale = sections.has(entry.section) && !audited.has(key);
    if (stale) problems.push(`"${entry.interaction}" (${entry.section}) is not in the audit`);
    if ((listed.get(key) ?? 0) > 1) {
      problems.push(`"${entry.interaction}" (${entry.section}) is listed twice`);
      listed.set(key, 1);
    }
  }
  return problems;
}

/**
 * Every problem with the list, in order: the modules, the interactions, then each story named.
 * None means every part and every audited interaction has a story that plays it in both themes.
 */
export function coverageProblems(inputs: CoverageInputs): string[] {
  const named = [
    ...inputs.coverage.parts.map((entry) => ({ what: entry.module, stories: entry.stories })),
    ...inputs.coverage.interactions.map((entry) => ({
      what: `${entry.interaction} (${entry.section})`,
      stories: entry.stories,
    })),
  ];
  const storyProblems = named.flatMap(({ what, stories }) =>
    stories.flatMap((reference) => {
      const problem = storyProblem(reference, inputs.storyFiles);
      return problem === undefined ? [] : [`${what}: ${problem}`];
    })
  );
  return [
    ...moduleProblems(inputs.coverage, inputs.modules),
    ...interactionProblems(inputs.coverage, inputs.rows),
    ...storyProblems,
  ];
}

/**
 * Whether a file of packages/canvas/src is one of its modules: TypeScript, not a declaration.
 */
export function isCanvasModule(name: string): boolean {
  return name.endsWith(".ts") && !name.endsWith(".d.ts") && !name.endsWith(".test.ts");
}

/**
 * Every module under `folder`, as a path inside it with forward slashes, in order.
 */
export async function canvasModules(folder: string): Promise<string[]> {
  const modules: string[] = [];
  const waiting = [""];
  for (let inside = waiting.pop(); inside !== undefined; inside = waiting.pop()) {
    for await (const entry of Deno.readDir(join(folder, inside))) {
      const path = inside === "" ? entry.name : `${inside}/${entry.name}`;
      if (entry.isDirectory) waiting.push(path);
      else if (entry.isFile && isCanvasModule(entry.name)) modules.push(path);
    }
  }
  return modules.sort();
}

/**
 * The stories of each story file the list names, read from `root`; a file that is not there is
 * left out, so the check names it.
 */
async function readStoryFiles(
  root: string,
  coverage: CanvasCoverage,
): Promise<Map<string, Map<string, StoryFacts>>> {
  const files = new Set(
    [...coverage.parts, ...coverage.interactions]
      .flatMap((entry) => entry.stories)
      .flatMap((reference) => storyReference(reference)?.file ?? []),
  );
  const stories = new Map<string, Map<string, StoryFacts>>();
  for (const file of files) {
    try {
      stories.set(file, storiesIn(await Deno.readTextFile(join(root, file))));
    } catch (error) {
      // A file that is not there is the check's to name; any other failure is passed on.
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return stories;
}

/**
 * Reads everything the check needs from the repository at `root`.
 */
export async function readCanvasCoverage(root: string): Promise<CoverageInputs> {
  const coverage = coverageFromJson(
    await Deno.readTextFile(join(root, "storybook", "canvasCoverage.json")),
  );
  // The audit page is a plan page the public tree leaves out; there the list's own interactions
  // stand for its rows, so the stories each names are still checked.
  const audit = await readOptionalText(join(root, "docs", "features", "canvas-interactions.md"));
  const rows = audit === null
    ? coverage.interactions.map(({ section, interaction }) => ({ section, interaction }))
    : auditRows(audit);
  const modules = await canvasModules(join(root, "packages", "canvas", "src"));
  return { coverage, rows, modules, storyFiles: await readStoryFiles(root, coverage) };
}
