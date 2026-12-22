/**
 * @module
 * Snapshots made by hand for the rules' tests: `elementOf` fills every field of an element record
 * with a quiet default (a visible static block with no text), so a test states only what its case
 * is about, and `snapshotOf` wraps elements with a window and tokens.
 */
import type { ElementRecord, PageSnapshot, ResolvedTokens } from "../core/snapshot.ts";
import type { FindingPlace } from "../core/findings.ts";

/**
 * Where every test finding is made.
 */
export const TEST_PLACE: FindingPlace = Object.freeze({ target: "test", variant: "light" });

/**
 * The fields of an element a test may set.
 */
export type ElementFields = Partial<Omit<ElementRecord, "style">> & {
  readonly style?: Readonly<Record<string, string>>;
};

/**
 * An element record with quiet defaults and the fields given.
 */
export function elementOf(index: number, fields: ElementFields = {}): ElementRecord {
  const rect = fields.rect ?? { x: 0, y: 0, w: 100, h: 20 };
  return {
    index,
    parent: -1,
    path: `div:nth-of-type(${index + 1})`,
    tag: "div",
    role: "",
    name: "",
    ownText: "",
    interactive: false,
    focusable: false,
    disabled: "none",
    hasTooltip: false,
    inert: false,
    // The calibration fields: neither left out nor trusted, and hit as large as drawn.
    ignored: false,
    transient: false,
    trusted: false,
    selected: false,
    hitWidth: fields.hitWidth ?? rect.w,
    hitHeight: fields.hitHeight ?? rect.h,
    textRect: null,
    clientWidth: rect.w,
    clientHeight: rect.h,
    scrollWidth: rect.w,
    scrollHeight: rect.h,
    coveredShare: 0,
    unreachable: false,
    coveredBy: "",
    drawn: "",
    ...fields,
    rect,
    style: {
      display: "block",
      position: "static",
      overflowX: "visible",
      overflowY: "visible",
      visibility: "visible",
      opacity: "1",
      direction: "ltr",
      pointerEvents: "auto",
      backgroundImage: "none",
      backgroundColor: "rgba(0, 0, 0, 0)",
      lineClamp: "none",
      ...fields.style,
    },
  };
}

/**
 * A snapshot of the elements given, in a 1200 by 900 window, with the tokens given.
 */
export function snapshotOf(
  elements: readonly ElementRecord[],
  tokens: ResolvedTokens = {},
  fields: Partial<Omit<PageSnapshot, "elements" | "tokens">> = {},
): PageSnapshot {
  return {
    url: "http://127.0.0.1/test",
    viewport: { w: 1200, h: 900 },
    documentSize: { w: 1200, h: 900 },
    direction: "ltr",
    ...fields,
    elements: [...elements],
    tokens,
  };
}
