/**
 * @module
 * The frame strip of Home to a board (#3313): a landmark that stays put passes, one that moves or
 * resizes after it appeared is a layout change, a landmark that leaves and comes back is a new one,
 * a strip with no frame or no canvas is a problem, hostile numbers do not pass as a match, and the
 * scripts the page runs are valid and carry only the delay the plan names.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  BRIDGE_DELAY_MS,
  colorAlpha,
  colorIsVisible,
  firstSeen,
  firstZoomReading,
  LANDMARKS,
  layoutChanges,
  medianFrameStep,
  numberChanges,
  sameRectangle,
  slowBridgeScript,
  type StripFrame,
  stripProblems,
  stripScript,
  SWAP_DURATION_MS,
  SWAP_RESOLUTION_STEPS,
  swapProblems,
  swapTiming,
  zoomPercent,
  zoomProblems,
} from "../../smoke/stripPlan.ts";

/**
 * A rectangle of the given place and size.
 */
function box(x: number, y: number, width = 100, height = 40) {
  return { x, y, width, height };
}

/**
 * A frame at `at` with the canvas and the given other landmarks.
 */
function frame(at: number, landmarks: StripFrame["landmarks"]): StripFrame {
  return { at, landmarks: { canvas: box(0, 0, 1000, 800), ...landmarks } };
}

Deno.test("strip: a board whose frame never moves has no layout change", () => {
  const frames = [
    frame(0, { rail: box(8, 100) }),
    frame(16, { rail: box(8, 100) }),
    frame(500, { rail: box(8, 100), zoom: box(900, 700) }),
  ];
  assertEquals(layoutChanges(frames), []);
  assertEquals(stripProblems(frames), []);
});

Deno.test("strip: a landmark that moves or resizes after it was seen is a layout change", () => {
  const moved = [frame(0, { rail: box(8, 100) }), frame(320, { rail: box(8, 140) })];
  assertEquals(layoutChanges(moved).map((change) => change.landmark), ["rail"]);
  const resized = [frame(0, { rail: box(8, 100) }), frame(320, { rail: box(8, 100, 100, 80) })];
  assertEquals(layoutChanges(resized).length, 1);
  assertStringIncludes(stripProblems(resized).join(), "layout change: rail at 320 ms");
});

Deno.test("strip: a sub-pixel rounding is not a change and a larger step is", () => {
  assert(sameRectangle(box(8, 100), box(8.4, 100.4)));
  assert(!sameRectangle(box(8, 100), box(8.6, 100)));
  assert(!sameRectangle(box(8, 100), box(8, 100, 100.6, 40)));
});

Deno.test("strip: a landmark that leaves the page and comes back is new, not a move", () => {
  const frames = [
    frame(0, { pending: box(0, 0, 1000, 800) }),
    frame(16, { pending: null }),
    frame(32, { pending: box(10, 10, 500, 300) }),
  ];
  assertEquals(layoutChanges(frames), []);
});

Deno.test("strip: a landmark with no size is absent, never a match for a later one", () => {
  const frames = [
    frame(0, { rail: box(0, 0, 0, 0) }),
    frame(16, { rail: box(8, 100) }),
  ];
  assertEquals(layoutChanges(frames), []);
});

Deno.test("strip: hostile numbers are changes or are ignored, never a pass", () => {
  const frames = [
    frame(0, { rail: box(8, 100) }),
    frame(16, { rail: box(Number.NaN, 100) }),
  ];
  assertEquals(layoutChanges(frames).length, 1);
  assert(!sameRectangle(box(0, 0), box(Number.POSITIVE_INFINITY, 0)));
});

Deno.test("strip: a strip with no frame, or no canvas, is a problem", () => {
  assertEquals(stripProblems([]), ["the strip recorded no frame"]);
  const none = [{ at: 0, landmarks: { canvas: null } }];
  assertEquals(stripProblems(none), ["the board's canvas never appeared in the strip"]);
});

Deno.test("strip: first seen is each landmark's first frame from the first frame", () => {
  const frames = [
    { at: 1_000, landmarks: { canvas: box(0, 0, 10, 10), rail: null } },
    { at: 1_016, landmarks: { canvas: box(0, 0, 10, 10), rail: box(8, 8) } },
    { at: 1_330, landmarks: { canvas: box(0, 0, 10, 10), rail: box(8, 8), zoom: box(1, 1) } },
  ];
  assertEquals(firstSeen(frames), { canvas: 0, rail: 16, zoom: 330 });
  assertEquals(firstSeen([]), {});
});

Deno.test("strip: the delay script holds the delay the plan names and is a valid expression", () => {
  const script = slowBridgeScript(BRIDGE_DELAY_MS);
  assertStringIncludes(script, `${BRIDGE_DELAY_MS}`);
  assertStringIncludes(script, "notoriousRequest");
  assertStringIncludes(script, "notoriousEvents");
  new Function(`return ${script}`);
});

Deno.test("strip: a hostile delay is a number of whole milliseconds, never code", () => {
  const script = slowBridgeScript(Number.NaN);
  assertStringIncludes(script, "setTimeout(() => resolve(answer), 0)");
  assertStringIncludes(slowBridgeScript(-5), "setTimeout(() => resolve(answer), 0)");
  assertStringIncludes(slowBridgeScript(12.9), "setTimeout(() => resolve(answer), 12)");
});

Deno.test("strip: the strip script names every landmark and is a valid expression", () => {
  const script = stripScript(3_000);
  for (const name of Object.keys(LANDMARKS)) assertStringIncludes(script, `"${name}"`);
  assertStringIncludes(script, "pointerup");
  new Function(`return ${script}`);
});

/**
 * A frame at `at` whose zoom card shows `zoomText`.
 */
function zoomFrame(at: number, zoomText: string | null | undefined): StripFrame {
  return { at, landmarks: {}, zoomText };
}

Deno.test("strip: a zoom card that shows a skeleton and then one number has no number change", () => {
  const frames = fadeFrames(8, 300, SWAP_DURATION_MS);
  assertEquals(numberChanges(frames), []);
  assertEquals(firstZoomReading(frames), "skeleton");
  assertEquals(stripProblems(frames), []);
});

Deno.test("strip: a zoom card that reads 100% and then 26% is a number change and a problem", () => {
  const frames = [zoomFrame(0, "100%"), zoomFrame(16, "100%"), zoomFrame(400, "Zoom 26 %")];
  assertEquals(numberChanges(frames), [{ at: 400, from: "100%", to: "26%" }]);
  assertEquals(
    numberChanges(frames.map((one) => ({ ...one, at: one.at + 5000 }))).map((change) => change.at),
    [400],
  );
  assertEquals(firstZoomReading(frames), "100%");
  const problems = stripProblems(
    frames.map((one) => ({ ...one, zoomAlpha: 1, landmarks: { canvas: box(0, 0, 9, 9) } })),
  );
  assertEquals(problems, ["the zoom card read 100% then 26% at 400 ms"]);
});

Deno.test("strip: the zoom card's words are read safely when absent, hostile or numberless", () => {
  assertEquals(zoomPercent(zoomFrame(0, undefined)), null);
  assertEquals(zoomPercent(zoomFrame(0, null)), null);
  assertEquals(zoomPercent(zoomFrame(0, "<b>99999999%</b>")), null);
  assertEquals(zoomPercent(zoomFrame(0, "Zoom to fit 125%")), "125%");
  assertEquals(firstZoomReading([zoomFrame(0, undefined)]), null);
  assertEquals(firstZoomReading([]), null);
  assertEquals(numberChanges([]), []);
});

Deno.test("strip: the script reads the zoom card's words in every frame", () => {
  assertStringIncludes(stripScript(1000), "zoomText");
});

Deno.test("strip: a number that never shows, or goes back to a skeleton, is a problem", () => {
  const never = [zoomFrame(0, ""), zoomFrame(400, ""), zoomFrame(800, "")];
  assertEquals(zoomProblems(never), ["the zoom card never showed a number"]);
  const back = [
    zoomFrame(0, ""),
    zoomFrame(400, "26%"),
    zoomFrame(416, ""),
    zoomFrame(432, "26%"),
    zoomFrame(448, ""),
  ];
  assertEquals(zoomProblems(back), ["the zoom card went back to a skeleton at 416 ms"]);
  const held = [zoomFrame(0, ""), zoomFrame(400, "26%"), zoomFrame(416, "26%")];
  assertEquals(zoomProblems(held), []);
  // A card that left the page is not a skeleton, and a strip without the words is not judged.
  assertEquals(zoomProblems([zoomFrame(0, "26%"), zoomFrame(16, null)]), []);
  assertEquals(zoomProblems([zoomFrame(0, undefined), zoomFrame(16, undefined)]), []);
  assertEquals(zoomProblems([]), []);
  const withCanvas = (frames: StripFrame[]) =>
    frames.map((one) => ({ ...one, landmarks: { canvas: box(0, 0, 9, 9) } }));
  assertEquals(stripProblems(withCanvas(never)), ["the zoom card never showed a number"]);
});

Deno.test("strip: a color is visible at any alpha above zero, so a mid-fade number counts as shown", () => {
  // Every spelling of a color with some alpha is visible, from fully opaque down to a hair.
  for (
    const visible of [
      "rgb(0, 0, 0)",
      "rgba(10, 10, 10, 1)",
      "rgba(10, 10, 10, 0.4)",
      "rgba(10, 10, 10, 0.01)",
      "rgb(10 10 10 / 40%)",
      "rgba(10, 10, 10, .5)",
      "color(srgb 0 0 0)",
    ]
  ) {
    assert(colorIsVisible(visible), visible);
  }
  // Zero alpha in any spelling, an empty string and a word that is no color are not visible.
  for (
    const hidden of [
      "rgba(0, 0, 0, 0)",
      "transparent",
      "rgb(0 0 0 / 0)",
      "rgb(0 0 0 / 0%)",
      "",
      "banana",
      "rgba(0, 0, 0, 0.0)",
    ]
  ) {
    assert(!colorIsVisible(hidden), hidden);
  }
  // An empty number early on is no problem once a later frame shows one.
  assertEquals(zoomProblems([zoomFrame(0, ""), zoomFrame(16, "26%")]), []);
});

Deno.test("strip: the script carries the visibility check the tests hold", () => {
  assertStringIncludes(stripScript(1000), "colorIsVisible");
  new Function(`return ${stripScript(1000)}`);
});

/**
 * A frame at `at` whose zoom card level has the given alpha and, while it fades, a color transition
 * of `swapMs` (null for none).
 */
function alphaFrame(
  at: number,
  zoomAlpha: number | null,
  swapMs: number | null = null,
): StripFrame {
  return {
    at,
    landmarks: { canvas: box(0, 0, 1000, 800) },
    zoomText: zoomAlpha !== null && zoomAlpha >= 1 ? "26%" : "",
    zoomAlpha,
    zoomSwapMs: swapMs,
  };
}

/**
 * Frames every `step` ms: a skeleton until `begin`, then a fade over `length` through `curve`, then
 * settled until `total`. The transition is reported as `swapMs` while it runs.
 */
function fadeFrames(
  step: number,
  begin: number,
  length: number,
  swapMs: number | null = SWAP_DURATION_MS,
  total = 800,
  curve: (time: number) => number = (time) => time,
): StripFrame[] {
  const frames: StripFrame[] = [];
  for (let at = 0; at <= total; at += step) {
    const time = Math.min(1, Math.max(0, (at - begin) / length));
    const running = at > begin && at < begin + length;
    // The page reads alpha in 8 bit steps, so it is rounded the way a color is.
    const alpha = Math.round(curve(time) * 255) / 255;
    frames.push(alphaFrame(at, Math.round(alpha * 1000) / 1000, running ? swapMs : null));
  }
  return frames;
}

Deno.test("swap: a fade over duration-swap with its transition passes", () => {
  const frames = fadeFrames(8, 300, SWAP_DURATION_MS);
  assertEquals(swapProblems(frames), []);
  const timing = swapTiming(frames);
  assert(timing !== null && timing.leastMs <= 160 && timing.mostMs >= 160);
});

Deno.test("swap: an ease-out fade seen settling early still passes on its transition's duration", () => {
  const easeOut = (time: number) => 1 - Math.pow(1 - time, 5);
  const frames = fadeFrames(8, 300, SWAP_DURATION_MS, SWAP_DURATION_MS, 800, easeOut);
  const timing = swapTiming(frames);
  assert(timing !== null && timing.mostMs < SWAP_DURATION_MS);
  assertEquals(swapProblems(frames), []);
});

Deno.test("swap: an instant change, one with no transition and a wrong duration are problems", () => {
  assertEquals(swapProblems(fadeFrames(8, 300, 1, null)).length, 1);
  assertEquals(swapProblems(fadeFrames(8, 300, SWAP_DURATION_MS, null)).length, 1);
  assertEquals(swapProblems(fadeFrames(8, 300, 400, 400)).length, 1);
  assertStringIncludes(swapProblems(fadeFrames(8, 300, 160, 400))[0] ?? "", "400 ms");
});

Deno.test("swap: a slow fade cut off by the end of the strip never settled, with its own words", () => {
  const cut = fadeFrames(8, 300, 400, 400, 465);
  assertEquals(swapTiming(cut), null);
  assertEquals(swapProblems(cut), [
    "the zoom card's number was still changing when the strip ended, so it never settled",
  ]);
});

Deno.test("swap: a card that never left its skeleton is told so", () => {
  const stuck = [alphaFrame(0, 0), alphaFrame(8, 0), alphaFrame(16, 0)];
  assertEquals(swapTiming(stuck), null);
  assertEquals(swapProblems(stuck), ["the zoom card's number never left its skeleton"]);
});

Deno.test("swap: a number shown with no alpha sampled is a problem, never a silent pass", () => {
  const lost: StripFrame[] = [
    { ...frame(0, {}), zoomText: "" },
    { ...frame(8, {}), zoomText: "26%" },
  ];
  assertEquals(swapProblems(lost), [
    "the zoom card showed a number but no alpha was sampled, so its swap could not be timed",
  ]);
  assertEquals(swapProblems([frame(0, {})]), []);
  assertEquals(swapProblems([]), []);
});

Deno.test("swap: a dropped frame that hides an instant swap is a problem", () => {
  const coarse = [
    alphaFrame(0, 0),
    alphaFrame(200, 1, null),
    alphaFrame(208, 1),
    alphaFrame(216, 1),
  ];
  const timing = swapTiming(coarse);
  assert(
    timing !== null &&
      timing.mostMs - timing.leastMs > SWAP_RESOLUTION_STEPS * medianFrameStep(coarse),
  );
  assertEquals(swapProblems(coarse).length, 1);
  assertStringIncludes(swapProblems(coarse)[0] ?? "", "too far apart");
  assertEquals(swapProblems(fadeFrames(200, 300, 160)).length, 1);
});

Deno.test("swap: a number shown from the first frame has no swap and no problem", () => {
  const shown = [alphaFrame(0, 1), alphaFrame(8, 1), alphaFrame(16, 1)];
  assertEquals(swapTiming(shown), null);
  assertEquals(swapProblems(shown), []);
});

Deno.test("swap: hostile frames give null or a problem, never a crash or a pass", () => {
  assertEquals(swapTiming([]), null);
  assertEquals(swapTiming([alphaFrame(0, 0.5)]), null);
  assertEquals(swapTiming([alphaFrame(0, Number.NaN), alphaFrame(8, Number.NaN)]), null);
  assertEquals(swapTiming([alphaFrame(Number.NaN, 0), alphaFrame(8, 1)]), null);
  const unsorted = fadeFrames(8, 300, SWAP_DURATION_MS).reverse();
  assertEquals(swapProblems(unsorted), []);
  assertEquals(swapTiming(unsorted), swapTiming(fadeFrames(8, 300, SWAP_DURATION_MS)));
});

Deno.test("colorAlpha, run as the page runs it, reads alpha forms and refuses hostile text", () => {
  const made: unknown = new Function(`return (${colorAlpha.toString()})`)();
  assert(typeof made === "function", "the reader is a function");
  const reader = (color: string): number | null => {
    const answer: unknown = Reflect.apply(made, undefined, [color]);
    return typeof answer === "number" ? answer : null;
  };
  assertEquals(reader("transparent"), 0);
  assertEquals(reader("rgb(1, 2, 3)"), 1);
  assertEquals(reader("rgba(1, 2, 3, 0.25)"), 0.25);
  assertEquals(reader("rgb(0 0 0 / 40%)"), 0.4);
  assertEquals(reader("rgba(0,0,0,0)"), 0);
  assertEquals(reader("rgba(0,0,0,5e-1)"), 0.5);
  assertEquals(reader("rgb(0 0 0 / 5e-1)"), 0.5);
  assertEquals(reader("<script>"), null);
  assertEquals(reader(""), null);
  assertEquals(reader("rgb(0 0 0 / 900%)"), 1);
  assertEquals(reader("rgb(0 0 0 / -3)"), 0);
});

Deno.test("swap: a loaded machine's wide steps widen the limit and still pass", () => {
  // Frames every 40 ms, with the swap's transition read at its true 160 ms.
  const loaded = fadeFrames(40, 300, SWAP_DURATION_MS);
  assertEquals(medianFrameStep(loaded), 40);
  assertEquals(swapProblems(loaded), []);
});

Deno.test("swap: an instant swap across one wide gap in an otherwise steady run fails", () => {
  const steady = fadeFrames(8, 300, SWAP_DURATION_MS).filter((one) => one.at < 300 || one.at > 500);
  assertEquals(medianFrameStep(steady), 8);
  const problems = swapProblems(steady);
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", "too far apart");
});

Deno.test("medianFrameStep reads a step from frames and is zero without two", () => {
  assertEquals(medianFrameStep([]), 0);
  assertEquals(medianFrameStep([alphaFrame(5, 1)]), 0);
  assertEquals(
    medianFrameStep([alphaFrame(0, 1), alphaFrame(16, 1), alphaFrame(Number.NaN, 1)]),
    16,
  );
});
