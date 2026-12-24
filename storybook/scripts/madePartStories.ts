/**
 * @module
 * Whether a part made in the UI package (ADR-0686) arrived with what it needs before anything uses
 * it: stories of its own that draw it and play its states and its keyboard, and unit tests. Each
 * part keeps them in a place its name gives, `packages/ui/stories/<part>.stories.tsx` and
 * `packages/ui/tests/<part>.test.tsx`, so one check covers every part in `MADE_PARTS`.
 * `deno task storybook:test` runs every story in light and in dark, so a story that pins a theme or
 * is kept out of the tests does not count. Comments are never read as code. Everything here is pure,
 * so the rules are tested on any text; storybook/tests/madePartStories.test.ts reads the repository.
 */
import { scanTypeScriptKeepingText } from "../../tools/style/scanner.ts";
import { exportSources, storiesIn, storyProblem } from "./canvasStoryCoverage.ts";

/**
 * The stories every made part has, by their export name.
 */
export const MADE_PART_STORIES = ["States", "Keyboard"] as const;

/**
 * A check of the harness called in a play function (`expectEqual(`, `expectTrue(`).
 */
const CHECKS = /(?<![\w$.])expect[A-Z]\w*\(/;

/**
 * A key pressed in a play function (`press("Escape")`, `pressKey(canvas, "Enter")`).
 */
const PRESSES_A_KEY = /(?<![\w$.])press(?:Key)?\(/;

/**
 * Where a made part keeps its source, its stories and its unit tests, from the repository's folder.
 */
export interface MadePartFiles {
  readonly source: string;
  readonly stories: string;
  readonly tests: string;
}

/**
 * The files of the made part called `part`: `DockedPanel` has `dockedPanel.stories.tsx`.
 */
export function madePartFiles(part: string): MadePartFiles {
  const file = part.slice(0, 1).toLowerCase() + part.slice(1);
  return {
    source: `packages/ui/src/parts/${file}.tsx`,
    stories: `packages/ui/stories/${file}.stories.tsx`,
    tests: `packages/ui/tests/${file}.test.tsx`,
  };
}

/**
 * `source` with its comments blanked.
 */
function codeOf(source: string): string {
  return scanTypeScriptKeepingText(source).map((line) => line.code).join("\n");
}

/**
 * Whether `code` draws the part called `part` off `Nui` as an element.
 */
function draws(code: string, part: string): boolean {
  return code.split(`<Nui.${part}`).slice(1).some((rest) => !/^[\w$.]/.test(rest));
}

/**
 * The play function in the story `body`, up to the story's end, or nothing.
 */
function playOf(body: string): string {
  const story = body.split("\n};")[0] ?? "";
  const start = story.search(/(?<![\w$.])play\s*[:(]/);
  return start === -1 ? "" : story.slice(start);
}

/**
 * What the made part called `part` lacks in its stories, whose text is `source` (undefined for a
 * file that is not there), one line for each.
 */
export function madePartStoryProblems(part: string, source: string | undefined): string[] {
  const file = madePartFiles(part).stories;
  if (source === undefined) return [`${part} has no stories: add ${file}`];
  const code = codeOf(source);
  const problems = draws(code, part) ? [] : [`${file} never draws <Nui.${part}>`];
  const stories = new Map([[file, storiesIn(code)]]);
  const bodies = exportSources(code);
  for (const story of MADE_PART_STORIES) {
    const problem = storyProblem(`${file}#${story}`, stories);
    const play = playOf(bodies.get(story) ?? "");
    if (problem !== undefined) problems.push(problem);
    else if (!CHECKS.test(play)) problems.push(`${file}#${story} checks nothing as it plays`);
    else if (story === "Keyboard" && !PRESSES_A_KEY.test(play)) {
      problems.push(`${file}#${story} presses no key`);
    }
  }
  return problems;
}

/**
 * What the made part called `part` lacks in its unit tests, whose text is `source` (undefined for a
 * file that is not there), one line for each.
 */
export function madePartTestProblems(part: string, source: string | undefined): string[] {
  const files = madePartFiles(part);
  if (source === undefined) return [`${part} has no unit tests: add ${files.tests}`];
  const code = codeOf(source);
  const problems: string[] = [];
  const module = files.source.replace("packages/ui/", "../");
  if (!code.includes(`from "${module}"`)) problems.push(`${files.tests} never imports ${module}`);
  if (!/(?<![\w$.])Deno\.test\(/.test(code)) problems.push(`${files.tests} holds no test`);
  return problems;
}
