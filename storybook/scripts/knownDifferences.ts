/**
 * @module
 * The ratchet on the pictures that differ from their baselines (ADR-0597). Most baselines were
 * taken before changes that were meant, so a compare that fails on every difference cannot tell a
 * change's own difference from that drift. `storybook/knownDifferences.json` lists each picture
 * known to differ, with the count of differing pixels when it was listed; a compare fails on a
 * picture that differs and is not listed, on one that differs by more pixels than listed, and on a
 * listed picture that now matches (it must be removed). The file can only shrink: once seeding is
 * over, `storybook/tests/knownDifferences.test.ts` fails on an entry added or raised against the
 * base branch. Retaking a picture, with its row in `retakes.json`, is how an entry leaves.
 */
import {
  boolean,
  checkJson,
  dictionary,
  number,
  object,
} from "../../packages/validation/module.ts";
import {
  ArgumentError,
  fallbackWhenExpected,
  NotFoundError,
} from "../../packages/validation/errors.ts";
import type { ComparisonResult } from "./imageComparison.ts";
import { parsePictureName } from "./screenshotFiles.ts";

/**
 * The most pictures the file may list: every story in both themes with its forced-colors pictures,
 * with room to grow, so a runaway file is a refusal and not a slow read.
 */
export const MAX_KNOWN_DIFFERENCES = 20_000;

/**
 * A 1280 by 800 picture has this many pixels, the most a listed count can be.
 */
const MOST_PIXELS = 1_280 * 800;

/**
 * The pictures known to differ, as read.
 */
export interface KnownDifferences {
  /**
   * True while the list is still being filled from the full compare: entries may be added. False
   * once it is complete, and then an entry may only be removed or lowered.
   */
  readonly seeding: boolean;
  /**
   * Picture file name (`app-screens--home.light.png`) to the differing pixels when it was listed.
   */
  readonly pictures: Readonly<Record<string, number>>;
}

const KNOWN = object({
  seeding: boolean(),
  pictures: dictionary(number({ min: 1, max: MOST_PIXELS, whole: true }), {
    max: MAX_KNOWN_DIFFERENCES,
  }),
});

/**
 * Reads the file's text: every key is the file name of a picture the screenshots write, every
 * count a whole number of pixels. A malformed file is refused with its place named.
 */
export function readKnownDifferences(content: string): KnownDifferences {
  const result = checkJson(KNOWN, content, "knownDifferences.json");
  if (!result.ok) {
    throw new ArgumentError({
      message:
        `knownDifferences.json is not readable: ${result.problem.path} ${result.problem.message}`,
    });
  }
  for (const name of Object.keys(result.value.pictures)) {
    if (parsePictureName(name) === undefined) {
      throw new ArgumentError({
        message: `knownDifferences.json lists ${
          JSON.stringify(name.slice(0, 80))
        }, which is not a picture's file name`,
      });
    }
  }
  return result.value;
}

/**
 * What the ratchet says of one picture: it matches and is not listed, it differs and is not
 * listed (`unlisted`), it differs by no more than listed (`listed`), it differs by more than
 * listed (`worse`), or it matches though listed (`stale`, the entry must be removed).
 */
export type DifferenceVerdict =
  | "clean"
  | "unlisted"
  | "listed"
  | "worse"
  | "stale";

/**
 * Judges a picture's comparison against the list. A picture of another size never counts as
 * listed: its pixel count says nothing.
 */
export function judgeDifference(
  name: string,
  comparison: ComparisonResult | "unreadable" | undefined,
  known: Readonly<Record<string, number>>,
): DifferenceVerdict {
  if (comparison === undefined) return "clean";
  const listed = Object.hasOwn(known, name) ? known[name] : undefined;
  const differs = comparison === "unreadable" || !comparison.matches;
  if (!differs) return listed === undefined ? "clean" : "stale";
  if (
    listed === undefined || comparison === "unreadable" || !comparison.sameSize
  ) {
    return "unlisted";
  }
  return comparison.differentPixels <= listed ? "listed" : "worse";
}

/**
 * The entries `current` added or raised against `base`: what a branch may not do once seeding is
 * over. A picture newly listed is named with its count, a raised one with both counts.
 */
export function grownEntries(
  base: Readonly<Record<string, number>>,
  current: Readonly<Record<string, number>>,
): string[] {
  const grown: string[] = [];
  for (const [name, pixels] of Object.entries(current)) {
    const before = Object.hasOwn(base, name) ? base[name] : undefined;
    if (before === undefined) grown.push(`${name} added at ${pixels}`);
    else if (pixels > before) {
      grown.push(`${name} raised from ${before} to ${pixels}`);
    }
  }
  return grown;
}

/**
 * The words a report line adds for a picture's verdict, or nothing for one the list does not
 * concern.
 */
export function knownNote(verdict: DifferenceVerdict | undefined): string {
  switch (verdict) {
    case "listed":
      return ", listed in knownDifferences.json";
    case "worse":
      return ", WORSE than listed in knownDifferences.json";
    case "stale":
      return ", STALE entry in knownDifferences.json: it matches now, remove it";
    default:
      return "";
  }
}

/**
 * Reads and checks the list at `location` before a run opens a browser, so a missing or malformed
 * file stops the run at once, with a typed error, instead of after the pictures are taken.
 */
export async function loadKnownDifferences(location: URL): Promise<KnownDifferences> {
  let content: string;
  try {
    content = await Deno.readTextFile(location);
  } catch (error) {
    // Only a missing file is expected here; any other failure is thrown on as it is.
    fallbackWhenExpected(error, undefined, Deno.errors.NotFound);
    throw new NotFoundError({
      message: "storybook/knownDifferences.json is missing: the picture compare needs the list",
    });
  }
  return readKnownDifferences(content);
}
