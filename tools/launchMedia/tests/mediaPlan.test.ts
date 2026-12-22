/**
 * @module
 * Tests of the launch media plan: the hold arithmetic, the ffmpeg arguments and the shell quoting.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  cropStillArguments,
  ffmpegCommandLine,
  GIF_LADDER,
  gifArguments,
  gifFilter,
  holdMilliseconds,
  mp4Arguments,
  posterArguments,
  README_GIF,
  secondsText,
  shellQuote,
  STILL_SHOTS,
  trimWebmArguments,
  VIDEO_SHOTS,
} from "../mediaPlan.ts";

Deno.test("holdMilliseconds: the rest of the time to an offset, never negative", () => {
  assertEquals(holdMilliseconds(1_000, 500, 1_200), 300);
  assertEquals(holdMilliseconds(1_000, 500, 1_500), 0);
  // A clock that went back (or an offset long past) waits for nothing, never a negative time.
  assertEquals(holdMilliseconds(1_000, 500, 9_000), 0);
  assertEquals(holdMilliseconds(1_000, 0, 500), 500);
});

Deno.test("secondsText: three decimals, and zero for anything that is not a time", () => {
  assertEquals(secondsText(8), "8.000");
  assertEquals(secondsText(1.23456), "1.235");
  assertEquals(secondsText(-3), "0.000");
  assertEquals(secondsText(Number.NaN), "0.000");
  assertEquals(secondsText(Number.POSITIVE_INFINITY), "0.000");
  assertEquals(secondsText(0), "0.000");
});

Deno.test("trimWebmArguments: seeks the start, keeps the length, drops sound, ends on the output", () => {
  const args = trimWebmArguments("raw.webm", 4.5, 30, "hero.webm");
  assertEquals(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4), [
    "-ss",
    "4.500",
    "-i",
    "raw.webm",
  ]);
  assertEquals(args[args.indexOf("-t") + 1], "30.000");
  assert(args.includes("-an"));
  assertEquals(args.at(-1), "hero.webm");
  // Limited (TV) range, the range Chrome decodes in VP9.
  assertEquals(args[args.indexOf("-vf") + 1], "scale=out_range=tv");
  assertEquals(args[args.indexOf("-color_range") + 1], "tv");
});

Deno.test("trimWebmArguments and mp4Arguments: the quality is the one given, the sharpest by default", () => {
  assertEquals(trimWebmArguments("r.webm", 0, 5, "o.webm", 36).includes("36"), true);
  assertEquals(trimWebmArguments("r.webm", 0, 5, "o.webm").includes("28"), true);
  const mp4 = mp4Arguments("a.webm", "a.mp4", 26);
  assertEquals(mp4[mp4.indexOf("-crf") + 1], "26");
  assertEquals(mp4Arguments("a.webm", "a.mp4")[mp4.indexOf("-crf") + 1], "20");
});

Deno.test("mp4Arguments: H.264 in yuv420p with the index first", () => {
  const args = mp4Arguments("a.webm", "a.mp4");
  assertEquals(args[args.indexOf("-c:v") + 1], "libx264");
  assertEquals(args[args.indexOf("-pix_fmt") + 1], "yuv420p");
  assertEquals(args[args.indexOf("-movflags") + 1], "+faststart");
  assertEquals(args[args.indexOf("-color_range") + 1], "tv");
  assertEquals(args.at(-1), "a.mp4");
});

Deno.test("gifFilter: frame rate, width, palette pass and the colors named", () => {
  const filter = gifFilter(README_GIF);
  assertStringIncludes(filter, "fps=12");
  assertStringIncludes(filter, "scale=960:-1");
  assertStringIncludes(filter, "palettegen=max_colors=128");
  assertStringIncludes(filter, "paletteuse");
  assertEquals(gifArguments("a.webm", "a.gif", README_GIF).at(-1), "a.gif");
});

Deno.test("GIF_LADDER: starts at the README's settings and only gets lighter", () => {
  assertEquals(GIF_LADDER[0], README_GIF);
  for (let index = 1; index < GIF_LADDER.length; index++) {
    const before = GIF_LADDER[index - 1];
    const now = GIF_LADDER[index];
    assert(before !== undefined && now !== undefined);
    assert(now.colors <= before.colors && now.framesPerSecond <= before.framesPerSecond);
    assert(now.width <= before.width);
  }
});

Deno.test("posterArguments and cropStillArguments: one frame, and the top of a picture at a size", () => {
  const poster = posterArguments("v.webm", 14, "p.png");
  assertEquals(poster.slice(0, 4), ["-y", "-ss", "14.000", "-i"]);
  assertEquals(poster[poster.indexOf("-frames:v") + 1], "1");
  const crop = cropStillArguments(
    "s.png",
    { width: 3200, height: 1600, top: 340 },
    { width: 1280, height: 640 },
    "o.png",
  );
  assertStringIncludes(crop[crop.indexOf("-vf") + 1] ?? "", "crop=3200:1600:0:340,scale=1280:640");
});

Deno.test("shellQuote: plain words stay, spaces and quotes are quoted", () => {
  assertEquals(shellQuote("hero.webm"), "hero.webm");
  assertEquals(shellQuote("D:/tmp/out/hero.webm"), "D:/tmp/out/hero.webm");
  assertEquals(shellQuote("my file.webm"), '"my file.webm"');
  assertEquals(shellQuote('a"b'), '"a\\"b"');
  // Characters a shell reads are quoted, hostile ones included.
  assertEquals(shellQuote("a;rm -rf x"), '"a;rm -rf x"');
  assertEquals(shellQuote(""), '""');
  assertEquals(ffmpegCommandLine(["-i", "a b.webm"]), 'ffmpeg -i "a b.webm"');
});

Deno.test("the plan: four videos at the lengths the launch asks for, and three stills of their shapes", () => {
  assertEquals(VIDEO_SHOTS.map((shot) => [shot.name, shot.seconds]), [
    ["hero", 30],
    ["clip1", 8],
    ["clip2", 8],
    ["clip3", 8],
  ]);
  for (const shot of VIDEO_SHOTS) {
    assert(shot.posterAtSecond > 0 && shot.posterAtSecond < shot.seconds);
    // The hero's poster is the finished board, so it is taken from the last two seconds.
    if (shot.name === "hero") assert(shot.posterAtSecond >= shot.seconds - 2);
  }
  const sizes = STILL_SHOTS.map((still) => [still.name, still.output.width, still.output.height]);
  assertEquals(sizes, [["readme-hero", 3200, 2000], ["social-preview", 1280, 640], [
    "og",
    1200,
    630,
  ]]);
  // Each crop keeps the shape of the file it becomes.
  for (const still of STILL_SHOTS) {
    const kept = still.keep.width / still.keep.height;
    const made = still.output.width / still.output.height;
    assert(Math.abs(kept - made) < 0.02, `${still.name} keeps its shape`);
  }
});
