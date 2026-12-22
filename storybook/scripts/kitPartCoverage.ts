/**
 * @module
 * Which kit parts the app and the canvas draw, and which of them have a story of their own in
 * `Kit/Parts` (#1378, the 0.8.0 component goal). A part is drawn wherever a source names
 * `Nui.<Part>`; it has a story when packages/ui/stories/kit.stories.tsx makes one with
 * `part("<Part>")`. storybook/tests/kitPartStories.test.ts reads the repository with these and
 * fails on a part drawn with no story, so a part the app starts to draw arrives with its story.
 * Everything here but `readDrawnParts` is pure, so the rules are tested on any text.
 */
import { join } from "@std/path";

/**
 * The longest part name read: longer than any the kit declares, short enough that a run of
 * letters in hostile text is never read as one.
 */
const MAX_PART_NAME_LENGTH = 64;

/**
 * A kit part named in a source: `Nui.` then a name that starts with a capital, as every kit
 * component's does. `Nui.utils` and the other helpers start lower case and are not parts.
 */
const DRAWN_PART = /(?<![\w$.])Nui\.([A-Z][A-Za-z0-9]*)/g;

/**
 * A story of `Kit/Parts`: `part("<Part>"`, the call kit.stories.tsx makes each story with.
 */
const STORIED_PART = /\bpart\(\s*"([A-Z][A-Za-z0-9]*)"/g;

/**
 * The kit parts `source` names, by name. A name in a comment counts, so a part is never missed
 * because of how it is written down.
 */
export function partsNamedIn(source: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(DRAWN_PART)) {
    const name = match[1];
    if (name !== undefined && name.length <= MAX_PART_NAME_LENGTH) names.add(name);
  }
  return names;
}

/**
 * The parts the `Kit/Parts` stories file `source` makes a story of, by name.
 */
export function storiedParts(source: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(STORIED_PART)) {
    const name = match[1];
    if (name !== undefined && name.length <= MAX_PART_NAME_LENGTH) names.add(name);
  }
  return names;
}

/**
 * The parts in `drawn` with no story in `storied`, in alphabetical order.
 */
export function missingStories(
  drawn: ReadonlySet<string>,
  storied: ReadonlySet<string>,
): string[] {
  return [...drawn].filter((name) => !storied.has(name)).sort();
}

/**
 * Whether a file is a source whose parts count: TypeScript, written by hand, not a test.
 */
export function isPartSource(name: string): boolean {
  return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts");
}

/**
 * The kit parts every source under `folders` names, walking each folder and the folders in it.
 */
export async function readDrawnParts(folders: readonly string[]): Promise<Set<string>> {
  const names = new Set<string>();
  const waiting = [...folders];
  for (let folder = waiting.pop(); folder !== undefined; folder = waiting.pop()) {
    for await (const entry of Deno.readDir(folder)) {
      const path = join(folder, entry.name);
      if (entry.isDirectory) waiting.push(path);
      else if (entry.isFile && isPartSource(entry.name)) {
        for (const name of partsNamedIn(await Deno.readTextFile(path))) names.add(name);
      }
    }
  }
  return names;
}
