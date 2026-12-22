/**
 * @module
 * `deno task launch:media`: records the launch videos and stills of the real app. It needs the
 * development page serving (see docs/architecture/launch-media.md): the app's own page and core, on
 * an address given with `--origin` (default http://127.0.0.1:47600). It starts the scripted model on
 * a free port, makes a fresh demo vault for each shot through the app's own commands, drives the
 * page in a headless browser at 1600 by 1000, and writes the files and the ffmpeg commands that
 * made them to the output folder (`--out`, default `.launch-media-out`, never committed).
 *
 * `--only hero,clip1,clip2,clip3,stills` makes some shots; every shot is made without it.
 *
 * ```mermaid
 * flowchart TD
 *   Page["page:dev serving the real app"] --> Run["launch:media"]
 *   Run --> Model["scripted model on 127.0.0.1"]
 *   Run --> Shots["shots.ts: one fresh demo vault each"]
 *   Shots --> Raw["raw WebM and 2x screenshot"]
 *   Raw --> Files["outputs.ts: ffmpeg"]
 * ```
 */
import { join, resolve } from "@std/path";
import { printLine } from "../printing.ts";
import { ArgumentError } from "@notorious/validation/errors";
import { mediaScript } from "./mediaScript.ts";
import { VIDEO_SHOTS } from "./mediaPlan.ts";
import { makeStillFiles, makeVideoFiles } from "./outputs.ts";
import { type RunSetup, withShotRun } from "./runSetup.ts";
import { recordClip1, recordClip2, recordClip3, recordHero, shootStill } from "./shots.ts";
import type { RecordedShot } from "./shots.ts";
import type { ShotRun } from "./shotKit.ts";

/**
 * The shots a run can make, in the order a full run makes them.
 */
export const SHOT_NAMES = ["hero", "clip1", "clip2", "clip3", "stills"] as const;

/**
 * The options of a run.
 */
export interface MediaOptions {
  readonly origin: string;
  readonly out: string;
  readonly only: readonly string[];
}

/**
 * Reads the command line: `--origin`, `--out` and `--only`. Anything else, or a shot that does not
 * exist, throws an `ArgumentError` naming it.
 */
export function readOptions(args: readonly string[]): MediaOptions {
  let origin = "http://127.0.0.1:47600";
  let out = ".launch-media-out";
  let only: readonly string[] = SHOT_NAMES;
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new ArgumentError({ message: `${flag} needs a value` });
    }
    if (flag === "--origin") origin = value;
    else if (flag === "--out") out = value;
    else if (flag === "--only") only = value.split(",").map((name) => name.trim());
    else throw new ArgumentError({ message: `unknown option ${flag}` });
  }
  const unknown = only.find((name) => !SHOT_NAMES.some((known) => known === name));
  if (unknown !== undefined) throw new ArgumentError({ message: `unknown shot ${unknown}` });
  return { origin, out: resolve(out), only };
}

/**
 * Makes the shots `options.only` names and writes their files.
 */
async function makeShots(options: MediaOptions): Promise<string[]> {
  // The shots share one run setup: the page, the scripted model and the browser, closed at the end.
  const setup: RunSetup = {
    origin: options.origin,
    out: options.out,
    script: (vault) => () => {
      const demo = vault();
      return mediaScript(demo?.heroBoard ?? "", demo?.planBoard ?? "");
    },
  };
  return await withShotRun(setup, async (run) => {
    const commands: string[] = [];
    const videos: Record<string, (run: ShotRun) => Promise<RecordedShot>> = {
      hero: recordHero,
      clip1: recordClip1,
      clip2: recordClip2,
      clip3: recordClip3,
    };
    for (const shot of VIDEO_SHOTS.filter((each) => options.only.includes(each.name))) {
      const recorder = videos[shot.name];
      if (recorder === undefined) continue;
      printLine(`recording ${shot.name}`);
      commands.push(...await makeVideoFiles(shot, await recorder(run), options.out));
    }
    if (options.only.includes("stills")) {
      printLine("shooting the stills");
      const screenshot = join(options.out, "still.2x.png");
      await shootStill(run, screenshot);
      commands.push(...await makeStillFiles(screenshot, options.out));
    }
    return commands;
  });
}

if (import.meta.main) {
  const options = readOptions(Deno.args);
  const commands = await makeShots(options);
  await Deno.writeTextFile(join(options.out, "ffmpeg-commands.txt"), `${commands.join("\n")}\n`);
  printLine(`done: ${options.out}`);
}
