/**
 * @module
 * Turns a raw recording or screenshot into the files that ship, with ffmpeg: a trimmed WebM, an MP4,
 * a poster PNG, a README GIF for the hero, and the cropped stills. Each step returns the command
 * line it ran, so the run can write them beside the files for anyone to repeat.
 *
 * ```mermaid
 * flowchart LR
 *   Raw["raw WebM"] --> Webm["name.webm"] --> Mp4["name.mp4"]
 *   Webm --> Poster["name-poster.png"]
 *   Webm --> Gif["name.gif (hero)"]
 *   Still["2x screenshot"] --> Cut["readme-hero, social-preview, og"]
 * ```
 */
import { join } from "@std/path";
import { IOError } from "@notorious/validation/errors";
import { runFfmpeg } from "./ffmpegRun.ts";
import {
  cropStillArguments,
  ffmpegCommandLine,
  GIF_LADDER,
  gifArguments,
  mp4Arguments,
  posterArguments,
  STILL_SHOTS,
  trimWebmArguments,
  VIDEO_MP4_QUALITIES,
  VIDEO_WEBM_QUALITIES,
  type VideoShot,
} from "./mediaPlan.ts";
import { SIZE_GOAL_BYTES } from "./featurePlan.ts";
import type { RecordedShot } from "./shots.ts";

/**
 * The most a README GIF may weigh, in bytes.
 */
export const GIF_LIMIT_BYTES = 5_000_000;

/**
 * Runs ffmpeg with `args` and answers the command line it ran.
 */
async function step(args: readonly string[]): Promise<string> {
  await runFfmpeg(args);
  return ffmpegCommandLine(args);
}

/**
 * Runs the command `make` gives for each quality of `qualities` in turn, sharpest first, until the
 * file `output` is within the size goal, and answers the command line that did, or the last one
 * when none does.
 */
async function stepWithinGoal(
  qualities: readonly number[],
  make: (crf: number) => string[],
  output: string,
): Promise<string> {
  let command = "";
  for (const crf of qualities) {
    command = await step(make(crf));
    if ((await Deno.stat(output)).size <= SIZE_GOAL_BYTES) break;
  }
  return command;
}

/**
 * Makes the GIF of `webm` at `gif` with the first settings of the ladder that keep it under the
 * limit, and answers the command line that did. Throws an `IOError` when none does.
 */
async function makeGif(webm: string, gif: string): Promise<string> {
  for (const options of GIF_LADDER) {
    const command = await step(gifArguments(webm, gif, options));
    if ((await Deno.stat(gif)).size <= GIF_LIMIT_BYTES) return command;
  }
  throw new IOError({
    message: `the hero GIF stays over ${GIF_LIMIT_BYTES} bytes at every setting`,
  });
}

/**
 * Makes `<name>.webm`, `<name>.mp4` and `<name>-poster.png` in `folder` from `recorded`, and for the
 * hero `<name>.gif` too, which must stay under the limit. Answers the command lines run.
 */
export async function makeVideoFiles(
  shot: VideoShot,
  recorded: RecordedShot,
  folder: string,
): Promise<string[]> {
  const webm = join(folder, `${shot.name}.webm`);
  const mp4 = join(folder, `${shot.name}.mp4`);
  const commands = [
    await stepWithinGoal(
      VIDEO_WEBM_QUALITIES,
      (crf) => trimWebmArguments(recorded.raw, recorded.startSeconds, shot.seconds, webm, crf),
      webm,
    ),
    await stepWithinGoal(VIDEO_MP4_QUALITIES, (crf) => mp4Arguments(webm, mp4, crf), mp4),
    await step(posterArguments(webm, shot.posterAtSecond, join(folder, `${shot.name}-poster.png`))),
  ];
  if (shot.name !== "hero") return commands;
  commands.push(await makeGif(webm, join(folder, "hero.gif")));
  return commands;
}

/**
 * Makes the three stills in `folder` from the screenshot at `screenshot`, which was taken at twice
 * the pixel density: the README hero as it is, the others cropped to a band and scaled.
 * Answers the command lines run.
 */
export async function makeStillFiles(screenshot: string, folder: string): Promise<string[]> {
  const commands: string[] = [];
  for (const still of STILL_SHOTS) {
    const target = join(folder, `${still.name}.png`);
    if (still.name === "readme-hero") {
      await Deno.copyFile(screenshot, target);
      continue;
    }
    const keep = {
      width: still.keep.width * 2,
      height: still.keep.height * 2,
      top: still.keep.top * 2,
    };
    commands.push(await step(cropStillArguments(screenshot, keep, still.output, target)));
  }
  return commands;
}
