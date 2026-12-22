/**
 * @module
 * Tests for the floating material's blur probe (../scripts/materialProbe.ts, #1694): the screens'
 * names, the arguments it reads, the medians and margins, and the rule that picks the blur.
 */
import { assertEquals, assertThrows } from "@std/assert";
import {
  chosenBlur,
  DEFAULT_SCREENS,
  marginOf,
  type MaterialRun,
  median,
  numbersOf,
  screenName,
} from "../scripts/materialProbe.ts";

/**
 * `count` runs at `blur` on `screen`, each reading `fps` and `p99`.
 */
function runs(
  blur: number,
  screen: string,
  fps: number,
  p99: number,
  count = 5,
): MaterialRun[] {
  return Array.from(
    { length: count },
    () => ({ blur, screen, lowestFps: fps, p99FrameMs: p99 }),
  );
}

Deno.test("material probe: the screens are 1280 x 720 and 1920 x 1080 at 125 percent", () => {
  assertEquals(DEFAULT_SCREENS.map(screenName), [
    "1280x720@100%",
    "1920x1080@125%",
  ]);
});

Deno.test("material probe: reads whole numbers from its arguments and refuses anything else", () => {
  assertEquals(numbersOf([], "blurs", [8, 18, 0], 64), [8, 18, 0]);
  assertEquals(numbersOf(["--blurs=4, 12"], "blurs", [8], 64), [4, 12]);
  for (
    const value of [
      "--blurs=",
      "--blurs=8,x",
      "--blurs=-1",
      "--blurs=1.5",
      "--blurs=65",
      "--blurs=1e3",
    ]
  ) {
    assertThrows(
      () => numbersOf([value], "blurs", [8], 64),
      Error,
      "whole numbers",
      value,
    );
  }
});

Deno.test("material probe: the median of odd and even counts, and NaN for none", () => {
  assertEquals(median([3, 1, 2]), 2);
  assertEquals(median([4, 1, 2, 3]), 2.5);
  assertEquals(median([]), Number.NaN);
});

Deno.test("material probe: a margin is the smaller share inside both budgets", () => {
  assertEquals(marginOf(runs(8, "a", 120, 8.35)), 0.5);
  // 60 fps exactly holds, at no margin; a p99 over 16.7 misses.
  assertEquals(marginOf(runs(8, "a", 60, 10)), 0);
  assertEquals(marginOf(runs(8, "a", 90, 25)) < 0, true);
  assertEquals(marginOf([]), Number.NEGATIVE_INFINITY);
});

Deno.test("material probe: the rule picks the blur with more margin, 8 on a tie, none when both miss", () => {
  const screens = ["1280x720@100%", "1920x1080@125%"];
  const both = (eight: [number, number], eighteen: [number, number]) =>
    screens.flatMap((
      screen,
    ) => [...runs(8, screen, ...eight), ...runs(18, screen, ...eighteen)]);
  assertEquals(chosenBlur(both([120, 8], [120, 8])), 8, "a tie goes to 8");
  assertEquals(
    chosenBlur(both([118, 8], [120, 8])),
    8,
    "inside the tie share, still 8",
  );
  assertEquals(
    chosenBlur(both([70, 15], [120, 8])),
    18,
    "18 with clearly more margin",
  );
  assertEquals(chosenBlur(both([120, 8], [50, 20])), 8, "18 misses");
  assertEquals(chosenBlur(both([50, 20], [55, 30])), null, "neither holds");
  // The smallest margin over the screens counts: one screen that misses rules the blur out.
  const mixed = [
    ...runs(8, screens[0] ?? "", 120, 8),
    ...runs(8, screens[1] ?? "", 50, 20),
    ...runs(18, screens[0] ?? "", 90, 10),
    ...runs(18, screens[1] ?? "", 90, 10),
  ];
  assertEquals(chosenBlur(mixed), 18);
  assertEquals(chosenBlur([]), null);
});

Deno.test("material probe: a miss the board makes with no blur is the board's, not the blur's", () => {
  const screens = DEFAULT_SCREENS.map(screenName);
  const at = (eight: number, eighteen: number, bare: number) =>
    screens.flatMap((screen) => [
      ...runs(8, screen, eight, 16.8),
      ...runs(18, screen, eighteen, 16.8),
      ...runs(0, screen, bare, 16.8),
    ]);
  // Every run held to a 60 Hz display: no blur costs anything over none, and 8 wins the tie.
  assertEquals(chosenBlur(at(59, 59, 59)), 8);
  // A blur that costs frames over the bare board still misses.
  assertEquals(chosenBlur(at(59, 40, 59)), 8, "18 costs 19 frames over none");
  assertEquals(chosenBlur(at(40, 40, 59)), null, "both cost frames over none");
  // Hostile: bare runs that read nothing never excuse a miss.
  const empty = screens.flatMap((screen) => [
    ...runs(8, screen, 50, 20),
    ...runs(18, screen, 50, 20),
    ...runs(0, screen, Number.NaN, Number.NaN),
  ]);
  assertEquals(chosenBlur(empty), null);
});
