/**
 * @module
 * A screencast at the page's own pixel density. Playwright's video recording and the browser's
 * devtools screencast both draw the page at one pixel to a CSS pixel, however dense the window is,
 * so a recording at twice the density would be a quarter of its canvas. A devtools screenshot is
 * taken at the real size and a headless browser makes about thirty of them a second, so this module
 * takes them one after another, saves each as a JPEG with the moment it was taken, and lets ffmpeg
 * join them at the right pace later.
 *
 * ```mermaid
 * flowchart LR
 *   Loop["loop: Page.captureScreenshot at 2x"] --> File["frame file + the moment"]
 *   File --> Loop
 *   Stop["stop"] --> Loop
 *   File --> List["concat list: each frame lasts until the next"]
 * ```
 */
import { join } from "@std/path";
import { decodeBase64 } from "@std/encoding/base64";
import { fieldsOf, read, text } from "@notorious/validation";
import type { CropBox } from "./featurePlan.ts";
import type { MediaDevtools } from "./playwrightLoader.ts";

/**
 * One saved frame: its file and the moment it was taken, in milliseconds since 1970.
 */
export interface CapturedFrame {
  readonly file: string;
  readonly atMs: number;
}

/**
 * A running screencast.
 */
export interface Screencast {
  /**
   * Stops the cast, waits for every file to be written and answers the frames in order.
   */
  stop(): Promise<CapturedFrame[]>;
}

const SHOT = fieldsOf({ data: text({ max: 40_000_000 }) });

/**
 * Starts a screencast of the page behind `devtools`, saving each frame in `folder` (made if it is
 * missing) as `frame-<number>.jpg`.
 */
export async function startScreencast(
  devtools: MediaDevtools,
  folder: string,
  crop: CropBox,
): Promise<Screencast> {
  await Deno.mkdir(folder, { recursive: true });
  const frames: CapturedFrame[] = [];
  const writes: Promise<void>[] = [];
  let running = true;
  let failure: unknown = null;
  const loop = (async () => {
    while (running) {
      const before = Date.now();
      const answer = read(
        SHOT,
        await devtools.send("Page.captureScreenshot", {
          format: "jpeg",
          quality: 85,
          optimizeForSpeed: true,
          // The box of the window the clip keeps, at scale 2, so a smaller picture is faster to take.
          clip: { ...crop, scale: 2 },
        }),
        "screenshot",
      );
      const file = join(folder, `frame-${String(frames.length).padStart(5, "0")}.jpg`);
      // The picture shows the page about halfway through the call.
      frames.push({ file, atMs: (before + Date.now()) / 2 });
      writes.push(Deno.writeFile(file, decodeBase64(answer.data)));
    }
  })().catch((error: unknown) => {
    // A loop that failed because its page went away is reported when the cast is stopped, so a
    // failure in the clip's own steps is the one the run shows.
    failure = error;
    running = false;
  });
  return {
    async stop(): Promise<CapturedFrame[]> {
      running = false;
      await loop;
      await Promise.all(writes);
      if (failure !== null) throw failure;
      return frames;
    },
  };
}
