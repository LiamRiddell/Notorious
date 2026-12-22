/**
 * @module
 * The plan of the website's feature loops, as data and pure helpers: the ten clips, the part of the
 * window each keeps, and the ffmpeg arguments that cut a recording down to one clip (WebM and MP4,
 * a poster of the first frame) and the `features.json` that lists the results. Nothing here runs a
 * program or touches a file.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { secondsText } from "./mediaPlan.ts";

/**
 * The part of the 1600 by 1000 window a clip keeps, in CSS pixels from the top left.
 */
export interface CropBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The names of the ten feature loops, in the order the website shows them.
 */
export const FEATURE_NAMES = [
  "ask",
  "review",
  "undo",
  "stickies",
  "connectors",
  "link-and-image",
  "zoom",
  "model",
  "export",
  "cursors",
] as const;

/**
 * The name of one feature loop.
 */
export type FeatureName = typeof FEATURE_NAMES[number];

/**
 * One feature loop: its name, how long it runs and the part of the window it keeps.
 */
export interface FeatureClip {
  readonly name: FeatureName;
  readonly seconds: number;
  readonly crop: CropBox;
  /**
   * The size of the window the loop is recorded in when it is smaller than the standard window, so
   * the area the clip is about fills the frame and the app's text reads at the website's panel
   * size. Absent for a loop recorded in the standard 1600 by 1000 window.
   */
  readonly viewport?: { readonly width: number; readonly height: number };
}

/**
 * The widest a delivered clip is, in pixels.
 */
export const MAX_WIDTH = 1600;

/**
 * The most a delivered file should weigh, in bytes.
 */
export const SIZE_GOAL_BYTES = 1_500_000;

/**
 * The scale filter for a recording already cut to its box when it was taken: a scale down to at
 * most `MAX_WIDTH` pixels wide with an even height, into limited (TV) range.
 */
export function scaleFilter(): string {
  // out_range=tv gives limited range, the one Chrome decodes in VP9; full range does not play.
  return `scale='min(${MAX_WIDTH},iw)':-2:flags=lanczos:out_range=tv`;
}

/**
 * The frame rate a clip is delivered at.
 */
export const FRAME_RATE = 30;

/**
 * The arguments that play the concat list `list` for the clip's length and write a WebM (VP9) at a
 * steady frame rate and quality `crf` (lower is sharper and larger).
 */
export function featureWebmArguments(
  list: string,
  clip: FeatureClip,
  crf: number,
  output: string,
): string[] {
  // The concat list is the input, so each frame lasts until the next; then trim, scale and encode.
  return [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-t",
    secondsText(clip.seconds),
    "-an",
    "-vf",
    `${scaleFilter()},fps=${FRAME_RATE}`,
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "0",
    "-crf",
    String(crf),
    "-pix_fmt",
    "yuv420p",
    "-color_range",
    "tv",
    "-row-mt",
    "1",
    output,
  ];
}

/**
 * The arguments that make the MP4 (H.264, yuv420p, faststart, CRF 23) of the clip's WebM.
 */
export function featureMp4Arguments(input: string, output: string): string[] {
  return [
    "-y",
    "-i",
    input,
    "-an",
    "-vf",
    "scale=out_range=tv",
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "23",
    "-pix_fmt",
    "yuv420p",
    "-color_range",
    "tv",
    "-movflags",
    "+faststart",
    output,
  ];
}

/**
 * The arguments that save the first frame of the clip's WebM as its poster.
 */
export function featurePosterArguments(input: string, output: string): string[] {
  return ["-y", "-i", input, "-frames:v", "1", output];
}

/**
 * The qualities to try for a WebM, sharpest first; the first whose file is within the size goal is
 * kept, and the last is kept when none is.
 */
export const WEBM_QUALITIES: readonly number[] = [30, 34, 38, 42];

/**
 * What `features.json` says of one clip.
 */
export interface FeatureEntry {
  readonly name: string;
  readonly webm: string;
  readonly mp4: string;
  readonly poster: string;
  readonly webmBytes: number;
  readonly mp4Bytes: number;
  readonly seconds: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The text of `features.json`: the clips in order, each with its files, sizes, duration and size in
 * pixels, as two-space indented JSON with a closing line break.
 */
export function featuresJson(entries: readonly FeatureEntry[]): string {
  return `${JSON.stringify({ clips: entries }, null, 2)}\n`;
}

/**
 * The size in pixels a clip is delivered at: its crop at `scale`, brought down to `MAX_WIDTH` wide
 * and an even height, as the crop filter does.
 */
export function deliveredSize(
  crop: CropBox,
  scale: number,
): { readonly width: number; readonly height: number } {
  const width = Math.round(crop.width * scale);
  const height = Math.round(crop.height * scale);
  if (width <= MAX_WIDTH) return { width, height: height - (height % 2) };
  const scaled = Math.round((height * MAX_WIDTH) / width);
  return { width: MAX_WIDTH, height: scaled - (scaled % 2) };
}

/**
 * The window of a loop about one small area of the board: 860 by 740, of which the top 40 pixels
 * are the app's title bar, which a clip leaves out. Its box is 860 by 700, nearly square, so the
 * website's square panel shows it at about half size rather than a third.
 */
const SMALL_WINDOW = { width: 860, height: 740 } as const;

/**
 * The ten clips: their lengths and the part of the window each keeps. The crops are tight to the
 * part of the screen the clip is about; a clip about the whole board keeps the window's board.
 */
export const FEATURE_CLIPS: readonly FeatureClip[] = [
  { name: "ask", seconds: 6, crop: { x: 1190, y: 420, width: 410, height: 580 } },
  { name: "review", seconds: 6, crop: { x: 0, y: 40, width: 1600, height: 960 } },
  { name: "undo", seconds: 6, crop: { x: 0, y: 40, width: 1600, height: 960 } },
  {
    name: "stickies",
    seconds: 7,
    crop: { x: 0, y: 40, width: 860, height: 700 },
    viewport: SMALL_WINDOW,
  },
  { name: "connectors", seconds: 6, crop: { x: 300, y: 220, width: 1100, height: 520 } },
  {
    name: "link-and-image",
    seconds: 7,
    crop: { x: 0, y: 40, width: 860, height: 700 },
    viewport: SMALL_WINDOW,
  },
  {
    name: "zoom",
    seconds: 7,
    crop: { x: 0, y: 40, width: 860, height: 700 },
    viewport: SMALL_WINDOW,
  },
  { name: "model", seconds: 4, crop: { x: 1000, y: 540, width: 600, height: 460 } },
  { name: "export", seconds: 6, crop: { x: 500, y: 60, width: 600, height: 880 } },
  {
    name: "cursors",
    seconds: 8,
    crop: { x: 0, y: 40, width: 590, height: 700 },
    viewport: { width: 1000, height: 740 },
  },
];

/**
 * The frames of a screencast as the moment each arrived, for the concat list.
 */
export interface TimedFrame {
  readonly file: string;
  readonly atMs: number;
}

/**
 * The text of an ffmpeg concat list that plays `frames` from `startMs` for `seconds`: each frame
 * lasts until the next arrives, the frame showing at the start is held from the start, and the
 * last frame is held to the end. Frames after the end are left out. An empty list of frames, or
 * none that begins by the end, gives the empty string.
 */
export function concatList(
  frames: readonly TimedFrame[],
  startMs: number,
  seconds: number,
): string {
  const endMs = startMs + seconds * 1000;
  const used = frames.filter((frame) => frame.atMs < endMs);
  const first = used.findLastIndex((frame) => frame.atMs <= startMs);
  const kept = used.slice(first < 0 ? 0 : first);
  const lines: string[] = [];
  kept.forEach((frame, index) => {
    const from = Math.max(frame.atMs, startMs);
    const until = kept[index + 1]?.atMs ?? endMs;
    const duration = Math.max(0.001, (until - from) / 1000);
    lines.push(`file '${frame.file.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`);
    lines.push(`duration ${duration.toFixed(3)}`);
  });
  // The concat reader ignores the last duration unless its file is named once more.
  const last = lines.at(-2);
  if (last !== undefined) lines.push(last);
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

/**
 * The size of the window the loop `name` is recorded in, or `undefined` for the standard window.
 */
export function viewportOf(name: string): FeatureClip["viewport"] {
  return FEATURE_CLIPS.find((each) => each.name === name)?.viewport;
}

/**
 * The box of the window the loop `name` keeps, in CSS pixels.
 */
export function cropOf(name: string): CropBox {
  const clip = FEATURE_CLIPS.find((each) => each.name === name);
  if (clip === undefined) throw new ArgumentError({ message: `unknown loop ${name}` });
  return clip.crop;
}
