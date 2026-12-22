/// <reference lib="dom" />
/**
 * @module
 * The navigation panel's room (#3690, remainder of #3602 and #3603): the scrolled list ends above
 * the foot (Settings, Main menu), the foot ends inside the window, and no part of the panel, a row
 * with a long name included, reaches past the window's sides. It reads rectangles from the page, so
 * it does not depend on the `ui:check` cut of a text to the boxes that hide overflow. The rule
 * (`panelRoomProblems`) reads recorded rectangles, so it is tested on data; `expectPanelRoom`
 * reads them from the page.
 */
import { StoryCheckError } from "./assertions.ts";

/**
 * A rectangle in page pixels.
 */
export interface RoomRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * A part drawn inside the panel: its rectangle and a name for the sentence (its tag and class).
 */
export interface RoomPart extends RoomRect {
  readonly name?: string;
}

/**
 * What the rule reads: the list's, the foot's and the panel's rectangles, the rectangle of every
 * part drawn inside the panel (a row, a button, a name), and the window's size.
 */
export interface PanelRoom {
  readonly list: RoomRect | null;
  readonly foot: RoomRect | null;
  readonly parts: readonly RoomPart[];
  readonly windowWidth: number;
  readonly windowHeight: number;
}

/**
 * The room one pixel of rounding is allowed.
 */
const SLACK = 1;

/**
 * Whether every side of `rect` is a number.
 */
function isReadable(rect: RoomRect): boolean {
  return [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite);
}

/**
 * The sentences for each way the panel has no room: no list or no foot to measure, a list whose
 * bottom is below the foot's top (the foot over the list), a foot past the window's bottom, and a
 * part past the window's left or right side.
 */
export function panelRoomProblems(room: PanelRoom): string[] {
  const { list, foot } = room;
  if (list === null) return ["the panel has no scrolled list to measure"];
  if (foot === null) return ["the panel has no foot to measure"];
  // Each rule below adds one sentence, so a story that breaks two names both.
  const problems: string[] = [];
  if (!Number.isFinite(room.windowWidth) || !Number.isFinite(room.windowHeight)) {
    return ["the window's size is not a number"];
  }
  if (!isReadable(list) || !isReadable(foot)) {
    return ["the list's or the foot's rectangle is not a number"];
  }
  if (list.bottom > foot.top + SLACK) {
    problems.push(
      `the list ends at ${list.bottom} px, ${list.bottom - foot.top} px below the foot's top at ` +
        `${foot.top}; the foot has its own room`,
    );
  }
  if (foot.bottom > room.windowHeight + SLACK) {
    problems.push(`the foot ends at ${foot.bottom} px, past the window's ${room.windowHeight}`);
  }
  const past = room.parts.filter((part) =>
    !isReadable(part) || part.right > room.windowWidth + SLACK || part.left < -SLACK
  );
  if (past.length > 0) {
    const named = past.slice(0, 3).map((part) => part.name ?? "a part").join(", ");
    problems.push(
      `${past.length} part(s) of the panel reach past the window's ${room.windowWidth} px: ${named}`,
    );
  }
  return problems;
}

/**
 * The rectangle of an element's content, inside its padding: the list pads itself by the focus
 * ring's room and pulls that room back with a negative margin, so the ring of a row at its edge is
 * not cut, and its content, not its padded box, is what must stay above the foot.
 */
function contentRectOf(element: Element): RoomRect {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const pad = (name: string): number => Number.parseFloat(style.getPropertyValue(name)) || 0;
  return {
    left: box.left + pad("padding-left"),
    top: box.top + pad("padding-top"),
    right: box.right - pad("padding-right"),
    bottom: box.bottom - pad("padding-bottom"),
  };
}

/**
 * Rectangle of an element, as a RoomRect.
 */
function rectOf(element: Element): RoomRect {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
}

/**
 * Reads the navigation panel from the page: its list, its foot, and every part inside it that is
 * drawn (has a box), against the window.
 */
export function readPanelRoom(): PanelRoom {
  const panel = document.querySelector("#navigation-panel");
  const list = panel?.querySelector(".nui-nav-panel__list") ?? null;
  const foot = panel?.querySelector(".nui-nav-panel__foot") ?? null;
  // An inline box (a name's `bdi`) is as wide as its whole text and the box that holds it cuts it
  // with an ellipsis, so the box that holds it is the part measured.
  const parts = [...(panel?.querySelectorAll("*") ?? [])]
    .filter((element) => getComputedStyle(element).display !== "inline")
    .map((element) => ({
      ...rectOf(element),
      name: `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`,
    }))
    .filter((rect) => rect.right > rect.left && rect.bottom > rect.top);
  return {
    list: list === null ? null : contentRectOf(list),
    foot: foot === null ? null : rectOf(foot),
    parts,
    windowWidth: document.documentElement.clientWidth,
    windowHeight: document.documentElement.clientHeight,
  };
}

/**
 * Throws a StoryCheckError unless the list ends above the foot, the foot is inside the window and
 * no part of the panel reaches past the window's sides.
 */
export function expectPanelRoom(): void {
  const problems = panelRoomProblems(readPanelRoom());
  if (problems.length > 0) throw new StoryCheckError(problems.join("; "));
}
