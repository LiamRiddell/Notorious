/**
 * @module
 * Makes the blurred copies the site's media panels sit on. Each product still in `site/media/ui/`
 * and each clip poster in `site/media/features/` gets `name-backdrop.webp`, the same picture a
 * few dozen pixels wide and softly blurred. The panel scales it up to fill the square, so the
 * soft look costs no blur filter while the page scrolls (the canvas does the same with its
 * shadows: blurred once, drawn as a texture). Run it after adding a picture or a clip:
 *
 * ```
 * deno run --allow-read --allow-write=site --allow-run --allow-env tools/site/backdrops.ts
 * ```
 *
 * It needs `ffmpeg` on the path, or its location in the `FFMPEG` environment variable. A backdrop
 * is made only when it is missing or older than its picture, so a second run does nothing.
 */
import { join } from "@std/path";
import { InvalidOperationError } from "@notorious/validation/errors";
import { printLine } from "../terminal.ts";

/**
 * How wide a backdrop is, in pixels. Small on purpose: scaling it up is the blur.
 */
export const BACKDROP_WIDTH = 64;

/**
 * How much the small copy is blurred first, in its own pixels, so the scaled copy shows color
 * and light but no edges.
 */
export const BACKDROP_SIGMA = 2;

/**
 * How much its color is raised, so a pale picture still tints its panel.
 */
export const BACKDROP_SATURATION = 1.4;

/**
 * One picture and the backdrop made from it.
 */
export interface BackdropJob {
  /**
   * The picture's path.
   */
  readonly source: string;
  /**
   * The backdrop's path.
   */
  readonly target: string;
}

/**
 * The arguments that make one backdrop with ffmpeg.
 */
export function backdropArguments(job: BackdropJob): string[] {
  return [
    "-v",
    "error",
    "-y",
    "-i",
    job.source,
    "-vf",
    `scale=${BACKDROP_WIDTH}:-2:flags=area,format=yuv444p,gblur=sigma=${BACKDROP_SIGMA},eq=saturation=${BACKDROP_SATURATION}`,
    "-c:v",
    "libwebp",
    "-lossless",
    "1",
    job.target,
  ];
}

/**
 * Lists the pictures that want a backdrop: the stills (not their dark copies) and the posters.
 */
export async function backdropJobs(siteFolder: string): Promise<BackdropJob[]> {
  const jobs: BackdropJob[] = [];
  const places: readonly (readonly [string, RegExp])[] = [
    ["ui", /^([a-z][a-z0-9-]*?)(?<!-dark)\.png$/],
    ["features", /^([a-z][a-z0-9-]*)-poster\.png$/],
  ];
  for (const [folderName, pattern] of places) {
    const folder = join(siteFolder, "media", folderName);
    const entries = await Array.fromAsync(Deno.readDir(folder)).catch((error) => {
      // A folder that is not there has no pictures.
      if (error instanceof Deno.errors.NotFound) return [];
      throw error;
    });
    for (const entry of entries) {
      const name = pattern.exec(entry.name)?.[1];
      if (name === undefined) continue;
      jobs.push({
        source: join(folder, entry.name),
        target: join(folder, `${name}-backdrop.webp`),
      });
    }
  }
  return jobs;
}

async function modified(path: string): Promise<number> {
  const details = await Deno.stat(path).catch((error) => {
    // A backdrop that is not there yet is older than everything.
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  });
  return details?.mtime?.getTime() ?? 0;
}

/**
 * Whether the job's backdrop is missing or older than its picture.
 */
export async function backdropIsStale(job: BackdropJob): Promise<boolean> {
  return await modified(job.target) < await modified(job.source);
}

async function main(): Promise<void> {
  const program = Deno.env.get("FFMPEG") ?? "ffmpeg";
  const site = join(Deno.cwd(), "site");
  let made = 0;
  for (const job of await backdropJobs(site)) {
    if (!await backdropIsStale(job)) continue;
    const result = await new Deno.Command(program, { args: backdropArguments(job) }).output();
    if (!result.success) {
      throw new InvalidOperationError({
        message: `ffmpeg could not make the backdrop of ${job.source}`,
      });
    }
    made += 1;
  }
  printLine(`made ${made} backdrop${made === 1 ? "" : "s"}`);
}

if (import.meta.main) await main();
