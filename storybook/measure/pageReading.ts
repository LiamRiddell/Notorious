/// <reference lib="dom" />
/**
 * @module
 * What the measurement harness reads in a story's page: for each row it finds the part by its
 * `data-measure` name or its selector (the first one drawn on screen), and reads the row's
 * property from its box or its computed style. Positions are read from the row's `from` part, or
 * the window. `readInPage` is one self-contained function, so the runner sends its source to the
 * browser with the rows as JSON (never as code, so a row's words cannot run in the page), and a
 * story's play can call it directly on the fixture story.
 */
import type { Reading } from "./comparison.ts";
import type { TargetRow } from "./targets.ts";

/**
 * A place on the page: a `data-measure` name or a selector.
 */
export interface PagePlace {
  readonly part: string | null;
  readonly selector: string | null;
}

/**
 * What the page is asked for one row.
 */
export interface PageQuestion extends PagePlace {
  readonly property: string;
  readonly from: PagePlace | null;
}

/**
 * The question a row asks the page.
 */
export function questionOf(row: TargetRow): PageQuestion {
  return {
    part: row.part ?? null,
    selector: row.selector ?? null,
    property: row.property,
    from: row.from === undefined
      ? null
      : { part: row.from.part ?? null, selector: row.from.selector ?? null },
  };
}

/**
 * A box's reading for a box property: its size, its distance from the origin's start or end
 * edges, or, for a center, how far its center is from the origin's center. It uses nothing
 * outside itself, because the runner sends its source to the browser beside `readInPage`.
 */
export function boxReading(property: string, box: DOMRect, origin: DOMRect): number {
  if (property === "width") return box.width;
  if (property === "height") return box.height;
  if (property === "left") return box.left - origin.left;
  if (property === "top") return box.top - origin.top;
  if (property === "center-x") return box.left + box.width / 2 - (origin.left + origin.width / 2);
  if (property === "center-y") return box.top + box.height / 2 - (origin.top + origin.height / 2);
  return property === "right" ? origin.right - box.right : origin.bottom - box.bottom;
}

/**
 * Reads every question in the page it runs in. It uses nothing outside itself but the page's
 * own globals and `boxReading`, which the runner sends to the browser with it.
 */
export function readInPage(questions: readonly PageQuestion[]): Reading[] {
  const styles: Readonly<Record<string, string>> = {
    "radius": "border-top-left-radius",
    "gap": "row-gap",
    "border-width": "border-top-width",
    "border-color": "border-top-color",
  };
  const words = new Set(["color", "background-color", "border-color", "box-shadow"]);
  const boxes = new Set([
    "width",
    "height",
    "left",
    "top",
    "right",
    "bottom",
    "center-x",
    "center-y",
  ]);
  const shown = (element: Element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  };
  const all = (place: PagePlace) => {
    const query = place.part === null ? place.selector ?? "" : `[data-measure="${place.part}"]`;
    return [...document.querySelectorAll(query)].filter(shown);
  };
  const read = (question: PageQuestion): Reading => {
    const found = all(question);
    if (question.property === "count") return { found: true, value: found.length };
    const element = found[0];
    if (element === undefined) return { found: false };
    if (boxes.has(question.property)) {
      const origin = question.from === null
        ? new DOMRect(0, 0, innerWidth, innerHeight)
        : all(question.from)[0]?.getBoundingClientRect();
      if (origin === undefined) return { found: false };
      return {
        found: true,
        value: boxReading(question.property, element.getBoundingClientRect(), origin),
      };
    }
    const name = styles[question.property] ?? question.property;
    const value = getComputedStyle(element).getPropertyValue(name).trim();
    const number = Number.parseFloat(value);
    const numeric = !words.has(question.property) && /^-?[\d.]+(px)?$/.test(value);
    return numeric && Number.isFinite(number)
      ? { found: true, value: number }
      : { found: true, value };
  };
  return questions.map((question) => {
    try {
      return read(question);
    } catch (error) {
      // A selector the browser cannot parse finds nothing: the row fails as not on the page.
      if (error instanceof DOMException) return { found: false };
      throw error;
    }
  });
}

/**
 * The script that answers the rows' readings, in order: `readInPage`'s own source, with
 * `boxReading` beside it, called on the rows' questions as JSON.
 */
export function readingScript(rows: readonly TargetRow[]): string {
  const questions = JSON.stringify(rows.map(questionOf));
  return `((boxReading) => (${readInPage.toString()})(${questions}))(${boxReading.toString()})`;
}
