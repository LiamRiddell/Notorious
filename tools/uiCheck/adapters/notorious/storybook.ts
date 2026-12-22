/**
 * @module
 * Storybook as the check's source of targets: every story of a static build, drawn in the
 * variants the pitfalls ask for (P2, P9, P11, P28): light at the test run's 1200 by 900 with the
 * focus and pointer walks, the accented and longer pseudo-language, the mirrored one (compared
 * with light), dark, and a narrow 800 by 600 window. A story is ready when Storybook's preview
 * says it finished and the fonts and two frames have settled, as the screenshot tool waits.
 */
import type { CheckTarget, CheckVariant } from "../../core/engine.ts";
import { openStory } from "../../../../storybook/scripts/storyPages.ts";
import type { Readiness } from "./browser.ts";
import type { PlaywrightPage } from "../../../../storybook/scripts/storybookPackages.ts";

/**
 * A Notorious variant: the core's fields and the Storybook globals that draw it.
 */
export interface StoryVariant extends CheckVariant {
  readonly globals: string;
}

/**
 * The variants a story is drawn in, by name.
 */
export const STORY_VARIANTS: readonly StoryVariant[] = Object.freeze([
  {
    name: "light",
    viewport: { w: 1200, h: 900 },
    probes: true,
    globals: "theme:light;language:en",
  },
  {
    name: "long-text",
    viewport: { w: 1200, h: 900 },
    probes: false,
    globals: "theme:light;language:en-XA",
  },
  {
    name: "mirrored",
    viewport: { w: 1200, h: 900 },
    probes: false,
    mirrors: "light",
    globals: "theme:light;language:ar-XB",
  },
  { name: "dark", viewport: { w: 1200, h: 900 }, probes: false, globals: "theme:dark;language:en" },
  {
    name: "narrow",
    viewport: { w: 800, h: 600 },
    probes: false,
    globals: "theme:light;language:en-XA",
  },
]);

/**
 * The address of a story alone in its frame with a variant's globals.
 */
export function storyAddress(base: string, id: string, globals: string): string {
  const url = new URL("iframe.html", base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("id", id);
  url.searchParams.set("viewMode", "story");
  url.searchParams.set("globals", globals);
  return url.href;
}

/**
 * A story as a check target.
 */
export function storyTarget(base: string, id: string): CheckTarget {
  return {
    id,
    url: (variant) => {
      const named = STORY_VARIANTS.find((candidate) => candidate.name === variant.name);
      return storyAddress(base, id, named?.globals ?? "theme:light;language:en");
    },
  };
}

/**
 * Waits for a story the way the screenshot tool does.
 */
export const STORY_READINESS: Readiness = async (
  page: PlaywrightPage,
  url: string,
): Promise<void> => {
  await openStory(page, url, 60_000);
};
