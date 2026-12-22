/**
 * @module
 * The plan of the launch media as data and small pure functions: which videos and stills are made,
 * how long each video runs, which frame is its poster, and the ffmpeg arguments that turn the raw
 * recording into the files that ship (a trimmed WebM, an MP4, a GIF, a poster and the cropped
 * stills). Nothing here touches a browser, a file or a process, so each function is tested alone.
 *
 * ```mermaid
 * flowchart LR
 *   Raw["raw recording from Playwright (WebM)"] --> Trim["trimWebm: the shot's seconds"]
 *   Trim --> Mp4["mp4: H.264, yuv420p, faststart"]
 *   Trim --> Gif["gif: palette pass, 12 fps, 960 wide"]
 *   Trim --> Poster["poster: one PNG frame"]
 *   Shot["screenshot at 2x"] --> Crop["scaleStill: 1280x640, 1200x630"]
 * ```
 */

/**
 * The window every shot is recorded in, in CSS pixels.
 */
export const WINDOW = { width: 1600, height: 1000 } as const;

/**
 * One video: its name (the file is `<name>.webm`), how many seconds it runs, and the second of the
 * trimmed video whose frame is its poster.
 */
export interface VideoShot {
  readonly name: "hero" | "clip1" | "clip2" | "clip3";
  readonly seconds: number;
  readonly posterAtSecond: number;
}

/**
 * The four videos.
 */
export const VIDEO_SHOTS: readonly VideoShot[] = [
  { name: "hero", seconds: 30, posterAtSecond: 29 },
  { name: "clip1", seconds: 8, posterAtSecond: 2 },
  { name: "clip2", seconds: 8, posterAtSecond: 4 },
  { name: "clip3", seconds: 8, posterAtSecond: 5 },
];

/**
 * One still cut from a screenshot taken at twice the window's pixel density: the part of the window
 * it keeps (in CSS pixels, from the top left) and the size of the file in pixels.
 */
export interface StillShot {
  readonly name: "readme-hero" | "social-preview" | "og";
  readonly keep: { readonly width: number; readonly height: number; readonly top: number };
  readonly output: { readonly width: number; readonly height: number };
}

/**
 * The three stills. The README hero keeps the whole window at 3200 by 2000 pixels; the social
 * preview (GitHub's 1280 by 640) and the Open Graph picture (1200 by 630) keep a band of the
 * window, `top` pixels down, at their own shapes.
 */
export const STILL_SHOTS: readonly StillShot[] = [
  {
    name: "readme-hero",
    keep: { width: 1600, height: 1000, top: 0 },
    output: { width: 3200, height: 2000 },
  },
  {
    name: "social-preview",
    keep: { width: 1600, height: 800, top: 105 },
    output: { width: 1280, height: 640 },
  },
  {
    name: "og",
    keep: { width: 1600, height: 840, top: 105 },
    output: { width: 1200, height: 630 },
  },
];

/**
 * How long to wait so that the moment `offsetMs` after `startedAt` is reached: the rest of the time
 * from `now`, never negative. A shot holds by offsets from its start, so a slow step shortens the
 * next hold instead of stretching the whole video.
 */
export function holdMilliseconds(startedAt: number, offsetMs: number, now: number): number {
  return Math.max(0, startedAt + offsetMs - now);
}

/**
 * Seconds as ffmpeg reads them, with three decimals and no exponent; a negative or non-finite
 * number is read as zero.
 */
export function secondsText(seconds: number): string {
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 0).toFixed(3);
}

/**
 * The qualities tried, sharpest first, for a video's WebM (CRF) and for its MP4: the first whose file
 * is within the size goal is kept, and the last is kept when none is.
 */
export const VIDEO_WEBM_QUALITIES: readonly number[] = [28, 32, 36, 40];

/**
 * The MP4 qualities, sharpest first, as `VIDEO_WEBM_QUALITIES` says.
 */
export const VIDEO_MP4_QUALITIES: readonly number[] = [20, 24, 28, 32];

/**
 * The arguments that cut `seconds` seconds from `start` seconds into the raw recording `input` and
 * write them as a VP9 WebM without sound.
 */
export function trimWebmArguments(
  input: string,
  start: number,
  seconds: number,
  output: string,
  crf = 28,
): string[] {
  // Seek and trim the input, drop sound, scale into limited range and encode VP9 at quality `crf`.
  return [
    "-y",
    "-ss",
    secondsText(start),
    "-i",
    input,
    "-t",
    secondsText(seconds),
    "-an",
    "-vf",
    "scale=out_range=tv",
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
 * The arguments that turn `input` into an H.264 MP4 in yuv420p with the index at the front, so it
 * plays before it has all arrived.
 */
export function mp4Arguments(input: string, output: string, crf = 20): string[] {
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
    String(crf),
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
 * How a GIF is made: its frame rate, its width in pixels and the most colors in its palette.
 */
export interface GifOptions {
  readonly framesPerSecond: number;
  readonly width: number;
  readonly colors: number;
}

/**
 * The GIF the README uses: about 12 frames a second, 960 pixels wide.
 */
export const README_GIF: GifOptions = { framesPerSecond: 12, width: 960, colors: 128 };

/**
 * The GIF settings tried in order until one is small enough: the README's own first, then fewer
 * colors, then a lower frame rate.
 */
export const GIF_LADDER: readonly GifOptions[] = [
  README_GIF,
  { framesPerSecond: 12, width: 960, colors: 96 },
  { framesPerSecond: 12, width: 960, colors: 64 },
  { framesPerSecond: 10, width: 960, colors: 64 },
  { framesPerSecond: 10, width: 800, colors: 48 },
];

/**
 * The ffmpeg filter graph of a GIF made with a palette pass: the frames are scaled, a palette is
 * made from all of them (`stats_mode=diff` keeps the colors of what moves), and each frame is drawn
 * with it.
 */
export function gifFilter(options: GifOptions): string {
  const scale = `fps=${options.framesPerSecond},scale=${options.width}:-1:flags=lanczos`;
  const palette = `palettegen=max_colors=${options.colors}:stats_mode=diff`;
  const use = "paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle";
  return `${scale},split[first][second];[first]${palette}[palette];[second][palette]${use}`;
}

/**
 * The arguments that make the GIF of `input`.
 */
export function gifArguments(input: string, output: string, options: GifOptions): string[] {
  return ["-y", "-i", input, "-an", "-filter_complex", gifFilter(options), "-loop", "0", output];
}

/**
 * The arguments that write the frame `second` seconds into `input` as a PNG.
 */
export function posterArguments(input: string, second: number, output: string): string[] {
  return ["-y", "-ss", secondsText(second), "-i", input, "-frames:v", "1", output];
}

/**
 * The arguments that keep the `keep.width` by `keep.height` pixels of the picture `input` that start
 * `keep.top` pixels down, and scale them to `size`.
 */
export function cropStillArguments(
  input: string,
  keep: { readonly width: number; readonly height: number; readonly top: number },
  size: { readonly width: number; readonly height: number },
  output: string,
): string[] {
  const filter =
    `crop=${keep.width}:${keep.height}:0:${keep.top},scale=${size.width}:${size.height}:flags=lanczos`;
  return ["-y", "-i", input, "-vf", filter, output];
}

/**
 * One argument as a shell shows it: quoted when it holds a space or a character a shell reads.
 */
export function shellQuote(argument: string): string {
  return /^[A-Za-z0-9_\-+=.,:/\\%@]+$/.test(argument)
    ? argument
    : `"${argument.replaceAll('"', '\\"')}"`;
}

/**
 * The command line that runs ffmpeg with `args`, for the documentation of each output.
 */
export function ffmpegCommandLine(args: readonly string[]): string {
  return ["ffmpeg", ...args.map(shellQuote)].join(" ");
}
