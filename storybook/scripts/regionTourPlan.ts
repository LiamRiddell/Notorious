/**
 * @module
 * What the keyboard tour of the window's regions is held to (design specification 4.19, #1731),
 * as a pure check so the plan is tested apart from the browser: from page load, with no mouse, Tab
 * reaches exactly the three skip links and then the title bar, and the title bar's arrival is
 * named; F6 then visits every region the window draws, once each, and comes back to where it
 * began, each arrival named in the live region (the board's stop names itself, so it adds nothing);
 * Shift+F6 walks the same ring the other way, all the way round; and Enter on the first two skip
 * links puts the keyboard on the board.
 */

/**
 * Where the keyboard was after one press: the region it was in (empty for none), the words of the
 * live region after the press settled, and the name of a skip link when it was on one.
 */
export interface TourStop {
  readonly region: string;
  readonly spoken: string;
  readonly skip: string;
}

/**
 * What a tour saw: the stops of each Tab from page load, the region Tab left the keyboard in, the
 * stops of each F6 from there until the ring closed, the stops of as many Shift+F6 from where it
 * closed, the regions the window drew, and whether Enter on each of the first two skip links put
 * the keyboard on the board.
 */
export interface TourReading {
  readonly tabs: readonly TourStop[];
  readonly start: string;
  readonly forward: readonly TourStop[];
  readonly backward: readonly TourStop[];
  readonly drawn: readonly string[];
  readonly enterOnSkips: { readonly board: boolean; readonly firstBlock: boolean };
}

/**
 * What the tour expects of the window, stated apart from the code under test: the skip links by
 * name in their order, the regions the window must draw, and the regions whose first stop names
 * itself, which the live region does not repeat.
 */
export interface TourExpectation {
  readonly skipLinks: readonly string[];
  readonly required: readonly string[];
  readonly selfNamed: readonly string[];
  /**
   * Whether the window is toured from page load, with its skip links and title bar (the default);
   * false for a state drawn later, whose tour starts with the keyboard already in the window.
   */
  readonly entry?: boolean;
  readonly words: (region: string) => string | undefined;
}

/**
 * The most Tab presses a tour makes from page load before it says the keyboard never reached the
 * title bar.
 */
export const MAX_TAB_PRESSES = 8;

/**
 * The most F6 presses a tour makes before it says the ring never closed.
 */
export const MAX_F6_PRESSES = 14;

/**
 * What is wrong with a tour, or null. A tour of a window's entry (`entry` not false) is held to
 * the skip links, the title bar's arrival and Enter on the links; a tour of a state the window
 * draws only later (a selection, a panel, the chat, a toast) is held to the ring alone.
 */
export function tourProblem(reading: TourReading, expect: TourExpectation): string | null {
  const entry = expect.entry === false ? null : entryProblem(reading, expect);
  if (entry !== null) return entry;
  const missing = expect.required.filter((region) => !reading.drawn.includes(region));
  if (missing.length > 0) {
    return `the window does not draw the ${missing.join(", ")} region (it draws ${
      reading.drawn.join(", ") || "none"
    })`;
  }
  if (expect.entry !== false) {
    if (!reading.enterOnSkips.board) return "Enter on Skip to the board left the keyboard off it";
    if (!reading.enterOnSkips.firstBlock) {
      return "Enter on Skip to first block left the keyboard off the board";
    }
  }
  return ringProblem(reading, expect);
}

/**
 * What is wrong with how Tab enters the window from page load, or null: the first stop is a skip
 * link, the links are the three expected in their order, and the title bar's arrival is named.
 */
function entryProblem(reading: TourReading, expect: TourExpectation): string | null {
  // The faults are read in the order a person meets them: the first Tab, the skip links, then the
  // title bar.
  const first = reading.tabs[0];
  if (first === undefined) return "Tab was never pressed from page load";
  if (first.skip === "") {
    return `the first Tab from page load went to ${describe(first)}, not a skip link`;
  }
  const title = reading.tabs.findIndex((stop) => stop.region === "title");
  if (title < 0) return "Tab from page load never reached the title bar";
  const before = reading.tabs.slice(0, title);
  if (before.some((stop) => stop.skip === "")) {
    return "Tab went somewhere other than a skip link before the title bar";
  }
  const skips = before.map((stop) => stop.skip);
  if (skips.join("|") !== expect.skipLinks.join("|")) {
    return `Tab met the skip links "${skips.join(", ")}", not "${expect.skipLinks.join(", ")}"`;
  }
  const arrival = reading.tabs[title];
  if (arrival?.spoken !== expect.words("title")) {
    return `Tab into the title bar said "${arrival?.spoken ?? ""}", not "${
      expect.words("title") ?? ""
    }"`;
  }
  return null;
}

/**
 * What is wrong with F6's ring in a tour, or null: no press stays in a region or leaves them all,
 * the ring comes back to where it began having visited every region the window draws, each arrival
 * is announced by the region's name (or adds nothing for a region that names itself), and
 * Shift+F6 walks the ring back the other way.
 */
function ringProblem(reading: TourReading, expect: TourExpectation): string | null {
  const { forward, drawn, start } = reading;
  // Read in the order a person meets the faults: nothing pressed, a press that stayed or left,
  // a ring that never closed, a region skipped, an arrival not named, then the way back.
  if (forward.length === 0) return "F6 was never pressed";
  const visited = forward.map((stop) => stop.region);
  const stuck = visited.findIndex((region, at) => region === (visited[at - 1] ?? start));
  if (stuck >= 0) {
    return `F6 press ${stuck + 1} stayed in the ${visited[stuck] || "no"} region`;
  }
  if (visited.includes("")) return "F6 took the keyboard out of every region";
  if (visited.at(-1) !== start) {
    return `F6 never came back to the ${start} region: ${visited.join(", ")}`;
  }
  const unvisited = drawn.filter((region) => region !== start && !visited.includes(region));
  if (unvisited.length > 0) {
    return `F6 never reached the ${unvisited.join(", ")} region`;
  }
  const unnamed = namingProblem(reading, expect);
  if (unnamed !== null) return unnamed;
  // From where the ring closed, Shift+F6 retraces it: the regions before, back to the start.
  const expected = [...visited.slice(0, -1)].reverse().concat(start);
  const went = reading.backward.map((stop) => stop.region);
  if (went.join("|") !== expected.join("|")) {
    return `Shift+F6 went ${went.join(", ") || "nowhere"}, not back round the ring: ${
      expected.join(", ")
    }`;
  }
  return null;
}

/**
 * What is wrong with the words said on each F6 arrival, or null: a region says its name; a region
 * that names itself leaves the live region as it was.
 */
function namingProblem(reading: TourReading, expect: TourExpectation): string | null {
  for (const stop of reading.forward) {
    const words = expect.words(stop.region) ?? "";
    if (expect.selfNamed.includes(stop.region)) {
      // A stop that names itself adds nothing: its words are not among those the region says.
      if (says(stop.spoken, words)) {
        return `F6 into the ${stop.region} region said "${stop.spoken}", which its own stop already says`;
      }
    } else if (!says(stop.spoken, words)) {
      return `F6 into the ${stop.region} region said "${stop.spoken}", not "${words}"`;
    }
  }
  return null;
}

/**
 * Whether the live region's text holds `words` as one of the things it says. What is said within
 * the announcer's half second is joined with ". " (`boardAnnouncer.ts`), so a region's name may
 * share the text with another announcement made at the same time, such as the zoom.
 */
export function says(spoken: string, words: string): boolean {
  return words !== "" && spoken.split(". ").includes(words);
}

/**
 * A stop as a few words, for a problem's message.
 */
function describe(stop: TourStop): string {
  return stop.region === "" ? "no region" : `the ${stop.region} region`;
}

/**
 * What is wrong with which regions the tours cover, or null: every region F6 goes round is drawn
 * by some tour, or is excused with a reason (`notDrawn`, region to reason), and an excuse names a
 * real region that no tour draws, with words. A region nobody tours is one nobody proved reachable.
 */
export function coverageProblem(
  order: readonly string[],
  toured: readonly string[],
  notDrawn: Readonly<Record<string, string>>,
): string | null {
  const excused = Object.keys(notDrawn);
  const missing = order.filter((region) => !toured.includes(region) && !excused.includes(region));
  if (missing.length > 0) {
    return `the ${
      missing.join(", ")
    } region is in the F6 ring but no tour draws it and none is excused`;
  }
  for (const region of excused) {
    if (!order.includes(region)) return `the excuse for "${region}" names no region of the ring`;
    if (toured.includes(region)) return `the ${region} region is excused but a tour draws it`;
    if (Reflect.get(notDrawn, region) === "") {
      return `the ${region} region is excused with no reason`;
    }
  }
  return null;
}
