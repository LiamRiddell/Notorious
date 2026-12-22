/// <reference lib="dom" />
/**
 * @module
 * The layout shift check (#3144, pitfall P27): content that arrives in place moves nothing after
 * the story's first settled frame (#2963: an Export dialog's rows and progress block moved the
 * buttons under the pointer; #3061: the palette card's height with a detail line). A
 * PerformanceObserver for `layout-shift` entries starts before the story draws, ignores what
 * happens before the first settled frame, and at the end of the play the summed score of the
 * shifts after it must not pass the story's budget: 0 unless the story's parameters name a number
 * with the reason (`layoutShift: { budget: 0.02, why: "the list grows while it loads" }`). A play
 * opts a named region out by marking it `data-layout-shift-ok` with the reason as its value; a
 * shift whose every moved node sits inside one is not counted. The rule reads recorded shifts, so
 * it is tested on data.
 */

/**
 * One recorded layout shift.
 */
export interface RecordedShift {
  /**
   * When it happened, in milliseconds since the page began.
   */
  readonly startTime: number;
  readonly value: number;
  /**
   * Whether a press or a key within half a second of it caused it: such a shift is the person's.
   */
  readonly afterInput: boolean;
  /**
   * Whether every node that moved sits in a region a play opted out.
   */
  readonly optedOut: boolean;
  /**
   * The first moved node, as short text.
   */
  readonly first: string;
}

/**
 * The score under which a shift counts as none, so a sum of rounding stays at zero.
 */
export const SHIFT_EPSILON = 1e-6;

/**
 * The budget a story is held to: a number from `parameters.layoutShift.budget` when the story also
 * says why in a non-empty `why`, else 0. A negative or non-numeric budget is 0.
 */
export function budgetFor(parameters: unknown): number {
  if (typeof parameters !== "object" || parameters === null) return 0;
  const named = Object.hasOwn(parameters, "layoutShift")
    ? Object.getOwnPropertyDescriptor(parameters, "layoutShift")?.value
    : undefined;
  if (typeof named !== "object" || named === null) return 0;
  const budget = Object.getOwnPropertyDescriptor(named, "budget")?.value;
  const why = Object.getOwnPropertyDescriptor(named, "why")?.value;
  const stated = typeof why === "string" && why.trim() !== "";
  return stated && typeof budget === "number" && Number.isFinite(budget) && budget > 0 ? budget : 0;
}

/**
 * The sentences that name the shifts after the first settled frame when their sum passes `budget`.
 */
export function layoutShiftProblems(
  shifts: readonly RecordedShift[],
  settledAt: number | null,
  budget = 0,
): string[] {
  if (settledAt === null) return [];
  const counted = shifts.filter((shift) =>
    shift.startTime >= settledAt && !shift.afterInput && !shift.optedOut &&
    Number.isFinite(shift.value)
  );
  const total = counted.reduce((sum, shift) => sum + shift.value, 0);
  if (total <= budget + SHIFT_EPSILON) return [];
  const worst = counted.reduce((most, shift) => shift.value > most.value ? shift : most);
  return [
    `content moved after the first settled frame: ${counted.length} shift(s) scoring ` +
    `${Math.round(total * 10_000) / 10_000} against a budget of ${budget}; the largest moved ` +
    `${worst.first} at ${Math.round(worst.startTime)} ms; reserve the space the content arrives ` +
    "in, or mark a region data-layout-shift-ok with the reason",
  ];
}

/**
 * The parts of a browser's layout shift entry the watch reads.
 */
interface ShiftEntry extends PerformanceEntry {
  readonly value: number;
  readonly hadRecentInput: boolean;
  readonly sources: ReadonlyArray<{ readonly node: Node | null }>;
}

/**
 * Whether an entry is a layout shift.
 */
function isShiftEntry(entry: PerformanceEntry): entry is ShiftEntry {
  return entry.entryType === "layout-shift" && "value" in entry && "sources" in entry;
}

/**
 * The first moved node as short text.
 */
function nameOf(node: Node | null): string {
  if (!(node instanceof Element)) return "a node";
  const id = node.getAttribute("data-slot") ?? node.getAttribute("role") ?? node.id;
  return `<${node.localName}${id === "" || id === null ? "" : ` ${id}`}>`;
}

/**
 * Whether every moved node of an entry sits inside a region a play opted out.
 */
function allOptedOut(entry: ShiftEntry): boolean {
  const moved = entry.sources.map((source) => source.node);
  return moved.length > 0 &&
    // A moved text node answers for the element that holds it.
    moved.every((node) => {
      const holder = node instanceof Element ? node : node?.parentElement ?? null;
      return (holder?.closest("[data-layout-shift-ok]") ?? null) !== null;
    });
}

/**
 * What a started watch gives back.
 */
export interface LayoutShiftWatch {
  /**
   * Says the story has drawn its first settled frame: shifts before now are not counted.
   */
  settle(): void;
  /**
   * The problems found, against the story's budget.
   */
  problems(budget: number): string[];
  stop(): void;
}

/**
 * Starts recording layout shifts. A browser with no layout shift entries records none.
 */
export function startLayoutShiftWatch(): LayoutShiftWatch {
  // Shifts are kept with when they happened; the watch judges them when the play ends.
  const shifts: RecordedShift[] = [];
  let settledAt: number | null = null;
  const take = (entries: PerformanceEntryList) => {
    for (const entry of entries) {
      if (!isShiftEntry(entry)) continue;
      shifts.push({
        startTime: entry.startTime,
        value: entry.value,
        afterInput: entry.hadRecentInput,
        optedOut: allOptedOut(entry),
        first: nameOf(entry.sources[0]?.node ?? null),
      });
    }
  };
  let observer: PerformanceObserver | null = null;
  if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
    observer = new PerformanceObserver((list) => take(list.getEntries()));
    observer.observe({ type: "layout-shift", buffered: false });
  }
  return {
    settle: () => {
      settledAt = performance.now();
    },
    problems: (budget) => {
      if (observer !== null) take(observer.takeRecords());
      return layoutShiftProblems(shifts, settledAt, budget);
    },
    stop: () => observer?.disconnect(),
  };
}
