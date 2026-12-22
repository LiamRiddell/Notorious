/**
 * @module
 * The check that every interactive part has the stories its states need (design specification
 * 6.3, issue 1749): a kit part with a pressed state has a `Pressed` story, a part a press scales
 * has a `Pressed, reduced motion` story, and every motion kind of the kit has a story that plays
 * it under reduced motion, or sits on the dated plan of ADR-0506 until the day it must. It reads
 * the source of `packages/ui/stories/kitStateParts.tsx` and `kitStates.stories.tsx`, the list of
 * motion kinds, and `storybook/motionCoverage.json`; every story runs in both themes unless it
 * pins one (`canvasStoryCoverage` reads that fact). It never draws a story.
 *
 * ```mermaid
 * flowchart LR
 *   PARTS["kitStateParts.tsx"] --> NEED["the stories each part needs"]
 *   KINDS["motionKinds.ts"] --> COVER["motionCoverage.json"]
 *   STORIES["kitStates.stories.tsx"] --> GAPS{"a story missing?"}
 *   NEED --> GAPS
 *   COVER --> GAPS
 *   GAPS -->|"yes"| FAIL["named, with the story to add"]
 * ```
 */
import { type Infer, list, object, read, text } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";

/**
 * One covered motion kind: the story file and the story that plays it under reduced motion.
 */
const COVERED = object({ kind: text({ max: 64 }), story: text({ max: 400 }) });

/**
 * The motion kinds' coverage: the kinds with a reduced motion story, the kinds still to cover and
 * the date from which a kind still to cover fails the check (ADR-0506).
 */
const MOTION_COVERAGE = object({
  errorFrom: text({ max: 10 }),
  covered: list(COVERED, { max: 200 }),
  pending: list(text({ max: 64 }), { max: 200 }),
});

/**
 * The motion coverage list, as read.
 */
export type MotionCoverage = Infer<typeof MOTION_COVERAGE>;

/**
 * Reads the motion coverage from its JSON text, refusing text that is not JSON or not its shape.
 */
export function motionCoverageFromJson(json: string): MotionCoverage {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new FormatError({
      message: "storybook/motionCoverage.json is not JSON",
      cause: error,
    });
  }
  return read(MOTION_COVERAGE, value, "motionCoverage.json");
}

/**
 * What a kit part's story entry needs: whether a press fills it or scales it.
 */
export interface StatePartNeeds {
  readonly name: string;
  readonly pressed: boolean;
  readonly scales: boolean;
}

/**
 * The parts of `kitStateParts.tsx`'s table from its source: each entry at two spaces of indent
 * that opens an object, with whether its block names a `pressed` fill and `scales: true`.
 */
export function statePartsIn(source: string): StatePartNeeds[] {
  const start = source.indexOf("STATE_PARTS");
  if (start === -1) return [];
  const body = source.slice(start);
  const heads = [...body.matchAll(/^ {2}([A-Z][A-Za-z0-9]{0,63}): \{/gm)];
  return heads.map((head, index) => {
    const end = heads[index + 1]?.index ?? body.length;
    const block = body.slice(head.index ?? 0, end);
    return {
      name: head[1] ?? "",
      pressed: /\bpressed:/.test(block),
      scales: /\bscales: true/.test(block),
    };
  });
}

/**
 * The names of the stories a story file exports.
 */
export function storyNamesIn(source: string): Set<string> {
  return new Set(
    [...source.matchAll(/^export const ([A-Z][A-Za-z0-9]{0,95})\b/gm)].map((
      m,
    ) => m[1] ?? ""),
  );
}

/**
 * The stories the parts lack: a pressed or scaling part needs `<Part>Pressed`, a scaling one
 * `<Part>PressedReducedMotion`, each named with the story to add.
 */
export function partStoryGaps(
  parts: readonly StatePartNeeds[],
  stories: ReadonlySet<string>,
): string[] {
  const gaps: string[] = [];
  for (const part of parts) {
    if ((part.pressed || part.scales) && !stories.has(`${part.name}Pressed`)) {
      gaps.push(`${part.name} has no ${part.name}Pressed story`);
    }
    if (part.scales && !stories.has(`${part.name}PressedReducedMotion`)) {
      gaps.push(`${part.name} has no ${part.name}PressedReducedMotion story`);
    }
  }
  return gaps;
}

/**
 * The motion kinds from the source of `motionKinds.ts`: the quoted names in its `MOTION_KINDS`.
 */
export function motionKindsIn(source: string): string[] {
  const start = source.indexOf("MOTION_KINDS = Object.freeze(");
  const end = source.indexOf("] as const", start);
  if (start === -1 || end === -1) return [];
  return [...source.slice(start, end).matchAll(/"([a-z]+\.[a-z]+)"/g)].map((
    m,
  ) => m[1] ?? "");
}

/**
 * What is wrong with the motion coverage: a kind neither covered nor pending, listed twice, not a
 * kind at all, a covered kind whose story does not exist in its file, and, from the error date, a
 * pending kind. `stories` is the exported story names by file path; `today` is ISO `YYYY-MM-DD`.
 */
export function motionCoverageProblems(
  kinds: readonly string[],
  coverage: MotionCoverage,
  stories: ReadonlyMap<string, ReadonlySet<string>>,
  today: string,
): string[] {
  // Every listed kind is noted once and known; then every motion kind must have been seen.
  const problems: string[] = [];
  const known = new Set(kinds);
  const seen = new Set<string>();
  const note = (kind: string): void => {
    if (seen.has(kind)) problems.push(`${kind} is listed twice`);
    seen.add(kind);
    if (!known.has(kind)) problems.push(`${kind} is not a motion kind`);
  };
  for (const entry of coverage.covered) {
    note(entry.kind);
    const [file = "", name = ""] = entry.story.split("#");
    if (!/Reduced/.test(name)) {
      problems.push(`${entry.kind}: ${name} is not a reduced motion story`);
    }
    if (stories.get(file)?.has(name) !== true) {
      problems.push(`${entry.kind}: ${entry.story} is not a story`);
    }
  }
  for (const kind of coverage.pending) {
    note(kind);
    if (today >= coverage.errorFrom) {
      problems.push(
        `${kind} has no reduced motion story and its date has passed`,
      );
    }
  }
  for (const kind of kinds) {
    if (!seen.has(kind)) {
      problems.push(`${kind} is neither covered nor pending`);
    }
  }
  return problems;
}
