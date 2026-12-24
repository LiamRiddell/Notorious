/**
 * @module
 * Accounts for every line of a feature file (#4159, ADR-0685). A line that is neither empty nor a
 * remark has to be claimed by something that will run or will be used, and what will run is read
 * from the compiled scenarios, never from how the line looks. A line nobody claims is one the run
 * would leave out without a word, so the file is refused.
 */
import type { Compiled, FeatureDocument, FeatureNode, KeywordWords } from "./gherkin.ts";
import { tagRefusalOf } from "./tags.ts";

/**
 * What can stand under a step: rows between `|`, or text between `"""`.
 */
export type StepBlock = "table" | "quoted text";

/**
 * What the step whose text is given takes under it, or null when it takes nothing or no step is
 * defined for the text.
 */
export type TakenBy = (text: string) => StepBlock | null;

/**
 * A feature file as read and compiled, with its text, the keywords of its language and what its
 * steps take.
 */
export interface Reading {
  readonly document: FeatureDocument;
  readonly compiled: readonly Compiled[];
  readonly text: string;
  readonly words: KeywordWords;
  readonly takenBy: TakenBy;
}

/**
 * A line nobody claims: its number, its words, why, and whether that is for a tag on it.
 */
export interface Unclaimed {
  readonly line: number;
  readonly words: string;
  readonly why: string;
  readonly tag: boolean;
}

type Child = FeatureNode["children"][number];
type ScenarioNode = NonNullable<Child["scenario"]>;
type BackgroundNode = NonNullable<Child["background"]>;
type StepNode = ScenarioNode["steps"][number];
type ExamplesNode = ScenarioNode["examples"][number];
type Tags = ScenarioNode["tags"];

/**
 * The most words before a colon that still read as a keyword, as `Scenario Outline:` does.
 */
const KEYWORD_WORDS = 3;

/**
 * The characters an editor may show as a line break and Gherkin reads as part of the line.
 */
const HIDDEN_BREAK = /[\r\v\f\u0085\u2028\u2029]/;

const MISSPELLED = "would never run: it is not a step or a keyword as Gherkin spells it. " +
  "Mend the spelling, or start a remark with #.";

/**
 * Whether `line`, from the prose under a Feature, reads as something meant to run: a table's row or
 * the quotes of a quoted text, a few words and a colon, as a misspelled `Scenario:` has, or a
 * keyword at its start, as a `Scenario` without its colon and the steps under it have.
 */
function readsAsKeyword(line: string, words: KeywordWords): boolean {
  if (/^(\||"""|```)/.test(line)) return true;
  const [before, after] = line.split(/:(.*)/s, 2);
  if (
    before !== undefined && after !== undefined && !after.startsWith("//") &&
    before.trim().split(/\s+/).length <= KEYWORD_WORDS
  ) return true;
  const headers = [words.background, words.rule, words.scenario, words.scenarioOutline]
    .concat([words.examples]).flat();
  const steps = [words.given, words.when, words.then].flat().filter((word) => word !== "* ");
  const lower = line.toLowerCase();
  return steps.some((word) => line.startsWith(word)) ||
    headers.some((word) =>
      lower.startsWith(word.toLowerCase()) && !/^\p{L}/u.test(line.slice(word.length))
    );
}

/**
 * The names `<name>` in `text`.
 */
function namesIn(text: string): string[] {
  return [...text.matchAll(/<([^<>\n]+)>/g)].map((found) => found[1] ?? "");
}

/**
 * Every text of `outline` a column can fill, with the line it is on.
 */
function textsOf(outline: ScenarioNode): { readonly text: string; readonly line: number }[] {
  const texts = [{ text: outline.name, line: outline.location.line }];
  for (const step of outline.steps) {
    texts.push({ text: step.text, line: step.location.line });
    for (const row of step.dataTable?.rows ?? []) {
      for (const cell of row.cells) texts.push({ text: cell.value, line: row.location.line });
    }
    const quoted = step.docString;
    if (quoted !== undefined) texts.push({ text: quoted.content, line: quoted.location.line });
  }
  return texts;
}

/**
 * The name of every column of every Examples in `document`.
 */
function columnsOf(document: FeatureDocument): Set<string> {
  const children = document.feature?.children ?? [];
  const scenarios = children.flatMap((child) => [child, ...child.rule?.children ?? []])
    .flatMap(({ scenario }) => scenario ?? []);
  const examples = scenarios.flatMap((scenario) => scenario.examples);
  return new Set(
    examples.flatMap(({ tableHeader }) => tableHeader?.cells ?? []).map((cell) => cell.value),
  );
}

/**
 * The first line `child` takes up, its tags included.
 */
function startOf(child: Child | undefined): number {
  const node = child?.rule ?? child?.scenario;
  const lines = [node, child?.background, ...node?.tags ?? []].map((each) => each?.location.line);
  return Math.min(...lines.filter((line) => line !== undefined));
}

/**
 * The claims on the lines of one file. Each kind of node claims its own lines or says why not.
 */
class Claims {
  readonly #reading: Reading;
  readonly #lines: readonly string[];
  readonly #claimed = new Set<number>();
  readonly #refused = new Map<number, { readonly why: string; readonly tag: boolean }>();
  /**
   * The library's ids of the steps, scenarios and Examples rows that will run.
   */
  readonly #running = new Set<string>();
  /**
   * Every column of the file's Examples.
   */
  readonly #columns: ReadonlySet<string>;
  /**
   * The texts each step will run with, by the library's id of the step.
   */
  readonly #texts = new Map<string, string[]>();

  /**
   * Notes what of `reading` will run.
   */
  constructor(reading: Reading) {
    this.#reading = reading;
    // Split as the library splits, so the numbers agree.
    this.#lines = reading.text.split(/\r?\n/);
    this.#columns = columnsOf(reading.document);
    for (const scenario of reading.compiled) {
      if (scenario.steps.length === 0) continue;
      for (const id of scenario.astNodeIds) this.#running.add(id);
      for (const step of scenario.steps) {
        for (const id of step.astNodeIds) this.#running.add(id);
        const [id] = step.astNodeIds;
        if (id === undefined) continue;
        this.#texts.set(id, [...this.#texts.get(id) ?? [], step.text]);
      }
    }
  }

  /**
   * The first line nobody claims, or null when every line is accounted for.
   */
  firstUnclaimed(): Unclaimed | null {
    const feature = this.#reading.document.feature;
    if (feature !== undefined) this.#feature(feature);
    for (const [index, raw] of this.#lines.entries()) {
      const line = index + 1;
      const words = raw.trim();
      if (words === "") continue;
      if (HIDDEN_BREAK.test(words)) {
        const why = "holds a line break that Gherkin reads as part of the line. Type a new line.";
        return { line, words, why, tag: false };
      }
      const refused = this.#refused.get(line);
      if (refused !== undefined) return { line, words, ...refused };
      // A remark, unless it is inside a quoted text, whose first line is refused if any is.
      if (this.#claimed.has(line) || words.startsWith("#")) continue;
      return { line, words, why: MISSPELLED, tag: false };
    }
    return null;
  }

  #claim(line: number): void {
    this.#claimed.add(line);
  }

  /**
   * Says why nobody claims `line`; the first reason given stands.
   */
  #refuse(line: number, why: string, tag = false): void {
    if (!this.#refused.has(line)) this.#refused.set(line, { why, tag });
  }

  #wordsAt(line: number): string {
    return this.#lines[line - 1]?.trim() ?? "";
  }

  #feature(feature: FeatureNode): void {
    this.#claim(feature.location.line);
    this.#tags(feature.tags);
    // Up to its first child there is only prose, remarks and empty lines.
    const end = Math.min(startOf(feature.children[0]), this.#lines.length + 1);
    for (let line = feature.location.line + 1; line < end; line++) {
      if (!readsAsKeyword(this.#wordsAt(line), this.#reading.words)) this.#claim(line);
    }
    for (const child of feature.children) {
      this.#background(child.background);
      this.#scenario(child.scenario);
      if (child.rule !== undefined) this.#rule(child.rule);
    }
  }

  #rule(rule: NonNullable<Child["rule"]>): void {
    if (rule.children.some(({ scenario }) => this.#runs(scenario?.id))) {
      this.#claim(rule.location.line);
    } else this.#refuse(rule.location.line, "has no scenario to run under it.");
    this.#tags(rule.tags);
    for (const child of rule.children) {
      this.#background(child.background);
      this.#scenario(child.scenario);
    }
  }

  #background(background: BackgroundNode | undefined): void {
    if (background === undefined) return;
    const { line } = background.location;
    this.#unnamed(background.name, line);
    if (background.steps.length === 0) this.#stepless(background);
    else if (background.steps.some((step) => this.#runs(step.id))) this.#claim(line);
    else this.#refuse(line, "has no scenario after it to run its steps.");
    for (const step of background.steps) {
      // Gherkin fills a column into the Outline's own steps only.
      const unfilled = namesIn(step.text).find((name) => this.#columns.has(name));
      if (unfilled !== undefined) {
        const why = `says <${unfilled}>, and a Background is never filled in from the Examples.`;
        this.#refuse(step.location.line, why);
      }
      this.#step(step);
    }
  }

  #scenario(scenario: ScenarioNode | undefined): void {
    if (scenario === undefined) return;
    const { line } = scenario.location;
    const bare = scenario.examples.length === 0 &&
      this.#reading.words.scenarioOutline.includes(scenario.keyword);
    if (scenario.steps.length === 0) this.#stepless(scenario);
    else if (bare || !this.#runs(scenario.id)) this.#refuse(line, "has no Examples row to run.");
    else this.#claim(line);
    this.#tags(scenario.tags);
    for (const step of scenario.steps) this.#step(step);
    for (const examples of scenario.examples) this.#examples(examples, scenario);
  }

  /**
   * Refuses `node`, which has no steps. With words under it, its first step is misspelled and was
   * read as prose: nobody claims that line, so it is the one said.
   */
  #stepless(node: BackgroundNode | ScenarioNode): void {
    const { line } = node.location;
    const prose = node.description.split("\n").some((each) => !/^\s*(#|$)/.test(each));
    if (prose) this.#claim(line);
    else this.#refuse(line, "has no steps.");
  }

  /**
   * Claims a step's own line when a scenario runs it, and what stands under it when it takes that.
   */
  #step(step: StepNode): void {
    const { line } = step.location;
    if (!this.#runs(step.id)) return;
    this.#claim(line);
    // An Outline's step runs once for each row, and each of its texts has to take the block.
    const taken = (this.#texts.get(step.id) ?? []).map(this.#reading.takenBy);
    const { dataTable, docString: quoted } = step;
    if (dataTable !== undefined) {
      if (taken.every((block) => block === "table")) {
        for (const row of dataTable.rows) this.#row(row);
      } else this.#refuse(dataTable.location.line, "is in a table, and the step above takes none.");
    }
    if (quoted !== undefined) {
      if (taken.every((block) => block === "quoted text")) this.#quoted(quoted);
      else {
        const why = "starts a quoted text, and the step above takes none. A stray one turns the " +
          "lines up to the next one into text.";
        this.#refuse(quoted.location.line, why);
      }
    }
    // The other way round: a step that reads a block and was given none.
    if (taken.includes("table") && dataTable === undefined) {
      this.#refuse(line, "takes a table under it, and has none.");
    }
    if (taken.includes("quoted text") && quoted === undefined) {
      this.#refuse(line, 'takes a quoted text (""") under it, and has none.');
    }
  }

  /**
   * Claims a table's row, unless words after its last `|` would be dropped.
   */
  #row(row: { readonly location: { readonly line: number } }): void {
    const { line } = row.location;
    // The bar that closes a row is one no backslash makes part of the text.
    if (/(^|[^\\])(\\\\)*\|$/.test(this.#wordsAt(line))) this.#claim(line);
    else this.#refuse(line, "has words after its last |, which would be dropped. Close the cell.");
  }

  /**
   * Claims a quoted text from its first quotes to its last, unless words beside either would be
   * dropped.
   */
  #quoted(quoted: NonNullable<StepNode["docString"]>): void {
    let line = quoted.location.line;
    const beside =
      "has words beside the quotes, which would be dropped. Put them on their own line.";
    const only = () => this.#wordsAt(line) === quoted.delimiter;
    if (!only()) this.#refuse(line, beside);
    do this.#claim(line++); while (
      line <= this.#lines.length && !this.#wordsAt(line).startsWith(quoted.delimiter)
    );
    if (only()) this.#claim(line);
    else this.#refuse(line, beside);
  }

  /**
   * Claims an Examples, its columns and each row that became a scenario. Every column is used in
   * `outline`, and every `<name>` in `outline` has a column.
   */
  #examples(examples: ExamplesNode, outline: ScenarioNode): void {
    const { line } = examples.location;
    this.#unnamed(examples.name, line);
    this.#tags(examples.tags);
    const header = examples.tableHeader;
    if (header === undefined || examples.tableBody.length === 0) {
      this.#refuse(line, "has no Examples row to run. Give it one, or take it out.");
      return;
    }
    this.#claim(line);
    // A column nothing uses is a value somebody thinks is checked.
    const texts = textsOf(outline);
    const columns = header.cells.map((cell) => cell.value);
    for (const [index, column] of columns.entries()) {
      if (columns.indexOf(column) !== index) {
        this.#refuse(header.location.line, `has two columns named "${column}".`);
      } else if (!texts.some(({ text }) => text.includes(`<${column}>`))) {
        this.#refuse(header.location.line, `has a column "${column}" that its Outline never uses.`);
      }
    }
    // A name with no column would run as the text it is.
    for (const { text, line: at } of texts) {
      const unfilled = namesIn(text).find((name) => !columns.includes(name));
      if (unfilled === undefined) continue;
      this.#refuse(at, `says <${unfilled}>, and the Examples at line ${line} have no such column.`);
    }
    this.#row(header);
    for (const row of examples.tableBody) if (this.#runs(row.id)) this.#row(row);
  }

  /**
   * Refuses the words after a `Background:` or an `Examples:`, which nothing would run or show.
   */
  #unnamed(name: string, line: number): void {
    if (name === "") return;
    this.#refuse(line, "has words after its colon, which nothing would run or show.");
  }

  /**
   * Claims each line of `tags` on which the runner honors every tag, and on which there is nothing
   * but those tags and a remark.
   */
  #tags(tags: Tags): void {
    for (const { name, location: { line } } of tags) {
      const refusal = tagRefusalOf(name);
      const names = tags.filter((tag) => tag.location.line === line).map((tag) => tag.name);
      const written = this.#wordsAt(line).replace(/\s#.*$/, "").replace(/\s+/g, "");
      if (refusal !== null) this.#refuse(line, `${refusal}.`, true);
      else if (names.join("") !== written) this.#refuse(line, "has an @ that names no tag.", true);
      else this.#claim(line);
    }
  }

  #runs(id: string | undefined): boolean {
    return id !== undefined && this.#running.has(id);
  }
}

/**
 * The first line of `reading` that nothing would run or use, or null when every line that is
 * neither empty nor a remark is claimed.
 */
export function firstUnclaimed(reading: Reading): Unclaimed | null {
  return new Claims(reading).firstUnclaimed();
}
