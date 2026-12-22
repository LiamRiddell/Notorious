/**
 * @module
 * What drew a probe run and what paced it, said in the first line of every run (ADR-0336): the
 * graphics card the page was drawn by (the real card through Direct3D 11, or a software renderer
 * whose readings do not count), the refresh rate the frames come at, and the browser switches that
 * ask for the real card. A reading says what produced it, so a miss on a display paced at 60 Hz is
 * told from a miss of the page.
 */
import type { StageRun } from "./probeStages.ts";

/**
 * How fast the page's frames come when nothing draws: one second of animation frames, answered as
 * the display's refresh rate in hertz, from the median gap between frames. A page paced at 60 Hz
 * cannot show a lowest second above 60, so a reading says what paced it.
 */
export const DISPLAY_HZ = `new Promise((resolve) => {
  const gaps = [];
  const started = performance.now();
  let last = started;
  const step = (now) => {
    gaps.push(now - last);
    last = now;
    if (now - started < 1000) {
      requestAnimationFrame(step);
      return;
    }
    gaps.sort((first, second) => first - second);
    resolve(Math.round(1000 / gaps[Math.floor(gaps.length / 2)]));
  };
  requestAnimationFrame(step);
})`;

/**
 * The GPU the page draws with, as WebGL reports it, so a reading is never compared across
 * machines without knowing.
 */
export const RENDERER = `(() => {
  const gl = document.createElement("canvas").getContext("webgl2") ??
    document.createElement("canvas").getContext("webgl");
  const extension = gl?.getExtension("WEBGL_debug_renderer_info");
  return extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : "unknown";
})()`;

/**
 * The switches that put the page on the real graphics card: Direct3D 11 through ANGLE, drawing
 * on the card and not past its blocklist. Windows only, since another system names its own
 * (ADR-0336, what a valid local reading needs).
 */
export const GPU_SWITCHES: readonly string[] = Deno.build.os === "windows"
  ? Object.freeze(["--use-angle=d3d11", "--enable-gpu-rasterization", "--ignore-gpu-blocklist"])
  : Object.freeze([]);

/**
 * The switches of `--unthrottled`: frames are not paced by the display, so the reading is what
 * the page and the card can do, not what the display shows. Reported as such, never as the budget's
 * reading.
 */
export const UNTHROTTLED_SWITCHES: readonly string[] = Object.freeze([
  "--disable-gpu-vsync",
  "--disable-frame-rate-limit",
]);

/**
 * The switches a run launches the browser with: the real graphics card, and no pacing with
 * `--unthrottled`.
 */
export function launchSwitches(args: readonly string[]): readonly string[] {
  return [...GPU_SWITCHES, ...(args.includes("--unthrottled") ? UNTHROTTLED_SWITCHES : [])];
}

/**
 * Says, in one line at the start of a run, what drew it and what paced it.
 */
export function sayFacts(
  stages: StageRun,
  renderer: string,
  displayHz: number,
  unthrottled: boolean,
): void {
  const software = /swiftshader|software|llvmpipe/i.test(renderer);
  stages.say(
    `probe: drawn by ${renderer}${
      software ? " (a SOFTWARE renderer: readings do not count)" : ""
    }; ` +
      `frames paced at about ${displayHz} Hz${unthrottled ? " (unthrottled by request)" : ""}`,
  );
  if (displayHz <= 61 && !unthrottled) {
    stages.say(
      "probe: a display paced at 60 Hz cannot show a lowest second above 60 frames; " +
        "run on a faster refresh rate, or with --unthrottled for the page's own headroom",
    );
  }
}
