/**
 * @module
 * `deno task launch:features`: records the website's ten feature loops from the real app and cuts
 * each one to its clip: a WebM (VP9) and an MP4 (H.264) at no more than 1600 pixels wide, and a
 * poster of its first frame, with a `features.json` that lists them. It needs the development page
 * serving, as `launch:media` does.
 *
 * `--only ask,zoom` makes some loops; `--encode-only` cuts the recordings of an earlier run again
 * (after a crop changes) without recording; `--origin` and `--out` are as for `launch:media`.
 *
 * ```mermaid
 * flowchart LR
 *   Loop["a loop: fresh vault, 2x window, recorded at 2x"] --> Raw["raw WebM and its start"]
 *   Raw --> Cut["crop, trim, VP9 ladder, MP4, poster"]
 *   Cut --> Json["features.json"]
 * ```
 */
import { join, resolve } from "@std/path";
import { checkJson, fieldsOf, list, number, text } from "@notorious/validation";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import { printLine } from "../printing.ts";
import {
  recordAsk,
  recordCursors,
  recordModel,
  recordReview,
  recordUndo,
} from "./featureChatClips.ts";
import {
  recordConnectors,
  recordExport,
  recordLinkAndImage,
  recordStickies,
  recordZoom,
} from "./featureBoardClips.ts";
import {
  concatList,
  deliveredSize,
  FEATURE_CLIPS,
  FEATURE_NAMES,
  type FeatureClip,
  type FeatureEntry,
  featureMp4Arguments,
  featurePosterArguments,
  featuresJson,
  featureWebmArguments,
  SIZE_GOAL_BYTES,
  WEBM_QUALITIES,
} from "./featurePlan.ts";
import { lineUpTurn } from "./featureBoards.ts";
import { runFfmpeg } from "./ffmpegRun.ts";
import { mediaScript } from "./mediaScript.ts";
import { type RunSetup, withShotRun } from "./runSetup.ts";
import type { FeatureRecording } from "./featureKit.ts";
import type { ShotRun } from "./shotKit.ts";

/**
 * How many pixels a recording has for each pixel of the window.
 */
const RECORDING_SCALE = 2;

/**
 * The options of a run.
 */
export interface FeatureOptions {
  readonly origin: string;
  readonly out: string;
  readonly only: readonly string[];
  readonly encodeOnly: boolean;
}

/**
 * Reads the command line: `--origin`, `--out`, `--only` and the flag `--encode-only`.
 */
export function readFeatureOptions(args: readonly string[]): FeatureOptions {
  let origin = "http://127.0.0.1:47600";
  let out = ".launch-media-out";
  let only: readonly string[] = FEATURE_NAMES;
  let encodeOnly = false;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === "--encode-only") {
      encodeOnly = true;
      continue;
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new ArgumentError({ message: `${flag} needs a value` });
    }
    index++;
    if (flag === "--origin") origin = value;
    else if (flag === "--out") out = value;
    else if (flag === "--only") only = value.split(",").map((name) => name.trim());
    else throw new ArgumentError({ message: `unknown option ${flag}` });
  }
  const unknown = only.find((name) => !FEATURE_NAMES.some((known) => known === name));
  if (unknown !== undefined) throw new ArgumentError({ message: `unknown loop ${unknown}` });
  return { origin, out: resolve(out), only, encodeOnly };
}

const RECORDERS: ReadonlyMap<string, (run: ShotRun) => Promise<FeatureRecording>> = new Map([
  ["ask", recordAsk],
  ["review", recordReview],
  ["undo", recordUndo],
  ["stickies", recordStickies],
  ["connectors", recordConnectors],
  ["link-and-image", recordLinkAndImage],
  ["zoom", recordZoom],
  ["model", recordModel],
  ["export", recordExport],
  ["cursors", recordCursors],
]);

const KEPT = fieldsOf({
  startMs: number({ min: 0, max: 100_000_000_000_000 }),
  frames: list(
    fieldsOf({ file: text({ max: 1000 }), atMs: number({ min: 0, max: 100_000_000_000_000 }) }),
    { max: 100_000 },
  ),
});

/**
 * Cuts the screencast of `clip` into its WebM, MP4 and poster in `folder`, taking the sharpest
 * WebM quality that keeps the file within the size goal, and answers the entry for features.json.
 */
async function cutClip(
  clip: FeatureClip,
  recording: FeatureRecording,
  folder: string,
): Promise<FeatureEntry> {
  const listFile = join(folder, `${clip.name}.frames.txt`);
  await Deno.writeTextFile(listFile, concatList(recording.frames, recording.startMs, clip.seconds));
  const webm = join(folder, `${clip.name}.webm`);
  let webmBytes = 0;
  for (const crf of WEBM_QUALITIES) {
    await runFfmpeg(featureWebmArguments(listFile, clip, crf, webm));
    webmBytes = (await Deno.stat(webm)).size;
    if (webmBytes <= SIZE_GOAL_BYTES) break;
  }
  const mp4 = join(folder, `${clip.name}.mp4`);
  await runFfmpeg(featureMp4Arguments(webm, mp4));
  await runFfmpeg(featurePosterArguments(webm, join(folder, `${clip.name}-poster.png`)));
  await Deno.remove(listFile);
  return entryOf(clip, webmBytes, (await Deno.stat(mp4)).size);
}

/**
 * The features.json entry of a clip whose files weigh `webmBytes` and `mp4Bytes`.
 */
function entryOf(clip: FeatureClip, webmBytes: number, mp4Bytes: number): FeatureEntry {
  const size = deliveredSize(clip.crop, RECORDING_SCALE);
  return {
    name: clip.name,
    webm: `${clip.name}.webm`,
    mp4: `${clip.name}.mp4`,
    poster: `${clip.name}-poster.png`,
    webmBytes,
    mp4Bytes,
    seconds: clip.seconds,
    width: size.width,
    height: size.height,
  };
}

/**
 * Where the frames of a loop and the moment its clip begins are kept between runs, so a crop can
 * be changed and the clip cut again without recording.
 */
function keptPath(out: string, name: string): string {
  return join(out, "raw", `${name}.feature.json`);
}

/**
 * Reads a loop's kept recording, or throws an `IOError` when none was made.
 */
async function readKept(out: string, name: string): Promise<FeatureRecording> {
  let kept: string;
  try {
    kept = await Deno.readTextFile(keptPath(out, name));
  } catch (error) {
    throw new IOError({ message: `no kept recording of ${name}`, cause: error });
  }
  const parsed = checkJson(KEPT, kept, "kept recording");
  if (!parsed.ok) throw new IOError({ message: `the kept recording of ${name} is unreadable` });
  return parsed.value;
}

/**
 * Makes the loops `options.only` names, or cuts their kept recordings again, and writes
 * features.json for every clip in the folder.
 */
async function makeFeatures(options: FeatureOptions): Promise<void> {
  // Record the chosen loops (or read their kept recordings), cut each, then list what is in the folder.
  const folder = join(options.out, "features");
  await Deno.mkdir(folder, { recursive: true });
  const chosen = FEATURE_CLIPS.filter((clip) => options.only.includes(clip.name));
  const cut = async (clip: FeatureClip, recording: FeatureRecording) => {
    await Deno.writeTextFile(keptPath(options.out, clip.name), JSON.stringify(recording));
    const entry = await cutClip(clip, recording, folder);
    printLine(`${clip.name}: ${entry.webmBytes} bytes`);
  };
  if (options.encodeOnly) {
    for (const clip of chosen) await cut(clip, await readKept(options.out, clip.name));
  } else {
    const setup: RunSetup = {
      origin: options.origin,
      out: options.out,
      script: (vault) => () => {
        const demo = vault();
        const heroBoard = demo?.heroBoard ?? "";
        return [lineUpTurn(heroBoard), ...mediaScript(heroBoard, demo?.planBoard ?? "")];
      },
    };
    await withShotRun(setup, async (run) => {
      for (const clip of chosen) {
        const record = RECORDERS.get(clip.name);
        if (record === undefined) continue;
        printLine(`recording ${clip.name}`);
        await cut(clip, await record(run));
      }
    });
  }
  await writeFeaturesJson(folder);
}

/**
 * Writes features.json for the clips whose files are in `folder`, in the website's order.
 */
async function writeFeaturesJson(folder: string): Promise<void> {
  const entries: FeatureEntry[] = [];
  for (const clip of FEATURE_CLIPS) {
    try {
      const webm = (await Deno.stat(join(folder, `${clip.name}.webm`))).size;
      const mp4 = (await Deno.stat(join(folder, `${clip.name}.mp4`))).size;
      entries.push(entryOf(clip, webm, mp4));
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  await Deno.writeTextFile(join(folder, "features.json"), featuresJson(entries));
}

if (import.meta.main) {
  await makeFeatures(readFeatureOptions(Deno.args));
  printLine("done");
}
