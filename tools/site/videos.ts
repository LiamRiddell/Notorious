/**
 * @module
 * The product videos on the pages are real recordings of the app, kept in `site/media/features/`:
 * `name.webm`, `name.mp4` and a poster, `name-poster.png` (and `name-poster.webp` when there is
 * one). A page asks for one in a stage, the one frame every product shot and video sits in:
 * `<site-stage name="ask" still="approval-card" alt="..."></site-stage>`. With a clip, the stage
 * holds a muted, looping `video` that the page's script plays only while it is in view, with its
 * poster loaded when it nears the screen (or at once with `eager="true"`, for the first screen).
 * Until the clip exists, the stage holds the nearest real still from `site/media/ui/`, and with
 * neither it holds nothing, never a drawing. The stage is the kit's media panel: a square holding
 * the clip or still sharp and centered, over a blurred copy of the same picture that fills the
 * panel. The copy is made ahead of the build as `name-backdrop.webp` (a few dozen pixels wide, by
 * `tools/site/backdrops.ts`), so no blur is computed while the page scrolls. As for pictures, the build refuses a poster or a
 * still with more than twice the pixels of the width it is shown at.
 */
import { join } from "@std/path";
import { ArgumentError } from "@notorious/validation/errors";
import { type Infer, list, number, object, read, text } from "@notorious/validation";
import { escapeHtml } from "./escape.ts";
import { type PictureDetails, pngSize } from "./pictures.ts";

/**
 * What the build knows about one clip's files.
 */
export interface VideoDetails {
  /**
   * The poster's width in pixels, which is the clip's.
   */
  readonly width: number;
  /**
   * The poster's height in pixels.
   */
  readonly height: number;
  /**
   * The clip's length in seconds, when `features.json` gives it.
   */
  readonly seconds?: number;
  /**
   * The size of the WebM file in bytes, when `features.json` gives it.
   */
  readonly webmBytes?: number;
  /**
   * The size of the MP4 file in bytes, when `features.json` gives it.
   */
  readonly mp4Bytes?: number;
  /**
   * Whether `name-poster.webp` exists beside the PNG poster.
   */
  readonly hasWebp: boolean;
  /**
   * Whether `name-backdrop.webp`, the pre-blurred copy of the poster, exists.
   */
  readonly hasBackdrop?: boolean;
}

const DEFAULT_SHOWN = 1000;
const VARIANTS = ["", "fill", "plain"];
const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const TAG = /<site-stage((?:\s+[a-z][a-z0-9-]*="[^"]*")*)\s*><\/site-stage>/g;
const ATTRIBUTE = /([a-z][a-z0-9-]*)="([^"]*)"/g;

async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, (error) => {
    // A missing file is the answer, not a failure.
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  });
}

const FILE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.(webm|mp4|png)$/;

/**
 * The shape of `site/media/features/features.json`, which the clip recorder writes beside the
 * clips: for each one its files, their sizes in bytes, its length and the pixels of its poster.
 */
export const featuresSchema = object({
  clips: list(
    object({
      name: text({ min: 1, max: 40, pattern: NAME }),
      webm: text({ max: 60, pattern: FILE_NAME }),
      mp4: text({ max: 60, pattern: FILE_NAME }),
      poster: text({ max: 60, pattern: FILE_NAME }),
      webmBytes: number({ min: 1, max: 20 * 1024 * 1024, whole: true }),
      mp4Bytes: number({ min: 1, max: 20 * 1024 * 1024, whole: true }),
      seconds: number({ min: 1, max: 60, whole: true }),
      width: number({ min: 1, max: 8192, whole: true }),
      height: number({ min: 1, max: 8192, whole: true }),
    }),
    { max: 64 },
  ),
});

type FeatureClip = Infer<typeof featuresSchema>["clips"][number];

/**
 * Checks one clip of `features.json` against the files beside it: the three files must be named
 * for the clip, exist at the sizes the file says, and the poster must have the pixels it says.
 * A file that has moved on without `features.json` is an error, so the page never shows a clip
 * the list does not describe.
 */
async function checkClip(folder: string, clip: FeatureClip): Promise<VideoDetails> {
  const expected = [`${clip.name}.webm`, `${clip.name}.mp4`, `${clip.name}-poster.png`];
  if (clip.webm !== expected[0] || clip.mp4 !== expected[1] || clip.poster !== expected[2]) {
    throw new ArgumentError({
      message: `features.json names other files than clip "${clip.name}"`,
    });
  }
  const sizes = [clip.webmBytes, clip.mp4Bytes];
  for (const [index, file] of expected.slice(0, 2).entries()) {
    const found = await Deno.stat(join(folder, file)).catch((error) => {
      // A missing file is reported as a clip that is not whole.
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    });
    if (found === null || found.size !== sizes[index]) {
      throw new ArgumentError({
        message: `clip "${clip.name}" has no ${file} of the size features.json gives`,
      });
    }
  }
  const pixels = pngSize(await Deno.readFile(join(folder, clip.poster)));
  if (pixels === null || pixels.width !== clip.width || pixels.height !== clip.height) {
    throw new ArgumentError({
      message:
        `the poster of clip "${clip.name}" is not the ${clip.width} by ${clip.height} that features.json says`,
    });
  }
  return {
    width: clip.width,
    height: clip.height,
    seconds: clip.seconds,
    webmBytes: clip.webmBytes,
    mp4Bytes: clip.mp4Bytes,
    hasWebp: await exists(join(folder, `${clip.name}-poster.webp`)),
    hasBackdrop: await exists(join(folder, `${clip.name}-backdrop.webp`)),
  };
}

/**
 * Reads the clips of `features.json` (each checked by `checkClip`) from `site/media/features/`.
 */
async function readListedClips(folder: string): Promise<Map<string, VideoDetails>> {
  const found = new Map<string, VideoDetails>();
  const listing = await Deno.readTextFile(join(folder, "features.json")).catch((error) => {
    // No list yet means no listed clips.
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  });
  if (listing === null) return found;
  const features = read(featuresSchema, JSON.parse(listing), "features.json");
  for (const clip of features.clips) {
    if (found.has(clip.name)) {
      throw new ArgumentError({ message: `features.json lists clip "${clip.name}" twice` });
    }
    found.set(clip.name, await checkClip(folder, clip));
  }
  return found;
}

/**
 * Reads `site/media/features/`: every clip `features.json` lists, each checked against its files,
 * and then any other complete clip (both videos and a poster, as the hero), by name.
 */
export async function readVideos(siteFolder: string): Promise<Map<string, VideoDetails>> {
  const folder = join(siteFolder, "media", "features");
  const found = await readListedClips(folder);
  const entries = await Array.fromAsync(Deno.readDir(folder)).catch((error) => {
    // No clip folder yet means no clips.
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  });
  for (const entry of entries) {
    const suffix = "-poster.png";
    if (!entry.name.endsWith(suffix)) continue;
    const name = entry.name.slice(0, -suffix.length);
    if (!NAME.test(name) || found.has(name)) continue;
    const size = pngSize(await Deno.readFile(join(folder, entry.name)));
    const complete = await exists(join(folder, `${name}.webm`)) &&
      await exists(join(folder, `${name}.mp4`));
    if (size === null || !complete) continue;
    found.set(name, {
      width: size.width,
      height: size.height,
      hasWebp: await exists(join(folder, `${name}-poster.webp`)),
      hasBackdrop: await exists(join(folder, `${name}-backdrop.webp`)),
    });
  }
  return found;
}

function drawBackdrop(source: string, present: boolean | undefined, eager: boolean): string {
  if (present !== true) return "";
  return `<img class="nui-media-panel__backdrop" src="${source}" alt="" aria-hidden="true" loading="${
    eager ? "eager" : "lazy"
  }" decoding="async">`;
}

function drawVideo(
  name: string,
  alt: string,
  details: VideoDetails,
  eager: boolean,
): string {
  const base = `{{root}}media/features/${name}`;
  const poster = `${base}-poster.${details.hasWebp ? "webp" : "png"}`;
  const posterAttribute = eager ? `poster="${poster}"` : `data-poster="${poster}"`;
  return `<video muted loop playsinline preload="${
    eager ? "metadata" : "none"
  }" width="${details.width}" height="${details.height}" ${posterAttribute} aria-label="${
    escapeHtml(alt)
  }" class="nui-media-panel__media" data-clip><source src="${base}.webm" type="video/webm"><source src="${base}.mp4" type="video/mp4"></video>`;
}

function drawStill(name: string, alt: string, details: PictureDetails, eager: boolean): string {
  const base = `{{root}}media/ui/${name}`;
  const webp = details.hasWebp ? `<source srcset="${base}.webp" type="image/webp">` : "";
  const dark = details.hasDark
    ? `<source srcset="${base}-dark.webp" media="(prefers-color-scheme: dark)" type="image/webp">`
    : "";
  return `<picture class="nui-media-panel__media">${dark}${webp}<img src="${base}.png" width="${details.width}" height="${details.height}" alt="${
    escapeHtml(alt)
  }" loading="${eager ? "eager" : "lazy"}" decoding="async"></picture>`;
}

/**
 * What a `<site-stage>` tag asks for, read and checked.
 */
interface StageRequest {
  readonly name: string;
  readonly stillName: string;
  readonly shown: number;
  readonly eager: boolean;
  readonly alt: string;
  readonly variant: string;
  readonly classes: string;
  readonly hidden: string;
}

/**
 * Reads the attributes of one stage tag. A name that is not plain, a width that is not a whole
 * number and a variant nobody defined are errors.
 */
function readStageRequest(attributes: string): StageRequest {
  // Read every attribute, then check the name, the width and the variant one after the other, so
  // each refusal names what was wrong with the tag.
  const given = new Map<string, string>();
  for (const match of attributes.matchAll(ATTRIBUTE)) given.set(match[1] ?? "", match[2] ?? "");
  const name = given.get("name") ?? "";
  const stillName = given.get("still") ?? "";
  for (const value of [name, stillName]) {
    if (value !== "" && !NAME.test(value)) {
      throw new ArgumentError({ message: `stage name "${value}" is not a plain name` });
    }
  }
  const shown = Number(given.get("shown") ?? DEFAULT_SHOWN);
  if (!Number.isInteger(shown) || shown < 1) {
    throw new ArgumentError({
      message: `stage "${name}" says it is shown at a width that is no whole number`,
    });
  }
  const variant = given.get("variant") ?? "";
  if (!VARIANTS.includes(variant)) {
    throw new ArgumentError({ message: `stage "${name}" asks for an unknown variant` });
  }
  const classes = [
    "nui-media-panel",
    variant === "" ? "" : `nui-media-panel--${variant}`,
    given.get("class") ?? "",
  ].filter((word) => word !== "").join(" ");
  return {
    name,
    stillName,
    shown,
    eager: given.get("eager") === "true",
    alt: given.get("alt") ?? "",
    variant,
    classes,
    hidden: given.get("hidden") === "true" ? " hidden" : "",
  };
}

/**
 * Replaces every `<site-stage>` tag with its stage: the clip when it exists, else the named still,
 * else nothing. A name that is not a plain lowercase name is an error. A stage with no variant is
 * the square panel over its blurred backdrop; `variant="fill"` and `variant="plain"` draw no
 * backdrop (see `kitMediaPanel.ts`).
 */
export function renderStages(
  html: string,
  videos: ReadonlyMap<string, VideoDetails>,
  pictures: ReadonlyMap<string, PictureDetails>,
): string {
  return html.replaceAll(TAG, (_whole, attributes: string) => {
    // A stage is a clip when its files exist, else the named still, else nothing; sizes are
    // checked either way.
    const { name, stillName, shown, eager, alt, variant, classes, hidden } = readStageRequest(
      attributes,
    );
    const backdropAllowed = variant === "";
    const video = videos.get(name);
    const still = pictures.get(stillName);
    let content = "";
    if (video !== undefined) {
      if (video.width > shown * 2) {
        throw new ArgumentError({
          message:
            `clip "${name}" has a ${video.width} px poster but is shown at most ${shown} px wide`,
        });
      }
      content = drawBackdrop(
        `{{root}}media/features/${name}-backdrop.webp`,
        backdropAllowed && video.hasBackdrop,
        eager,
      ) + drawVideo(name, alt, video, eager);
    } else if (still !== undefined) {
      if (still.width > shown) {
        throw new ArgumentError({
          message: `picture "${stillName}" is ${
            still.width * 2
          } px wide but is shown at most ${shown} px wide`,
        });
      }
      content = drawBackdrop(
        `{{root}}media/ui/${stillName}-backdrop.webp`,
        backdropAllowed && still.hasBackdrop === true,
        eager,
      ) + drawStill(stillName, alt, still, eager);
    }
    return content === "" ? "" : `<div class="${escapeHtml(classes)}"${hidden}>${content}</div>`;
  });
}
