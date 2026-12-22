/**
 * @module
 * Which stories keep a screenshot baseline (#1413). `deno task storybook:screenshots` captures
 * every story in light and dark (and the stories tagged `forced-colors` again in Windows high
 * contrast), and each of those pictures is either committed in storybook/baselines/ or its story
 * is tagged `unsteady-picture`, with the reason in a comment beside the tag, and keeps none.
 * storybook/tests/screenshotBaselines.test.ts reads the story files and the baselines with these,
 * with no browser and no build, and fails on a story with neither, on an unsteady story that
 * still keeps a baseline and on a baseline that belongs to no story, so a new screen or kit part
 * cannot arrive without its pictures.
 *
 * The story ids are worked out from each file's source the way Storybook 10 works them out
 * (`toId(meta.id ?? meta.title, storyNameFromExport(name))` in its csf module), and
 * the tags the way it combines them (the file's, then the story's, `!tag` taking one away).
 * Everything here but `readBaselineCoverage` is pure, so each rule is tested on any text.
 */
import { join, toFileUrl } from "@std/path";
import { exportSources, metaSource } from "./canvasStoryCoverage.ts";
import {
  expectedPictureNames,
  folderFileNames,
  parsePictureName,
  sortPictures,
} from "./screenshotFiles.ts";
import { isStoryId } from "./storyPages.ts";

/**
 * The tag of the stories whose picture is written and never compared (screenshots.ts).
 */
export const UNSTEADY_PICTURE_TAG = "unsteady-picture";

/**
 * The tag of the stories captured again with Windows high contrast emulated (screenshots.ts).
 */
export const FORCED_COLORS_PICTURE_TAG = "forced-colors";

/**
 * The longest title or export name read: longer than any the stories use.
 */
const MAX_NAME_LENGTH = 200;

/**
 * Storybook's story name for an export's name (`toStartCaseStr`): words split at underscores,
 * hyphens, dots, a capital that starts a word and the edges of a run of digits, each word
 * capitalized, `FoldAFlow` becoming `Fold A Flow` and `Zoom2x` becoming `Zoom 2 X`.
 */
export function storyNameFromExport(exportName: string): string {
  return exportName
    .replace(/_/g, " ")
    .replace(/-/g, " ")
    .replace(/\./g, " ")
    .replace(/([^\n])([A-Z])([a-z])/g, "$1 $2$3")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-z])([0-9])/gi, "$1 $2")
    .replace(/([0-9])([a-z])/gi, "$1 $2")
    .replace(
      /(\s|^)(\w)/g,
      (_whole: string, space: string, first: string) => `${space}${first.toUpperCase()}`,
    )
    .replace(/ +/g, " ")
    .trim();
}

/**
 * Storybook's `sanitize`: lowercase, each punctuation mark or space a hyphen, runs of hyphens
 * one, and none at either end.
 */
export function sanitizeIdPart(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ \u2019\u2013\u2014\u2015\u2032\u00bf'`~!@#$%^&*()_|+\-=?;:",.<>{}[\]\\/]/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");
}

/**
 * The id Storybook gives the story exported as `exportName` from a file titled `title`, or
 * undefined when either is empty or too long, or the id is not one a picture can be named by.
 */
export function storyIdOf(
  title: string,
  exportName: string,
): string | undefined {
  if (title.length > MAX_NAME_LENGTH || exportName.length > MAX_NAME_LENGTH) {
    return undefined;
  }
  const kind = sanitizeIdPart(title);
  const name = sanitizeIdPart(storyNameFromExport(exportName));
  if (kind === "" || name === "") return undefined;
  const id = `${kind}--${name}`;
  return isStoryId(id) ? id : undefined;
}

/**
 * The tags written at the top level of a story or of a file's meta (`  tags: ["a", "!b"]`, two
 * spaces in as `deno fmt` leaves them), in order; none when it has no such line. A `tags` field
 * nested deeper, in the story's arguments for example, is not the story's.
 */
export function tagsIn(source: string): string[] {
  const list = /(?:^|\n) {2}tags\s*:\s*\[([^\]]*)\]/.exec(source)?.[1];
  if (list === undefined) return [];
  return [...list.matchAll(/["']([^"'\n]*)["']/g)].flatMap((match) => match[1] ?? []);
}

/**
 * The tags of a story as Storybook combines them: the file's, then the story's, a tag written
 * `!tag` taking `tag` away.
 */
export function combineTags(
  ...lists: readonly (readonly string[])[]
): Set<string> {
  const tags = new Set<string>();
  for (const tag of lists.flat()) {
    if (tag.startsWith("!")) tags.delete(tag.slice(1));
    else tags.add(tag);
  }
  return tags;
}

/**
 * What the check needs of one story: where it is written, its id and its picture tags.
 */
export interface StoryPictures {
  /**
   * The story file, from the repository's root, and the export, as `file#Export`.
   */
  readonly reference: string;
  readonly id: string;
  /**
   * Tagged `unsteady-picture`: its pictures are never compared and it keeps no baseline.
   */
  readonly unsteady: boolean;
  /**
   * Tagged `forced-colors`: it is captured again with Windows high contrast emulated.
   */
  readonly forced: boolean;
}

/**
 * A file's meta field written as a string at its top level (`  title: "App/Screens"`), or
 * undefined.
 */
function metaText(meta: string, field: "id" | "title"): string | undefined {
  return new RegExp(`(?:^|\\n) {2}${field}\\s*:\\s*"([^"\\n]*)"`).exec(meta)
    ?.[1];
}

/**
 * The stories of one story file, or a sentence saying why they cannot be worked out: the file
 * has no meta with a title, or an export whose id Storybook could not name a picture by.
 */
export function storiesOfFile(
  file: string,
  source: string,
): StoryPictures[] | string {
  const meta = metaSource(source);
  const kind = metaText(meta, "id") ?? metaText(meta, "title");
  if (kind === undefined) return `${file} has no "const meta" with a title`;
  const metaTags = tagsIn(meta);
  const stories: StoryPictures[] = [];
  for (const [exportName, body] of exportSources(source)) {
    const id = storyIdOf(kind, exportName);
    if (id === undefined) {
      return `${file}#${exportName} has no story id a picture can be named by`;
    }
    const tags = combineTags(metaTags, tagsIn(body));
    stories.push({
      reference: `${file}#${exportName}`,
      id,
      unsteady: tags.has(UNSTEADY_PICTURE_TAG),
      forced: tags.has(FORCED_COLORS_PICTURE_TAG),
    });
  }
  return stories;
}

/**
 * What the check reads from the repository: the stories of every story file, the files whose
 * stories could not be worked out, and the file names in storybook/baselines/.
 */
export interface BaselineInputs {
  readonly stories: readonly StoryPictures[];
  readonly unreadable: readonly string[];
  readonly baselines: readonly string[];
}

/**
 * The problems with two stories that share an id: the build would refuse them, and they would
 * share pictures.
 */
function duplicateProblems(stories: readonly StoryPictures[]): string[] {
  const seen = new Map<string, string>();
  const problems: string[] = [];
  for (const story of stories) {
    const earlier = seen.get(story.id);
    if (earlier === undefined) {
      seen.set(story.id, story.reference);
      continue;
    }
    problems.push(`${story.reference} has the id ${story.id} of ${earlier}`);
  }
  return problems;
}

/**
 * The problems with one story's pictures: a steady story missing one of its baselines, and an
 * unsteady story still keeping one.
 */
function storyProblems(
  story: StoryPictures,
  present: ReadonlySet<string>,
): string[] {
  const names = [
    ...expectedPictureNames([story.id], story.forced ? [story.id] : []),
  ].sort();
  if (story.unsteady) {
    return names.filter((name) => present.has(name)).map((name) =>
      `${story.reference} is tagged ${UNSTEADY_PICTURE_TAG} but keeps baselines/${name}; ` +
      `delete it`
    );
  }
  return names.filter((name) => !present.has(name)).map((name) =>
    `${story.reference} has no baselines/${name}: run ` +
    `\`deno task storybook:screenshots ${story.id} --update\`, or tag it ` +
    `${UNSTEADY_PICTURE_TAG} with the reason when its picture changes from run to run`
  );
}

/**
 * Every problem with the baselines, in order: files whose stories could not be read, ids
 * shared, each story's missing or unwanted pictures, then the baselines of no story and the
 * PNG files not named as a picture. None means every story keeps a baseline of each of its
 * pictures or is tagged `unsteady-picture`.
 */
export function baselineProblems(inputs: BaselineInputs): string[] {
  const present = new Set(inputs.baselines);
  const steady = inputs.stories.filter((story) => !story.unsteady);
  const kept = expectedPictureNames(
    steady.map((story) => story.id),
    steady.filter((story) => story.forced).map((story) => story.id),
  );
  const ids = new Set(inputs.stories.map((story) => story.id));
  const sorted = sortPictures(inputs.baselines, kept);
  // A stale picture of an unsteady story is already named by its story's problem.
  const stale = sorted.stale.filter((name) => !ids.has(parsePictureName(name)?.id ?? ""));
  return [
    ...inputs.unreadable,
    ...duplicateProblems(inputs.stories),
    ...inputs.stories.flatMap((story) => storyProblems(story, present)),
    ...stale.map((name) => `baselines/${name} belongs to no story; delete it`),
    ...sorted.foreign.map((name) => `baselines/${name} is not named as a picture`),
  ];
}

/**
 * Whether a file name is a story file Storybook reads (`*.stories.tsx`, as main.ts says).
 */
export function isStoryFile(name: string): boolean {
  return /^[a-z][a-zA-Z0-9]*\.stories\.tsx$/.test(name);
}

/**
 * Every story file of the packages under `root`, as `packages/<package>/stories/<file>`, in
 * order: the files the stories pattern of storybook/configuration/main.ts finds.
 */
export async function storyFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  for (const packageName of await folderNames(join(root, "packages"))) {
    const stories = join(root, "packages", packageName, "stories");
    for (const name of await folderFileNames(toFileUrl(stories))) {
      if (isStoryFile(name)) {
        files.push(`packages/${packageName}/stories/${name}`);
      }
    }
  }
  return files.sort();
}

/**
 * The folders directly in a folder, in name order.
 */
async function folderNames(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory) names.push(entry.name);
  }
  return names.sort();
}

/**
 * Reads everything the check needs from the repository at `root`.
 */
export async function readBaselineCoverage(
  root: string,
): Promise<BaselineInputs> {
  const stories: StoryPictures[] = [];
  const unreadable: string[] = [];
  for (const file of await storyFiles(root)) {
    const read = storiesOfFile(file, await Deno.readTextFile(join(root, file)));
    if (typeof read === "string") unreadable.push(read);
    else stories.push(...read);
  }
  const baselines = await folderFileNames(
    toFileUrl(join(root, "storybook", "baselines")),
  );
  return { stories, unreadable, baselines };
}
