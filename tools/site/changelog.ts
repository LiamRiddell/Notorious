/**
 * @module
 * The website's changelog page, made from the repository's `CHANGELOG.md`. Every release writes its
 * own entry there, so the page is up to date with each build and nobody writes it by hand. It
 * starts at the first public alpha; what came before was never offered to anyone.
 */
import { FormatError } from "@notorious/validation/errors";
import { escapeHtml } from "./escape.ts";
import { dateInWords, isCalendarDay } from "./pageDates.ts";

/**
 * The first release people could download, where the page ends.
 */
export const FIRST_PUBLIC_VERSION = "0.35.3";

/**
 * Notes for people who build Notorious. They stay on GitHub.
 */
const NOT_FOR_READERS = "For developers";

/**
 * What the page says of the first public alpha.
 */
const FIRST_WORDS =
  '<p>The first public alpha, an infinite canvas for you and your agents. The <a href="{{root}}blog/public-alpha.html">post about it</a> says what it does and where it\'s still rough.</p>';

const MARK = "<!--changelog-->";
const RELEASE_HEADING = /^## (\d{1,4}\.\d{1,4}\.\d{1,4}) \((\d{4}-\d{2}-\d{2})\)$/;
const WEB_LINK = /\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;

/**
 * One group of notes in a release, such as "Fixed".
 */
export interface ChangelogGroup {
  readonly name: string;
  readonly notes: readonly string[];
}

/**
 * One release: its version, its day and what it brought.
 */
export interface ChangelogRelease {
  readonly version: string;
  readonly day: string;
  readonly groups: readonly ChangelogGroup[];
}

/**
 * The lines of one release under its heading, as groups. A note may run over several lines, and a
 * line that is neither a heading, a note nor the rest of one is an error, so nothing is lost.
 */
function readGroups(version: string, lines: readonly string[]): ChangelogGroup[] {
  const groups: { name: string; notes: string[] }[] = [];
  for (const line of lines) {
    const group = groups.at(-1);
    if (line.startsWith("### ")) groups.push({ name: line.slice(4).trim(), notes: [] });
    else if (line.startsWith("- ") && group !== undefined) group.notes.push(line.slice(2).trim());
    else if (/^ {2}\S/.test(line) && group !== undefined && group.notes.length > 0) {
      group.notes.push(`${group.notes.pop()} ${line.trim()}`);
    } else if (line.trim() !== "") {
      throw new FormatError({ message: `the changelog of ${version} has a line that is no note` });
    }
  }
  return groups.filter(({ name, notes }) => name !== NOT_FOR_READERS && notes.length > 0);
}

/**
 * The releases in `text`, newest first, down to and with the first public one.
 */
export function readChangelog(text: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  const parts = text.split(/\r?\n(?=## )/).filter((part) => part.startsWith("## "));
  for (const part of parts) {
    const [heading = "", ...lines] = part.split(/\r?\n/);
    const [, version = "", day = ""] = RELEASE_HEADING.exec(heading) ?? [];
    if (!isCalendarDay(day)) {
      throw new FormatError({ message: `the changelog has no version and day in "${heading}"` });
    }
    // The first alpha's entry is worded differently in the public repository, which builds this page
    // too, so its words are the page's own.
    const first = version === FIRST_PUBLIC_VERSION;
    releases.push({ version, day, groups: first ? [] : readGroups(version, lines) });
    if (first) return releases;
  }
  throw new FormatError({ message: `the changelog does not reach ${FIRST_PUBLIC_VERSION}` });
}

/**
 * A note as markup: escaped, with its code and its web links kept. Braces are written as references,
 * so a note can never be read as a placeholder of the build.
 */
function noteMarkup(note: string): string {
  return escapeHtml(note)
    .replaceAll(WEB_LINK, '<a href="$2">$1</a>')
    .replaceAll(/`([^`]+)`/g, "<code>$1</code>")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;");
}

/**
 * One release as a row: the version and day beside its notes. Its `id` is the version, so a
 * release can be linked to.
 */
function releaseMarkup({ version, day, groups }: ChangelogRelease): string {
  const first = version === FIRST_PUBLIC_VERSION ? [FIRST_WORDS] : [];
  const notes = groups.map(({ name, notes }) =>
    `<h3 class="text-body-strong">${escapeHtml(name)}</h3>\n<ul class="notes">\n${
      notes.map((note) => `<li>${noteMarkup(note)}</li>`).join("\n")
    }\n</ul>`
  );
  return [
    `<article class="prose-block" id="v${version}">`,
    `<header class="release-head"><h2 class="text-card-title"><a href="{{githubUrl}}/releases/tag/v${version}">${version}</a></h2>`,
    `<p class="text-small muted"><time datetime="${day}">${dateInWords(day)}</time></p></header>`,
    `<div class="release-notes">\n${[...first, ...notes].join("\n")}\n</div>`,
    "</article>",
  ].join("\n");
}

/**
 * Puts the releases where a page has `<!--changelog-->`.
 */
export function expandChangelog(text: string, releases: readonly ChangelogRelease[]): string {
  return text.replaceAll(MARK, () => releases.map(releaseMarkup).join("\n"));
}
