/// <reference lib="dom" />
/**
 * @module
 * The in-page snapshot of a picked element (docs/architecture/dev-feedback.md, Element anchoring):
 * its markup as the page holds it now, and a wider set of computed styles, so the agent sees what
 * the owner saw without a second look at the page. Both are capped. The markup keeps a short list
 * of attributes, cuts every text to a few words, never reads a field's value, and leaves out
 * scripts, styles and the inside of a drawing, so a board's content is never copied wholesale.
 */
import { FEEDBACK_LIMITS, type FeedbackCapture } from "../schema.ts";
import { shortText, SOURCE_ATTRIBUTE } from "./describe.ts";

/**
 * The attributes the markup keeps: the ones that name an element or show its state.
 */
const KEPT_ATTRIBUTES: readonly string[] = [
  "id",
  "class",
  "role",
  "type",
  "name",
  "aria-label",
  "aria-expanded",
  "aria-selected",
  "aria-checked",
  "aria-disabled",
  "disabled",
  "data-slot",
  "data-state",
  "data-testid",
  "data-region",
  "data-surface",
  SOURCE_ATTRIBUTE,
];

/**
 * Elements whose inside is never written: code, drawings and the media a page embeds.
 */
const HOLLOW = new Set([
  "script",
  "style",
  "svg",
  "canvas",
  "iframe",
  "video",
  "audio",
  "noscript",
]);

/**
 * The most children of one element the markup lists, and the most levels it goes down.
 */
const MAX_CHILDREN = 30;
const MAX_DEPTH = 8;

/**
 * The most characters of one text, and of one attribute value.
 */
const TEXT_LIMIT = 40;
const VALUE_LIMIT = 100;

/**
 * The computed styles of the snapshot, by their dashed names.
 */
const SNAPSHOT_STYLES: readonly string[] = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "width",
  "height",
  "margin",
  "padding",
  "border",
  "border-radius",
  "box-shadow",
  "color",
  "background-color",
  "opacity",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration-line",
  "white-space",
  "overflow",
  "z-index",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "gap",
  "grid-template-columns",
  "transform",
  "transition",
  "cursor",
  "visibility",
  "pointer-events",
  "outline",
];

/**
 * How much of the markup is left to write.
 */
interface Budget {
  text: string;
  left: number;
}

/**
 * Makes text safe to put between tags or inside a quoted value.
 */
export function escapeMarkup(text: string): string {
  return text.replace(/[&<>"]/g, (mark) => `&#${mark.charCodeAt(0)};`);
}

/**
 * Writes `piece` while the budget holds; false once it is spent, so the walk can stop.
 */
function write(budget: Budget, piece: string): boolean {
  if (piece.length > budget.left) {
    budget.text += piece.slice(0, budget.left);
    budget.left = 0;
    return false;
  }
  budget.text += piece;
  budget.left -= piece.length;
  return true;
}

/**
 * The part of a node the markup reads, so a test can pass a plain object. A DOM node has all of it.
 */
export interface NodeLike {
  readonly nodeType: number;
  readonly textContent: string | null;
  readonly tagName?: string;
  readonly childNodes: Iterable<NodeLike>;
  getAttribute?(name: string): string | null;
}

/**
 * The node types the walk tells apart.
 */
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

/**
 * The opening tag of `element` with the attributes worth keeping.
 */
function openingTag(tag: string, attribute: (name: string) => string | null): string {
  const parts = [tag];
  for (const name of KEPT_ATTRIBUTES) {
    const value = attribute(name);
    if (value !== null) parts.push(`${name}="${escapeMarkup(shortText(value, VALUE_LIMIT))}"`);
  }
  return `<${parts.join(" ")}>`;
}

/**
 * True for an element whose words are the owner's own: a field the owner types in.
 */
function isField(tag: string, attribute: (name: string) => string | null): boolean {
  return tag === "input" || tag === "textarea" || tag === "select" ||
    attribute("contenteditable") !== null;
}

/**
 * Writes `node` and what is inside it; false when the budget is spent.
 */
function writeNode(node: NodeLike, budget: Budget, depth: number): boolean {
  if (node.nodeType === TEXT_NODE) {
    const words = shortText(node.textContent ?? "", TEXT_LIMIT);
    return words === "" ? true : write(budget, escapeMarkup(words));
  }
  if (node.nodeType !== ELEMENT_NODE || node.tagName === undefined) return true;
  const tag = node.tagName.toLowerCase();
  const attribute = (name: string): string | null => node.getAttribute?.(name) ?? null;
  if (!write(budget, openingTag(tag, attribute))) return false;
  if (HOLLOW.has(tag) || isField(tag, attribute)) return write(budget, `</${tag}>`);
  if (depth >= MAX_DEPTH) return write(budget, `…</${tag}>`);
  const children = [...node.childNodes];
  for (const child of children.slice(0, MAX_CHILDREN)) {
    if (!writeNode(child, budget, depth + 1)) return false;
  }
  return write(budget, `${children.length > MAX_CHILDREN ? "…" : ""}</${tag}>`);
}

/**
 * The sanitized outer markup of `element`, at most `limit` characters; a cut one ends in `…`.
 */
export function markupOf(element: NodeLike, limit: number = FEEDBACK_LIMITS.snapshotHtml): string {
  const budget: Budget = { text: "", left: Math.max(0, limit - 1) };
  const complete = writeNode(element, budget, 0);
  return complete ? budget.text : `${budget.text}…`;
}

/**
 * The computed styles of the snapshot: the layout, type and paint of the element, each value cut
 * to its limit, in dashed names.
 */
export function snapshotStylesOf(element: Element): Record<string, string> {
  const computed = element.ownerDocument.defaultView?.getComputedStyle(element);
  const styles: Record<string, string> = {};
  if (computed === undefined) return styles;
  for (const name of SNAPSHOT_STYLES) {
    const value = computed.getPropertyValue(name);
    if (value !== "") styles[name] = shortText(value, FEEDBACK_LIMITS.styleValue);
    if (Object.keys(styles).length >= FEEDBACK_LIMITS.snapshotStyleCount) break;
  }
  return styles;
}

/**
 * The snapshot of `element`, in the shape the capture carries.
 */
export function snapshotOf(element: Element): NonNullable<FeedbackCapture["snapshot"]> {
  return { html: markupOf(element), styles: snapshotStylesOf(element) };
}
