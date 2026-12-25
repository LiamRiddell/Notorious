/**
 * @module
 * Tests judging a painted line against a shape's outline (#1825): a line on the outline passes, and
 * one on the box, beside the outline, cut short or drawn twice does not. Pictures that cannot answer
 * are refused rather than passed.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import type { Picture } from "../../../tools/smoke/pictureFile.ts";
import { ScenarioError } from "../../runner/gherkin.ts";
import {
  curveError,
  handlePlaces,
  handlesOnCorners,
  lineCurveError,
  linePixels,
  ovalError,
  readLine,
} from "../lineReading.ts";
import type { Point } from "../lineReading.ts";

const BOX = { x: 100, y: 100, width: 200, height: 200 };

/**
 * The points of an oval `out` pixels outside the one that fills the box, `count` of them.
 */
function oval(out: number, count = 720): Point[] {
  return Array.from({ length: count }, (_, at): Point => {
    const turn = at / count * 2 * Math.PI;
    return [200 + Math.cos(turn) * (100 + out), 200 + Math.sin(turn) * (100 + out)];
  });
}

/**
 * Those points as whole pixels, each once, as a page paints them.
 */
function painted(points: readonly Point[]): Point[] {
  const whole = points.map(([x, y]): Point => [Math.floor(x), Math.floor(y)]);
  return [...new Map(whole.map((point) => [point.join(), point])).values()];
}

/**
 * The pixels of a square of `side`, its top left corner at `x`, `y`.
 */
function square(x: number, y: number, side: number): Point[] {
  return Array.from(
    { length: side * side },
    (_, at): Point => [x + at % side, y + Math.floor(at / side)],
  );
}

/**
 * The pixels of a line around the box, one pixel wide.
 */
function boxLine(): Point[] {
  const sides = Array.from({ length: 200 }, (_, at): Point[] => [
    [100 + at, 100],
    [100 + at, 299],
    [100, 100 + at],
    [299, 100 + at],
  ]);
  return painted(sides.flat());
}

Deno.test("line reading: a line on the outline, or the asked distance out, is followed whole", () => {
  assertEquals(readLine(painted(oval(0)), oval(0), 0), { followed: 1, astray: 0 });
  assertEquals(readLine(painted(oval(16)), oval(0), 16), { followed: 1, astray: 0 });
});

Deno.test("line reading: a line on the box, or drawn as well as the outline's, is astray", () => {
  const box = readLine(boxLine(), oval(0), 0);
  assert(box.followed < 0.5, `${box.followed}`);
  assert(box.astray > 0);
  const both = readLine([...painted(oval(0)), ...boxLine()], oval(0), 0);
  assertEquals(both.followed, 1);
  assert(both.astray > 0);
});

Deno.test("line reading: no line, half a line and a line at another distance do not follow", () => {
  assertEquals(readLine([], oval(0), 0), { followed: 0, astray: 0 });
  const half = readLine(painted(oval(0).slice(0, 360)), oval(0), 0);
  assert(half.followed > 0.4 && half.followed < 0.6, `${half.followed}`);
  assertEquals(readLine(painted(oval(16)), oval(0), 0).followed, 0);
});

Deno.test("line reading: dots, handles and name tags are not lines, and a thin line is", () => {
  assertEquals(linePixels([...square(0, 0, 9), ...square(50, 50, 11)]), []);
  assertEquals(linePixels(boxLine()).length, boxLine().length);
  assertEquals(readLine([...painted(oval(0)), ...square(0, 0, 9)], oval(0), 0).astray, 0);
});

Deno.test("line reading: an outline that is missing or all covered is refused, not passed", () => {
  assertThrows(() => readLine(painted(oval(0)), [], 0), ScenarioError, "no shape");
  assertThrows(() => readLine(painted(oval(0)), oval(0), 0, oval(0)), ScenarioError, "cover");
});

Deno.test("line reading: handles are found on the box's corners and nowhere else", () => {
  const places = handlePlaces(BOX, 16);
  assertEquals(places.length, 8);
  assertEquals(places[0], [84, 84]);
  const handles = (aside: number) =>
    places.flatMap(([x, y]) => square(Math.floor(x) - 5 + aside, Math.floor(y) - 5, 11));
  assertEquals(handlesOnCorners(handles(0), BOX, 16), 4);
  assertEquals(handlesOnCorners(handles(20), BOX, 16), 0);
  assertEquals(handlesOnCorners([], BOX, 16), 0);
});

/**
 * A picture of the right side of an oval of 400 by 400 cut into `sides` straight sides, dark on
 * light, with the pixels the edge crosses shaded by how much of them it covers.
 */
function ovalPicture(sides: number): Picture {
  const [width, height] = [460, 400];
  const pixels = new Uint8Array(width * height * 4).fill(250);
  const step = 2 * Math.PI / sides;
  for (let y = 0; y < height; y++) {
    const up = (y + 0.5 - 200) / 200;
    const from = Math.floor(Math.asin(up) / step) * step;
    const [low, high] = [Math.sin(from), Math.sin(from + step)];
    const share = (up - low) / (high - low);
    const edge = 200 + 200 * (Math.cos(from) * (1 - share) + Math.cos(from + step) * share);
    for (let x = 0; x < width; x++) {
      const covered = Math.min(1, Math.max(0, edge - x));
      pixels.fill(Math.round(250 - 230 * covered), (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  }
  return { width, height, step: 1, keptWidth: width, keptHeight: height, pixels };
}

const OVAL_BOX = { x: 0, y: 0, width: 400, height: 400 };

Deno.test("line reading: a smooth curve is within half a pixel, and one cut into sides is not", () => {
  assert(curveError(ovalPicture(720), OVAL_BOX, 100, 300) < 0.25);
  assert(curveError(ovalPicture(24), OVAL_BOX, 100, 300) > 0.5);
});

Deno.test("line reading: a picture with no edge, or no rows, is refused", () => {
  const blank = { ...ovalPicture(720), pixels: new Uint8Array(460 * 400 * 4).fill(250) };
  assertThrows(() => curveError(blank, OVAL_BOX, 100, 300), ScenarioError, "no edge");
  assertThrows(() => curveError(blank, OVAL_BOX, 300, 100), ScenarioError, "No row");
});

Deno.test("line reading: one straight side anywhere in an oval is found, and a true oval is not", () => {
  const box = { x: 100, y: 100, width: 200, height: 200 };
  const whole = oval(0);
  assert(ovalError(whole, box) < 0.01);
  const [from = [0, 0], to = [0, 0]] = [whole[80], whole[100]];
  const cut = whole.map((point, at): Point => {
    if (at <= 80 || at >= 100) return point;
    const share = (at - 80) / 20;
    return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
  });
  assert(ovalError(cut, box) > 0.3);
  assert(ovalError(oval(2), box) > 1.9);
  assertThrows(() => ovalError([], box), ScenarioError, "No outline");
});

Deno.test("line reading: a line over an oval's edge is smooth, straight in places, or missing", () => {
  const box = { x: -1700, y: -1500, width: 4000, height: 4000 };
  const line = (sides: number, skip = -1) => {
    const painted: Point[] = [];
    for (let y = 170; y < 820; y++) {
      if (y === skip) continue;
      const angle = Math.asin((y + 0.5 - 500) / 2000);
      const half = Math.PI / sides;
      const side = Math.floor(angle / (2 * half)) * 2 * half + half;
      const x = 300 + 2000 * Math.cos(half) / Math.cos(angle - side) * Math.cos(angle);
      painted.push([Math.round(x) - 1, y], [Math.round(x), y]);
    }
    return painted;
  };
  assert(lineCurveError(line(100_000), box, 170, 820) <= 0.5);
  const dot: Point[] = Array.from({ length: 9 }, (_, at) => [2330 + at, 500]);
  assert(lineCurveError([...line(100_000), ...dot], box, 170, 820) <= 0.5);
  assert(lineCurveError(line(64), box, 170, 820) > 0.75);
  assertEquals(lineCurveError(line(100_000, 400), box, 170, 820), Infinity);
  assertEquals(lineCurveError([], box, 170, 820), Infinity);
  assertEquals(lineCurveError([[Number.NaN, 400]], box, 170, 820), Infinity);
});
