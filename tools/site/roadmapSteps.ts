/**
 * @module
 * The timeline on the website's roadmap. The words of each step are written by hand in
 * `site/roadmap.json`. How far each one is comes from `site/progress.json`, which `deno task
 * site:progress` writes from GitHub's milestones whenever a release goes to the website, and the
 * releases already out come from the changelog.
 */
import { fieldsOf, type Infer, list, number, read, text } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import type { ChangelogRelease } from "./changelog.ts";
import { FIRST_PUBLIC_VERSION } from "./changelog.ts";
import { escapeHtml } from "./escape.ts";
import { dateInWords } from "./pageDates.ts";

const MARK = "<!--roadmaptimeline-->";
const version = () => text({ min: 5, max: 14, pattern: /^\d{1,4}\.\d{1,4}\.\d{1,4}$/ });

/**
 * A step with fewer parts than this has not been cut into its real parts yet, so it shows no bar.
 */
const FEWEST_PARTS = 5;

/**
 * The steps in the order they are planned, each with the version that brings it.
 */
export const roadmapSchema = fieldsOf({
  steps: list(
    fieldsOf({
      version: version(),
      name: text({ min: 1, max: 80 }),
      text: text({ min: 1, max: 400 }),
    }),
    { max: 40 },
  ),
});

/**
 * How many parts of a version are done, of how many.
 */
export const progressSchema = fieldsOf({
  parts: list(
    fieldsOf({
      version: version(),
      done: number({ min: 0, max: 10_000, whole: true }),
      total: number({ min: 0, max: 10_000, whole: true }),
    }),
    { max: 200 },
  ),
});

/**
 * The files the timeline is drawn from.
 */
export interface RoadmapInput {
  readonly roadmap: Infer<typeof roadmapSchema>;
  readonly progress: Infer<typeof progressSchema>;
  readonly releases: readonly ChangelogRelease[];
}

/**
 * Reads the two files, and refuses a step named twice or with more done than there is.
 */
export function readRoadmap(roadmap: unknown, progress: unknown): Omit<RoadmapInput, "releases"> {
  const steps = read(roadmapSchema, roadmap, "roadmap.json");
  const parts = read(progressSchema, progress, "progress.json");
  if (new Set(steps.steps.map((step) => step.version)).size !== steps.steps.length) {
    throw new ArgumentError({ message: "roadmap.json names a version twice" });
  }
  if (parts.parts.some(({ done, total }) => done > total)) {
    throw new ArgumentError({ message: "progress.json has more parts done than there are" });
  }
  return { roadmap: steps, progress: parts };
}

/**
 * One stop on the timeline as markup. `state` is said in words, so color never says it alone.
 */
function stopMarkup(
  { state, label, name, body }: { state: string; label: string; name: string; body: string },
): string {
  return [
    `<li class="timeline__stop" data-state="${state}">`,
    `<p class="text-small muted">${label}</p>`,
    `<h3 class="text-card-title">${name}</h3>`,
    body,
    "</li>",
  ].join("\n");
}

function barMarkup(name: string, done: number, total: number): string {
  return `<div class="timeline__progress"><progress max="${total}" value="${done}" aria-label="${name}"></progress><p class="text-small muted">${done} of ${total} parts done</p></div>`;
}

/**
 * What is out already: the first alpha, and the small releases since then as one stop.
 */
function releasedStops(releases: readonly ChangelogRelease[]): string[] {
  const alpha = releases.find((release) => release.version === FIRST_PUBLIC_VERSION);
  const [newest] = releases;
  if (alpha === undefined || newest === undefined) return [];
  const stops = [stopMarkup({
    state: "done",
    label: `${alpha.version}, released <time datetime="${alpha.day}">${
      dateInWords(alpha.day)
    }</time>`,
    name: "The first public alpha",
    body:
      "<p>An infinite canvas where you and your agents work on the same board, kept as files in a folder you choose.</p>",
  })];
  // The first alpha is one of the releases, so the ones since it are one fewer.
  const since = releases.length - 1;
  if (since > 0) {
    stops.push(stopMarkup({
      state: "done",
      label: `Up to ${newest.version}, released <time datetime="${newest.day}">${
        dateInWords(newest.day)
      }</time>`,
      name: since === 1 ? "One release since" : `${since} small releases since`,
      body:
        '<p>Fixes and polish, one thing at a time. The <a href="{{root}}changelog.html">changelog</a> has every one.</p>',
    }));
  }
  return stops;
}

/**
 * The steps to come. The first one that is not out is the one being worked on.
 */
function plannedStops({ roadmap, progress, releases }: RoadmapInput): string[] {
  const out = new Map(releases.map((release) => [release.version, release.day]));
  const current = roadmap.steps.find((step) => !out.has(step.version))?.version;
  return roadmap.steps.map((step) => {
    const name = escapeHtml(step.name);
    const words = `<p>${escapeHtml(step.text)}</p>`;
    const day = out.get(step.version);
    if (day !== undefined) {
      const label = `${step.version}, released <time datetime="${day}">${dateInWords(day)}</time>`;
      const more = `<p><a href="{{root}}changelog.html#v${step.version}">What it brought</a></p>`;
      return stopMarkup({ state: "done", label, name, body: `${words}\n${more}` });
    }
    const parts = progress.parts.find((each) => each.version === step.version);
    const counted = parts !== undefined && parts.total >= FEWEST_PARTS && parts.done > 0;
    const now = step.version === current;
    const said = now ? "working on it now" : counted ? "started" : "planned";
    const bar = counted ? `\n${barMarkup(name, parts.done, parts.total)}` : "";
    const state = now ? "now" : "planned";
    return stopMarkup({ state, label: `${step.version}, ${said}`, name, body: `${words}${bar}` });
  });
}

/**
 * Puts the timeline where a page has `<!--roadmaptimeline-->`.
 */
export function expandRoadmap(page: string, input: RoadmapInput): string {
  return page.replaceAll(
    MARK,
    () =>
      `<ol class="timeline">\n${
        [...releasedStops(input.releases), ...plannedStops(input)].join("\n")
      }\n</ol>`,
  );
}
