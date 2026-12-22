/**
 * @module
 * What the walk of the whole page by Tab and Shift+Tab is held to (design specification 4.19,
 * #2994), as a pure check so the plan is tested apart from the browser: from page load, Tab goes
 * from stop to stop until it wraps, never staying on a stop (a keyboard trap), reaching every
 * region the window draws; then Shift+Tab walks back the other way the same. The one stop that
 * keeps Tab for itself is the board's, where Tab steps between blocks (ADR-0111): the walk leaves
 * it with F6, which the plan names, and nowhere else.
 */

/**
 * Where the keyboard was after one press of Tab or Shift+Tab: an identity for the focused part (the
 * page's order of it, or an empty text for none), the region it was in (empty for none), and, for a
 * stop that keeps Tab for itself, that the walk left it with F6 and what F6 reached.
 */
export interface WalkStop {
  readonly part: string;
  readonly region: string;
  readonly leftBy: "tab" | "f6";
}

/**
 * What a walk saw in one direction: the stops in order, and whether it came to the end of the page
 * or round to where it began (a wrap), rather than being cut short by the bound.
 */
export interface WalkReading {
  readonly stops: readonly WalkStop[];
  readonly wrapped: boolean;
}

/**
 * What the walk expects: the regions the window must draw, and the regions whose stop keeps Tab
 * (and may be left with F6).
 */
export interface WalkExpectation {
  readonly required: readonly string[];
  readonly keepsTab: readonly string[];
}

/**
 * The most presses a walk makes in one direction before it says the page never ended.
 */
export const MAX_WALK_PRESSES = 80;

/**
 * What is wrong with a walk in one direction, or null. `which` names it in a message.
 */
export function walkProblem(
  reading: WalkReading,
  expect: WalkExpectation,
  which: "Tab" | "Shift+Tab",
): string | null {
  const { stops } = reading;
  // Read in the order a person meets the faults: no press, a press that leaves the keyboard on
  // nothing, a trap, a stop met again, a walk that never ended, then a region never reached.
  if (stops.length === 0) return `${which} was never pressed`;
  const stuck = stops.findIndex((stop, at) =>
    stop.part === "" && at > 0 && stops[at - 1]?.part === ""
  );
  if (stuck >= 0) return `${which} press ${stuck + 1} left the keyboard on nothing again`;
  const trap = stops.findIndex((stop) =>
    stop.leftBy === "f6" && !expect.keepsTab.includes(stop.region)
  );
  if (trap >= 0) {
    const stop = stops[trap];
    return `${which} stayed on a stop of the ${
      stop?.region || "no"
    } region and only F6 left it: a keyboard trap`;
  }
  const repeats = repeated(stops);
  if (repeats !== null) return `${which} came back to ${repeats} before the page ended`;
  if (!reading.wrapped) {
    return `${which} reached no end of the page in ${stops.length} presses`;
  }
  const seen = new Set(stops.map((stop) => stop.region));
  const missing = expect.required.filter((region) => !seen.has(region));
  if (missing.length > 0) return `${which} never reached the ${missing.join(", ")} region`;
  return null;
}

/**
 * The first stop the walk comes back to before it ends, or null. A stop the walk left with F6 is
 * its own place and may be met once more by the F6 that went round.
 */
function repeated(stops: readonly WalkStop[]): string | null {
  const met = new Set<string>();
  for (const stop of stops) {
    if (stop.part === "") continue;
    if (met.has(stop.part)) return stop.part;
    met.add(stop.part);
  }
  return null;
}

/**
 * What is wrong with both walks, or null: forward and back each pass, and they meet the same
 * regions, since a region that Tab reaches and Shift+Tab does not is a trap in the other direction.
 */
export function bothWalksProblem(
  forward: WalkReading,
  backward: WalkReading,
  expect: WalkExpectation,
): string | null {
  const first = walkProblem(forward, expect, "Tab");
  if (first !== null) return first;
  const second = walkProblem(backward, expect, "Shift+Tab");
  if (second !== null) return second;
  const ahead = new Set(forward.stops.map((stop) => stop.region));
  const behind = new Set(backward.stops.map((stop) => stop.region));
  const apart = [...ahead].filter((region) => region !== "" && !behind.has(region));
  if (apart.length > 0) {
    return `Tab reached the ${apart.join(", ")} region and Shift+Tab did not`;
  }
  return null;
}
