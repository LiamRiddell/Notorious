import { assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import {
  concatList,
  cropOf,
  deliveredSize,
  FEATURE_CLIPS,
  FEATURE_NAMES,
  featureMp4Arguments,
  featurePosterArguments,
  featuresJson,
  featureWebmArguments,
  scaleFilter,
  viewportOf,
  WEBM_QUALITIES,
} from "../featurePlan.ts";

const CLIP = {
  name: "ask",
  seconds: 6,
  crop: { x: 800, y: 200, width: 800, height: 600 },
} as const;

Deno.test("scaleFilter: caps the width, keeps an even height and writes limited range", () => {
  assertEquals(scaleFilter(), "scale='min(1600,iw)':-2:flags=lanczos:out_range=tv");
});

Deno.test("every clip keeps a box inside its own window, and a small window is wholly kept", () => {
  for (const clip of FEATURE_CLIPS) {
    const window = clip.viewport ?? { width: 1600, height: 1000 };
    const { x, y, width, height } = clip.crop;
    assertEquals(x >= 0 && y >= 0 && width > 0 && height > 0, true, clip.name);
    assertEquals(x + width <= window.width && y + height <= window.height, true, clip.name);
  }
  assertEquals(viewportOf("zoom"), { width: 860, height: 740 });
  assertEquals(viewportOf("ask"), undefined);
  assertEquals(viewportOf("nothing"), undefined);
});

Deno.test("clips about small areas keep a box a square panel shows at a readable size", () => {
  // At the website's 480 pixel panel a box wider than 1100 CSS pixels shows app text under 6 pixels.
  for (const clip of FEATURE_CLIPS.filter((each) => each.viewport !== undefined)) {
    assertEquals(clip.crop.width <= 1100, true, clip.name);
  }
  // The ask clip is not a thin sliver: its box is at most twice as tall as it is wide.
  const ask = cropOf("ask");
  assertEquals(ask.height / ask.width <= 1.5, true);
});

Deno.test("cropOf: the box of a loop, and an honest refusal for an unknown one", () => {
  assertEquals(cropOf("ask").width > 0, true);
  assertThrows(() => cropOf("nothing"), ArgumentError);
});

Deno.test("featureWebmArguments, featureMp4Arguments and featurePosterArguments: the commands", () => {
  // The WebM command reads a concat list for the clip's length at the chosen quality.
  const webm = featureWebmArguments("list.txt", CLIP, 34, "out.webm");
  assertEquals(webm.slice(0, 10), [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    "list.txt",
    "-t",
    "6.000",
    "-an",
  ]);
  assertEquals(webm.some((each) => each.endsWith("fps=30")), true);
  assertEquals(webm.at(-1), "out.webm");
  assertEquals(webm.includes("34"), true);
  // Limited (TV) range, the range Chrome decodes in VP9.
  assertEquals(webm[webm.indexOf("-color_range") + 1], "tv");
  assertEquals(webm[webm.indexOf("-vf") + 1]?.includes("out_range=tv"), true);
  const mp4 = featureMp4Arguments("out.webm", "out.mp4");
  assertEquals(mp4[mp4.indexOf("-vf") + 1], "scale=out_range=tv");
  assertEquals(mp4[mp4.indexOf("-color_range") + 1], "tv");
  assertEquals(mp4.slice(mp4.indexOf("-crf"), mp4.indexOf("-crf") + 2), ["-crf", "23"]);
  assertEquals(mp4.includes("+faststart"), true);
  assertEquals(featurePosterArguments("out.webm", "out.png"), [
    "-y",
    "-i",
    "out.webm",
    "-frames:v",
    "1",
    "out.png",
  ]);
});

Deno.test("deliveredSize: native at 1600 wide or less, scaled down above it, always even", () => {
  assertEquals(deliveredSize({ x: 0, y: 0, width: 800, height: 601 }, 2), {
    width: 1600,
    height: 1202,
  });
  assertEquals(deliveredSize({ x: 0, y: 0, width: 1600, height: 1000 }, 2), {
    width: 1600,
    height: 1000,
  });
  assertEquals(deliveredSize({ x: 0, y: 0, width: 400, height: 301 }, 2), {
    width: 800,
    height: 602,
  });
});

Deno.test("featuresJson and the lists: ten names, qualities sharpest first, a closing line break", () => {
  assertEquals(FEATURE_NAMES.length, 10);
  assertEquals(new Set(FEATURE_NAMES).size, 10);
  assertEquals([...WEBM_QUALITIES], [...WEBM_QUALITIES].sort((first, second) => first - second));
  const text = featuresJson([{
    name: "ask",
    webm: "ask.webm",
    mp4: "ask.mp4",
    poster: "ask-poster.png",
    webmBytes: 1,
    mp4Bytes: 2,
    seconds: 6,
    width: 1600,
    height: 1200,
  }]);
  assertEquals(text.endsWith("}\n"), true);
  assertEquals(JSON.parse(text).clips[0].poster, "ask-poster.png");
  assertEquals(JSON.parse(featuresJson([])).clips, []);
});

Deno.test("concatList: each frame lasts until the next, the start frame is held, the end is cut", () => {
  const frames = [
    { file: "a.jpg", atMs: 900 },
    { file: "b.jpg", atMs: 1500 },
    { file: "c.jpg", atMs: 2500 },
    { file: "d.jpg", atMs: 9000 },
  ];
  const lines = concatList(frames, 1000, 2).trim().split("\n");
  assertEquals(lines, [
    "file 'a.jpg'",
    "duration 0.500",
    "file 'b.jpg'",
    "duration 1.000",
    "file 'c.jpg'",
    "duration 0.500",
    "file 'c.jpg'",
  ]);
  assertEquals(concatList([], 0, 5), "");
  assertEquals(concatList(frames, 20_000, 2).startsWith("file 'd.jpg'"), true);
  assertEquals(concatList([{ file: "it's\\x.jpg", atMs: 0 }], 0, 1).includes("'\\''"), true);
});
