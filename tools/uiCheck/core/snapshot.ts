/**
 * @module
 * The snapshot: what the collector reads from a rendered page, as plain data. Every rule reads a
 * snapshot and never the page, so the rules are pure functions tested without a browser, and a
 * snapshot can be saved beside its picture and checked again later. The page hands the snapshot
 * back as an outside value, so it is read through `SNAPSHOT_SCHEMA` before any rule sees it.
 */
import {
  boolean,
  dictionary,
  type Infer,
  list,
  nullable,
  number,
  object,
  oneOf,
  text,
} from "./validation.ts";

/**
 * The computed style properties the collector reads for each element, by their camelCase name.
 */
export const STYLE_PROPERTIES: readonly string[] = Object.freeze([
  "display",
  "position",
  "overflowX",
  "overflowY",
  "textOverflow",
  "whiteSpace",
  "visibility",
  "opacity",
  "zIndex",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "rowGap",
  "columnGap",
  "borderTopLeftRadius",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "borderTopColor",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "color",
  "backgroundColor",
  "backgroundImage",
  "boxShadow",
  "outlineStyle",
  "outlineWidth",
  "outlineColor",
  "outlineOffset",
  "transitionDuration",
  "animationDuration",
  "flexDirection",
  "pointerEvents",
  "direction",
  "lineClamp",
  // Chromium clamps lines with the prefixed property; its computed value is read by this name.
  "webkitLineClamp",
]);

const PIXELS = number({ min: -1_000_000, max: 1_000_000 });
const SHORT_TEXT = text({ max: 400 });

/**
 * A rectangle in CSS pixels.
 */
export const BOX_SCHEMA = object({ x: PIXELS, y: PIXELS, w: PIXELS, h: PIXELS });

/**
 * One element of the page as the collector saw it.
 */
export const ELEMENT_SCHEMA = object({
  index: number({ min: 0, max: 1_000_000, whole: true }),
  parent: number({ min: -1, max: 1_000_000, whole: true }),
  path: text({ max: 2_000 }),
  tag: text({ max: 64 }),
  role: text({ max: 64 }),
  name: SHORT_TEXT,
  ownText: SHORT_TEXT,
  interactive: boolean(),
  focusable: boolean(),
  disabled: oneOf(["native", "aria", "none"]),
  hasTooltip: boolean(),
  inert: boolean(),
  /**
   * Inside content the configuration leaves out (a board's own world): no rule reports it.
   */
  ignored: boolean(),
  /**
   * Inside a transient layer a story opens on purpose (a menu, a list box, a tooltip, a popover):
   * the page places it from its opener, so the alignment and overlap rules leave it out, as the
   * covered rule does.
   */
  transient: boolean(),
  /**
   * One of the design system's own parts (the configuration's trusted selectors): its values are
   * the kit's, reviewed there, so the token checks leave it out.
   */
  trusted: boolean(),
  /**
   * The current choice of its group (selected, checked, pressed, current or active), or a control
   * holding its menu open or the menu's highlighted row, which a design system often leaves
   * unchanged under the pointer on purpose.
   */
  selected: boolean(),
  /**
   * The width and height a pointer can hit, which a part's invisible hit area (a pseudo element)
   * may make larger than its box; the box's own size for parts at the target size or over.
   */
  hitWidth: PIXELS,
  hitHeight: PIXELS,
  rect: BOX_SCHEMA,
  textRect: nullable(BOX_SCHEMA),
  clientWidth: PIXELS,
  clientHeight: PIXELS,
  scrollWidth: PIXELS,
  scrollHeight: PIXELS,
  coveredShare: number({ min: 0, max: 1 }),
  /**
   * A pointer cannot reach it: nothing or under half of it shows, cut by a box that hides overflow, or the page
   * answers the middle of what shows with a transient layer that does not hold it. The pointer walk
   * leaves it out.
   */
  unreachable: boolean(),
  coveredBy: SHORT_TEXT,
  style: dictionary(text({ max: 1_000 }), { max: 64 }),
  /**
   * The opacity and color of each drawing (SVG) the element holds directly, joined: an icon is not
   * a record of its own, and the design system dims the icon inside a button rather than the
   * button, so this is how a rule reads that (#3229).
   */
  drawn: text({ max: 400 }),
});

/**
 * The token values the page resolved in its own theme, by group: each a token name and the
 * computed value it took.
 */
export const RESOLVED_TOKENS_SCHEMA = dictionary(
  list(object({ name: text({ max: 200 }), value: text({ max: 1_000 }) }), { max: 2_000 }),
  { max: 32 },
);

/**
 * A whole snapshot of one page in one variant.
 */
export const SNAPSHOT_SCHEMA = object({
  url: text({ max: 4_000 }),
  viewport: object({ w: PIXELS, h: PIXELS }),
  documentSize: object({ w: PIXELS, h: PIXELS }),
  direction: text({ max: 8 }),
  elements: list(ELEMENT_SCHEMA, { max: 20_000 }),
  tokens: RESOLVED_TOKENS_SCHEMA,
});

/**
 * One element of the page as the collector saw it.
 */
export type ElementRecord = Infer<typeof ELEMENT_SCHEMA>;

/**
 * A whole snapshot of one page in one variant.
 */
export type PageSnapshot = Infer<typeof SNAPSHOT_SCHEMA>;

/**
 * The token values a page resolved, by group.
 */
export type ResolvedTokens = Infer<typeof RESOLVED_TOKENS_SCHEMA>;

/**
 * One computed style property of an element, or the empty text when it was not read.
 */
export function styleOf(element: ElementRecord, property: string): string {
  return element.style[property] ?? "";
}

/**
 * A computed length in pixels (`12px` reads 12), or null for any other form (`auto`, `normal`, a
 * percentage the browser did not resolve).
 */
export function pixelsOf(value: string): number | null {
  const match = /^(-?[\d.]+)px$/.exec(value.trim());
  if (match === null) return null;
  const pixels = Number(match[1]);
  return Number.isFinite(pixels) ? pixels : null;
}

/**
 * The parent chain of an element, nearest first, read from the snapshot's indexes.
 */
export function ancestorsOf(snapshot: PageSnapshot, element: ElementRecord): ElementRecord[] {
  const chain: ElementRecord[] = [];
  let at = element.parent;
  // The collector writes a parent before its children, so the walk always ends at the root.
  while (at >= 0 && chain.length < 512) {
    const parent = snapshot.elements[at];
    if (parent === undefined) break;
    chain.push(parent);
    at = parent.parent;
  }
  return chain;
}

/**
 * Whether `ancestor` is `element` or one of its ancestors.
 */
export function isWithin(
  snapshot: PageSnapshot,
  element: ElementRecord,
  ancestor: ElementRecord,
): boolean {
  if (element.index === ancestor.index) return true;
  return ancestorsOf(snapshot, element).some((parent) => parent.index === ancestor.index);
}
