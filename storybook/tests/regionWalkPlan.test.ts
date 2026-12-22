import { assertEquals } from "@std/assert";
import {
  bothWalksProblem,
  type WalkExpectation,
  walkProblem,
  type WalkReading,
  type WalkStop,
} from "../scripts/regionWalkPlan.ts";

const EXPECT: WalkExpectation = {
  required: ["title", "tools", "board", "view"],
  keepsTab: ["board"],
};

/**
 * A stop at part `part` of `region`, left by Tab unless told otherwise.
 */
const stop = (part: string, region: string, leftBy: "tab" | "f6" = "tab"): WalkStop => ({
  part,
  region,
  leftBy,
});

/**
 * A walk that passes: the skip links, the title bar, the rail, the board (left with F6), the
 * controls, and then round to the start.
 */
function good(): WalkReading {
  return {
    stops: [
      stop("skip1", ""),
      stop("title1", "title"),
      stop("tool1", "tools"),
      stop("tool2", "tools"),
      stop("board", "board", "f6"),
      stop("view1", "view"),
    ],
    wrapped: true,
  };
}

Deno.test("region walk: Tab from stop to stop, the board left with F6, round to the end, passes", () => {
  assertEquals(walkProblem(good(), EXPECT, "Tab"), null);
});

Deno.test("region walk: no press, or a press that never moves on from nothing, fails", () => {
  assertEquals(walkProblem({ stops: [], wrapped: true }, EXPECT, "Tab"), "Tab was never pressed");
  const nothing = { stops: [stop("", ""), stop("", "")], wrapped: true };
  assertEquals(
    walkProblem(nothing, EXPECT, "Tab"),
    "Tab press 2 left the keyboard on nothing again",
  );
});

Deno.test("region walk: a stop outside the board that only F6 leaves is a keyboard trap", () => {
  const trapped = {
    ...good(),
    stops: [...good().stops.slice(0, 3), stop("tool2", "tools", "f6"), ...good().stops.slice(4)],
  };
  assertEquals(
    walkProblem(trapped, EXPECT, "Tab"),
    "Tab stayed on a stop of the tools region and only F6 left it: a keyboard trap",
  );
});

Deno.test("region walk: coming back to a stop before the page ends, or never ending, fails", () => {
  const back = { ...good(), stops: [...good().stops, stop("tool1", "tools")] };
  assertEquals(
    walkProblem(back, EXPECT, "Tab"),
    "Tab came back to tool1 before the page ended",
  );
  assertEquals(
    walkProblem({ ...good(), wrapped: false }, EXPECT, "Tab"),
    "Tab reached no end of the page in 6 presses",
  );
});

Deno.test("region walk: a required region the walk never meets fails", () => {
  const short = { ...good(), stops: good().stops.filter((each) => each.region !== "view") };
  assertEquals(walkProblem(short, EXPECT, "Shift+Tab"), "Shift+Tab never reached the view region");
});

Deno.test("region walk: Tab and Shift+Tab must meet the same regions", () => {
  const back = { ...good(), stops: good().stops.filter((each) => each.region !== "tools") };
  assertEquals(
    bothWalksProblem(good(), back, { ...EXPECT, required: ["title", "board"] }),
    "Tab reached the tools region and Shift+Tab did not",
  );
  assertEquals(bothWalksProblem(good(), good(), EXPECT), null);
  assertEquals(
    bothWalksProblem({ ...good(), wrapped: false }, good(), EXPECT),
    "Tab reached no end of the page in 6 presses",
  );
  assertEquals(
    bothWalksProblem(good(), { ...good(), wrapped: false }, EXPECT),
    "Shift+Tab reached no end of the page in 6 presses",
  );
});

Deno.test("region walk: hostile region and part names from the page change nothing but what they say", () => {
  for (const hostile of ["__proto__", "constructor", "toString", "<script>"]) {
    const walk = { ...good(), stops: [...good().stops, stop(hostile, hostile)] };
    assertEquals(walkProblem(walk, EXPECT, "Tab"), null, `${hostile} is only a name`);
    const trapped = { ...walk, stops: [...good().stops.slice(0, 1), stop("x", hostile, "f6")] };
    assertEquals(
      walkProblem(trapped, EXPECT, "Tab")?.includes("a keyboard trap"),
      true,
      hostile,
    );
  }
});
