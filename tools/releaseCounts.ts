/**
 * @module
 * `deno task releases:count`: writes the counts of "Where things stand" in `docs/releases.md` from
 * the goal tables below it, so no count is kept by hand and two changes that each move a goal are
 * merged by running it again (ADR-0716). `--check` writes nothing and fails when a count is not
 * what the goal tables say. A row of releases that are cut says how they went out and stays as it
 * is. A goal or a release the task cannot place is a problem with its line and its name, and then
 * nothing is written.
 */
import { join } from "@std/path";
import { compareVersions, isVersion } from "@notorious/protocol/releases";
import { FormatError } from "@notorious/validation/errors";
import { type MarkdownRow, type MarkdownTable, readTables } from "./markdownTables.ts";
import { readOptionalText } from "./optionalPage.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * The page the counts are in, from the repository root.
 */
export const RELEASES_PAGE = "docs/releases.md";

/**
 * The columns of the counts table, as the page has them.
 */
const COUNT_COLUMNS = ["Release", "Goals done", "In progress", "Not started"];

/**
 * The state a goal is in to be counted in each column after the first, in the same order.
 */
const COUNTED_STATES = ["Done", "In progress", "Not started"];

/**
 * Every state a goal of a release that is not cut may be in. A dropped goal is counted nowhere.
 */
const GOAL_STATES = [...COUNTED_STATES, "Dropped"];

/**
 * How the state of a release starts in "The releases": cut, or still open.
 */
const CUT = /^(?:Released|Cut)\b/;
const OPEN = /^(?:Planned|In progress|Dropped|Deferred)\b/;

/**
 * One release of "The releases", under its number, or its name when it has none.
 */
interface Release {
  readonly name: string;
  readonly line: number;
  readonly cut: boolean;
  /**
   * The state of each of its goals, read only while it is not cut.
   */
  readonly goals: string[];
}

/**
 * One row of the counts table and the releases its label starts with: those it names one by one,
 * and those between the two ends of a range.
 */
interface CountRow {
  readonly row: MarkdownRow;
  readonly named: readonly string[];
  readonly ranged: readonly string[];
}

/**
 * What the goal tables of a page say of its counts.
 */
export interface Counted {
  /**
   * The page with its counts as the goal tables say; the page as it was when there is a problem.
   */
  readonly text: string;
  /**
   * Each row whose counts were not what the goal tables say.
   */
  readonly changes: readonly string[];
  /**
   * Each thing the page has to have mended by hand first.
   */
  readonly problems: readonly string[];
}

/**
 * The tables under the `##` heading `title` whose first column is `column`.
 */
function tablesUnder(
  tables: readonly MarkdownTable[],
  title: string,
  column: string,
): MarkdownTable[] {
  return tables.filter((table) => table.headings[2] === title && table.header.cells[0] === column);
}

/**
 * The cell of `row` in the column its table calls `column`, or nothing when it has none.
 */
function cellOf(table: MarkdownTable, row: MarkdownRow, column: string): string {
  return row.cells[table.header.cells.indexOf(column)] ?? "";
}

/**
 * Every release of "The releases", by its number or, when it has none, its name.
 */
function readReleases(tables: readonly MarkdownTable[], problems: string[]): Map<string, Release> {
  const releases = new Map<string, Release>();
  for (const table of tablesUnder(tables, "The releases", "Version")) {
    for (const row of table.rows) {
      const version = cellOf(table, row, "Version");
      const name = version === "None" ? cellOf(table, row, "Name") : version;
      const state = cellOf(table, row, "State");
      const cut = CUT.test(state);
      if (!cut && !OPEN.test(state)) {
        problems.push(
          `${row.line}: the release "${name}" has a state nobody knows, "${state}": it starts ` +
            `with Released, Cut, Planned, In progress, Dropped or Deferred`,
        );
      }
      if (releases.has(name)) problems.push(`${row.line}: the release "${name}" is listed twice`);
      releases.set(name, { name, line: row.line, cut, goals: [] });
    }
  }
  return releases;
}

/**
 * The releases the label of a counts row starts with, such as `0.36.0 to 0.90.0` or `Tables core,
 * 0.43.0 and 0.44.0, dropped by the owner`. The first words that name no release end them, so a
 * release named later in the label is only talked about.
 */
function readLabel(row: MarkdownRow, releases: ReadonlyMap<string, Release>): CountRow {
  const named: string[] = [];
  const ranged: string[] = [];
  for (const part of (row.cells[0] ?? "").split(/, and |, | and /)) {
    const [first = "", last = ""] = part.split(" to ");
    if (releases.has(part)) named.push(part);
    else if ([first, last].every((end) => isVersion(end) && releases.has(end))) {
      ranged.push(
        ...[...releases.keys()].filter((name) =>
          isVersion(name) && compareVersions(first, name) <= 0 && compareVersions(name, last) <= 0
        ),
      );
    } else break;
  }
  return { row, named, ranged };
}

/**
 * The releases each counts row counts. A release belongs to the row that names it, else to the
 * row whose range holds it, and to exactly one.
 */
function placeReleases(
  rows: readonly CountRow[],
  releases: ReadonlyMap<string, Release>,
  problems: string[],
): Map<CountRow, Release[]> {
  const placed = new Map<CountRow, Release[]>(rows.map((row) => [row, []]));
  for (const release of releases.values()) {
    const naming = rows.filter((row) => row.named.includes(release.name));
    const holding = naming.length > 0
      ? naming
      : rows.filter((row) => row.ranged.includes(release.name));
    if (holding.length !== 1) {
      const where = holding.length === 0
        ? "no row"
        : `more than one row (lines ${holding.map((one) => one.row.line).join(", ")})`;
      problems.push(
        `${release.line}: the release "${release.name}" is in ${where} of "Where things stand"`,
      );
    }
    for (const row of holding) placed.get(row)?.push(release);
  }
  return placed;
}

/**
 * Reads the goals of every release that is not cut into its `goals`. A goal table belongs to the
 * release of the `###` heading above it, also when it is under a `####` heading of its own.
 */
function readGoals(
  tables: readonly MarkdownTable[],
  releases: ReadonlyMap<string, Release>,
  problems: string[],
): void {
  for (const table of tablesUnder(tables, "Tracking the goals", "Goal")) {
    const heading = table.headings[3] ?? "";
    const [number = ""] = heading.split(" ");
    const name = isVersion(number) ? number : heading.replace(/ \([^()]*\)$/, "");
    const release = releases.get(name);
    if (release === undefined) {
      problems.push(`${table.header.line}: the release "${heading}" is not in "The releases"`);
      continue;
    }
    // The goals of a cut release keep the words they went out with, so their states are not read.
    if (release.cut) continue;
    for (const row of table.rows) {
      const state = cellOf(table, row, "State");
      release.goals.push(state);
      if (GOAL_STATES.includes(state)) continue;
      const wrong = state === "" ? "has no state" : `has a state nobody knows, "${state}"`;
      problems.push(
        `${row.line}: the goal "${row.cells[0]}" ${wrong}: write one of ` +
          `${GOAL_STATES.join(", ")}, with nothing around it`,
      );
    }
  }
  for (const release of releases.values()) {
    if (release.cut || release.goals.length > 0) continue;
    problems.push(`${release.line}: the release "${release.name}" has no goals to count`);
  }
}

/**
 * The counts one row should have, or null when it stays as it is: its releases are cut, or it is
 * a problem.
 */
function countsOf(
  row: MarkdownRow,
  releases: readonly Release[],
  problems: string[],
): string[] | null {
  const cut = releases.filter((release) => release.cut);
  if (releases.length === 0) {
    problems.push(`${row.line}: the row "${row.cells[0]}" counts no release`);
  } else if (cut.length > 0 && cut.length < releases.length) {
    const names = cut.map((release) => release.name).join(", ");
    problems.push(
      `${row.line}: the row "${row.cells[0]}" holds ${names}, which is cut: give a cut release ` +
        `a row of its own`,
    );
  }
  if (cut.length > 0 || releases.length === 0) return null;
  const goals = releases.flatMap((release) => release.goals);
  return COUNTED_STATES.map((state) => String(goals.filter((goal) => goal === state).length));
}

/**
 * Counts the goals of the page `markdown` and writes them into its open rows.
 */
export function countReleases(markdown: string): Counted {
  const problems: string[] = [];
  const changes: string[] = [];
  let tables: readonly MarkdownTable[];
  try {
    tables = readTables(markdown);
  } catch (error) {
    // A table cut in two is for the person to mend, like any other problem of the page.
    if (!(error instanceof FormatError)) throw error;
    return { text: markdown, changes, problems: [error.message.replace(/^line /, "")] };
  }
  const releases = readReleases(tables, problems);
  const counts = tablesUnder(tables, "Where things stand", "Release");
  // The counts are written by their place, so the table has to have the columns this task knows.
  if (counts.length !== 1 || counts[0]?.header.cells.join() !== COUNT_COLUMNS.join()) {
    problems.push(`1: "Where things stand" needs one table of ${COUNT_COLUMNS.join(", ")}`);
  }
  const rows = counts.flatMap((table) => table.rows).map((row) => readLabel(row, releases));
  readGoals(tables, releases, problems);

  const lines = markdown.split("\n");
  for (const [{ row }, held] of placeReleases(rows, releases, problems)) {
    const right = countsOf(row, held, problems);
    const [label, ...written] = row.cells;
    if (right === null || right.join() === written.join()) continue;
    changes.push(
      `${row.line}: "${label}" said ${written.join(", ")} and the goal tables say ` +
        right.join(", "),
    );
    const ending = lines[row.line - 1]?.endsWith("\r") ? "\r" : "";
    lines[row.line - 1] = `| ${[label, ...right].join(" | ")} |${ending}`;
  }
  return problems.length > 0
    ? { text: markdown, changes: [], problems }
    : { text: lines.join("\n"), changes, problems };
}

/**
 * Counts the goals of the plan page under `root` and writes the page, or with `check` leaves it
 * as it is. Answers null when the repository has no plan page, as the public one has none.
 */
export async function updateCounts(root: string, check: boolean): Promise<Counted | null> {
  const path = join(root, RELEASES_PAGE);
  const markdown = await readOptionalText(path);
  if (markdown === null) return null;
  const counted = countReleases(markdown);
  if (!check && counted.changes.length > 0) await Deno.writeTextFile(path, counted.text);
  return counted;
}

if (import.meta.main) {
  const check = Deno.args.includes("--check");
  const counted = await updateCounts(Deno.cwd(), check);
  const { changes, problems } = counted ?? { changes: [], problems: [] };
  const found = [...problems, ...changes].map((one) => `${RELEASES_PAGE}:${one}`).join("\n");
  if (counted === null) {
    printLine(`Release counts: this repository has no ${RELEASES_PAGE}, so nothing was counted.`);
  } else if (problems.length > 0) {
    printError(`Release counts: ${problems.length} problem(s), so nothing was counted\n${found}`);
    Deno.exit(1);
  } else if (check && changes.length > 0) {
    printError(`Release counts: run deno task releases:count and commit what it writes\n${found}`);
    Deno.exit(1);
  } else {
    printLine(
      changes.length === 0 ? "Release counts: right." : `Release counts: written.\n${found}`,
    );
  }
}
