/**
 * @module
 * Opening one story of the built Storybook in a Playwright page, for the screenshot and
 * performance scripts: the stories listed in the build's `index.json`, each story's address in
 * a theme, and waiting until the story has rendered, its play function has finished, the
 * page's fonts have loaded and two more frames have been drawn.
 */
import type { StoryTheme } from "../configuration/theme.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The longest story id accepted; Storybook's ids are a title and a name, kebab cased.
 */
const MAX_STORY_ID_LENGTH = 200;

/**
 * Whether a value is a story id Storybook could have made: lowercase letters, digits and
 * hyphens, which is also always a safe file name.
 */
export function isStoryId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 &&
    value.length <= MAX_STORY_ID_LENGTH &&
    /^[a-z0-9]+(?:-{1,2}[a-z0-9]+)*$/.test(value);
}

/**
 * The ids of every story in a build's `index.json`, in its order. Docs entries, and anything
 * that does not look like a story id, are left out.
 */
export function storyIds(index: unknown): string[] {
  if (typeof index !== "object" || index === null) return [];
  const entries: unknown = Reflect.get(index, "entries");
  if (typeof entries !== "object" || entries === null) return [];
  const ids: string[] = [];
  for (const entry of Object.values(entries)) {
    if (typeof entry !== "object" || entry === null) continue;
    const id: unknown = Reflect.get(entry, "id");
    if (Reflect.get(entry, "type") === "story" && isStoryId(id)) ids.push(id);
  }
  return ids;
}

/**
 * The address of a story alone in its frame, in a theme, with any extra arguments.
 */
export function storyUrl(
  base: string,
  id: string,
  theme: StoryTheme,
  args: Readonly<Record<string, string | number>> = {},
): string {
  const url = new URL("iframe.html", base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("id", id);
  url.searchParams.set("viewMode", "story");
  url.searchParams.set("globals", `theme:${theme}`);
  const pairs = Object.entries(args).map(([key, value]) => `${key}:${value}`);
  if (pairs.length > 0) url.searchParams.set("args", pairs.join(";"));
  return url.href;
}

/**
 * The phases Storybook's preview ends a story's render in when it rendered and its play
 * function passed.
 */
export const PASSED_PHASES: readonly string[] = ["completed", "finished"];

/**
 * Whether a story ended in a phase that means it rendered and its play function passed.
 */
export function storyPassed(phase: string): boolean {
  return PASSED_PHASES.includes(phase);
}

/**
 * A script for the page that is true once the story's render has ended: rendered, played
 * and finished, or stopped with an error.
 */
export const STORY_FINISHED = `(() => {
  const render = globalThis.__STORYBOOK_PREVIEW__?.currentRender;
  return render !== undefined && ["completed", "finished", "errored", "aborted"].includes(render.phase);
})()`;

/**
 * A script for the page that waits for its fonts and two animation frames, then answers the
 * story's phase.
 */
export const STORY_SETTLED = `(async () => {
  await document.fonts.ready;
  for (let frame = 0; frame < 2; frame++) {
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  return globalThis.__STORYBOOK_PREVIEW__?.currentRender?.phase ?? "unknown";
})()`;

/**
 * Opens a story and waits until it is finished and settled; answers its last phase, which
 * is one of PASSED_PHASES when it rendered and its play function passed.
 */
export async function openStory(
  page: PlaywrightPage,
  url: string,
  timeoutMs = 60_000,
): Promise<string> {
  await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
  await page.waitForFunction(STORY_FINISHED, undefined, { timeout: timeoutMs });
  return await page.evaluate<string>(STORY_SETTLED);
}

/**
 * The ids of the stories in a build's `index.json` that carry `tag`, in its order: the stories
 * tagged `forced-colors` are captured again with Windows high contrast emulated (#230).
 */
export function taggedStoryIds(index: unknown, tag: string): string[] {
  if (typeof index !== "object" || index === null) return [];
  const entries: unknown = Reflect.get(index, "entries");
  if (typeof entries !== "object" || entries === null) return [];
  const ids: string[] = [];
  for (const entry of Object.values(entries)) {
    if (typeof entry !== "object" || entry === null) continue;
    const id: unknown = Reflect.get(entry, "id");
    const tags: unknown = Reflect.get(entry, "tags");
    const tagged = Array.isArray(tags) && tags.includes(tag);
    if (Reflect.get(entry, "type") === "story" && isStoryId(id) && tagged) {
      ids.push(id);
    }
  }
  return ids;
}
