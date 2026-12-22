/**
 * @module
 * What the overlay captures about a clicked element (ADR-0562): its accessible name, a short text
 * snippet, a few computed styles, the nearest component the framework names, and the view the page
 * is in. Everything is capped, and nothing but the short snippet is taken from the element's text,
 * so a board's content is never copied wholesale. Each function tolerates what is missing.
 */
import { FEEDBACK_LIMITS } from "../schema.ts";
import { parseSourceValue } from "../sourcePlace.ts";

/**
 * Collapses white space and cuts `text` to `limit` characters, without splitting a pair.
 */
export function shortText(text: string, limit: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= limit) return collapsed;
  const cut = collapsed.slice(0, limit - 1);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

/**
 * What `wordsOf` reads of a node: a text node holds `data`, an element holds children.
 */
export interface WordsNode {
  readonly nodeType: number;
  readonly data?: string;
  readonly childNodes?: ArrayLike<WordsNode>;
}

/**
 * The node type of a text node.
 */
const TEXT_NODE = 3;

/**
 * The node type of an element.
 */
const ELEMENT_NODE = 1;

/**
 * The deepest the walk goes, so a hostile tree cannot run it out of stack.
 */
const WORDS_DEPTH = 40;

/**
 * The words of a node with a space between the text of every element, so two paragraphs or two
 * sibling spans never read as one glued word (`textContent` joins them with nothing). Runs of white
 * space are left for `shortText` to collapse.
 */
export function wordsOf(node: WordsNode, depth = 0): string {
  if (node.nodeType === TEXT_NODE) return node.data ?? "";
  if (node.nodeType !== ELEMENT_NODE || node.childNodes === undefined || depth > WORDS_DEPTH) {
    return "";
  }
  const parts: string[] = [];
  for (const child of Array.from(node.childNodes)) {
    const words = wordsOf(child, depth + 1);
    parts.push(child.nodeType === ELEMENT_NODE ? ` ${words} ` : words);
  }
  return parts.join("");
}

/**
 * The element's role: the one it names, or the one its tag implies for the common controls.
 */
export function roleOf(element: Element): string | undefined {
  const named = element.getAttribute("role");
  if (named !== null && named !== "") return named.slice(0, 40);
  const implied: Readonly<Record<string, string>> = {
    button: "button",
    anchor: "link",
    input: "textbox",
    textarea: "textbox",
    select: "combobox",
    img: "img",
    nav: "navigation",
    dialog: "dialog",
    h1: "heading",
    h2: "heading",
    h3: "heading",
  };
  const tag = element.tagName.toLowerCase();
  // The anchor's tag is one letter, so the table names it in full.
  const key = tag === "a" ? "anchor" : tag;
  return Object.hasOwn(implied, key) ? implied[key] : undefined;
}

/**
 * The element's accessible name as far as the page states it: `aria-label`, the text of the
 * element `aria-labelledby` names, an image's alt text, or a title.
 */
export function nameOf(element: Element): string | undefined {
  const label = element.getAttribute("aria-label");
  if (label !== null && label.trim() !== "") return shortText(label, FEEDBACK_LIMITS.label);
  const by = element.getAttribute("aria-labelledby");
  if (by !== null) {
    const target = element.ownerDocument.getElementById(by.split(/\s+/)[0] ?? "");
    if (target !== null) return shortText(wordsOf(target), FEEDBACK_LIMITS.label);
  }
  for (const name of ["alt", "title", "placeholder"]) {
    const value = element.getAttribute(name);
    if (value !== null && value.trim() !== "") return shortText(value, FEEDBACK_LIMITS.label);
  }
  return undefined;
}

/**
 * The short text of the element for the agent to recognize it by. A text field's value is never
 * read, since it may be the owner's own words on a board.
 */
export function snippetOf(element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || element.getAttribute("contenteditable") !== null) {
    return "";
  }
  return shortText(wordsOf(element), FEEDBACK_LIMITS.snippet);
}

/**
 * The computed styles worth showing the agent.
 */
const STYLE_NAMES: readonly string[] = [
  "color",
  "backgroundColor",
  "fontSize",
  "fontWeight",
  "fontFamily",
  "lineHeight",
  "padding",
  "margin",
  "borderRadius",
  "display",
  "opacity",
  "zIndex",
];

/**
 * A property's dashed CSS name from its camel case name (`paddingTop` is `padding-top`).
 */
export function dashedName(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * The key computed styles of the element, by their property names in dashed form.
 */
export function stylesOf(element: Element): Record<string, string> {
  const computed = element.ownerDocument.defaultView?.getComputedStyle(element);
  const styles: Record<string, string> = {};
  if (computed === undefined) return styles;
  for (const name of STYLE_NAMES) {
    const dashed = dashedName(name);
    const value = computed.getPropertyValue(dashed);
    if (value !== "") {
      styles[dashed.replace(/-([a-z])/g, (_all, letter: string) => letter.toUpperCase())] =
        shortText(value, FEEDBACK_LIMITS.styleValue);
    }
  }
  return styles;
}

/**
 * The attributes that help find the element in the source: a few data attributes, the id, and a
 * short class list. Values are cut to their limit.
 */
export function attributesOf(element: Element): Record<string, string> {
  // The look attributes (variant, size, tone) tell the agent which kit props can be previewed.
  const wanted = [
    "id",
    "class",
    "data-slot",
    "data-testid",
    "data-state",
    "data-region",
    "data-surface",
    "data-variant",
    "data-size",
    "data-tone",
    "aria-label",
    "role",
    "type",
    "name",
    "data-component",
  ];
  const found: Record<string, string> = {};
  for (const name of wanted) {
    const value = element.getAttribute(name);
    if (value !== null && value !== "") {
      found[name] = shortText(value, FEEDBACK_LIMITS.attributeValue);
    }
  }
  return found;
}

/**
 * What React keeps on a node in development, reached by the property whose name starts with
 * `__reactFiber$`. It is typed here as the little we read.
 */
interface FiberLike {
  readonly type?: unknown;
  readonly return?: FiberLike | null;
  readonly memoizedProps?: unknown;
  readonly _debugSource?: { readonly fileName?: unknown; readonly lineNumber?: unknown };
}

/**
 * Props that hold the person's words or a place, never read: a vault's text must not leave the page
 * as a prop value, so only the props that choose a look (variant, size, tone, disabled and the like)
 * are kept, and these names are refused even when short.
 */
const WORDY_PROPS: ReadonlySet<string> = new Set([
  "children",
  "value",
  "defaultValue",
  "text",
  "label",
  "title",
  "placeholder",
  "content",
  "description",
  "alt",
  "name",
  "href",
  "src",
  "id",
  "key",
  "ref",
  "dangerouslySetInnerHTML",
]);

/**
 * The props a component was drawn with, as short words: booleans, numbers and strings of at most 32
 * characters that name a look. Functions, objects, elements, symbols and the names in `WORDY_PROPS` are
 * left out, at most 16 are kept, and `aria-` and `data-` props are not read.
 */
export function livePropsOf(fiber: FiberLike): Record<string, string> | undefined {
  const held: unknown = fiber.memoizedProps;
  if (typeof held !== "object" || held === null) return undefined;
  const found: Record<string, string> = {};
  for (const name of Object.keys(held)) {
    if (Object.keys(found).length >= 16) break;
    if (WORDY_PROPS.has(name) || !/^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(name)) continue;
    const value: unknown = Reflect.get(held, name);
    if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
      found[name] = String(value);
    } else if (typeof value === "string" && value.length <= 32 && !/[\n\r<>{}]/.test(value)) {
      found[name] = value;
    }
  }
  return Object.keys(found).length === 0 ? undefined : found;
}

/**
 * The fiber a DOM node carries, or null when the page does not run React in development.
 */
function fiberOf(element: Element): FiberLike | null {
  for (const key of Object.keys(element)) {
    if (key.startsWith("__reactFiber$")) {
      const value: unknown = Reflect.get(element, key);
      return typeof value === "object" && value !== null ? value : null;
    }
  }
  return null;
}

/**
 * The name of a component type: a function or class with a name, or a wrapper that has one.
 */
function typeName(type: unknown): string | null {
  if (typeof type === "function") {
    const named: unknown = Reflect.get(type, "displayName") ?? Reflect.get(type, "name");
    return typeof named === "string" && named.length > 1 ? named : null;
  }
  if (typeof type === "object" && type !== null) {
    const inner = Reflect.get(type, "render") ?? Reflect.get(type, "type");
    return typeName(inner) ??
      (typeof Reflect.get(type, "displayName") === "string"
        ? String(Reflect.get(type, "displayName"))
        : null);
  }
  return null;
}

/**
 * What a fiber says about its component: the name, the live props that choose a look, and the
 * source file and line when kept. React 19 no longer keeps `_debugSource`, so the file and line are
 * empty on a page that runs it; a dev-only build step that stamps them is a later slice (S7, #3592).
 */
function componentOfFiber(fiber: FiberLike): ComponentFound | null {
  const name = typeName(fiber.type);
  if (name === null) return null;
  const props = livePropsOf(fiber);
  const file = fiber._debugSource?.fileName;
  const line = fiber._debugSource?.lineNumber;
  return {
    name: name.slice(0, 120),
    ...(typeof file === "string" ? { file: file.slice(0, FEEDBACK_LIMITS.url) } : {}),
    ...(typeof line === "number" && Number.isInteger(line) && line >= 0 ? { line } : {}),
    ...(props === undefined ? {} : { props }),
  };
}

/**
 * A component the page drew: its name, where its source is when the page keeps that, and the props
 * it was drawn with that choose a look.
 */
export interface ComponentFound {
  name: string;
  file?: string;
  line?: number;
  props?: Record<string, string>;
}

/**
 * The named components above the element, nearest first, at most `limit`: the tree the element sits
 * in. A bundle that was minified names none, and the answer is then empty.
 */
export function componentTreeOf(
  element: Element,
  limit = 6,
): ComponentFound[] {
  const found: ComponentFound[] = [];
  let fiber = fiberOf(element);
  for (let depth = 0; fiber !== null && fiber !== undefined && depth < 120; depth += 1) {
    const component = componentOfFiber(fiber);
    if (component !== null && component.name !== found.at(-1)?.name) found.push(component);
    if (found.length >= limit) break;
    fiber = fiber.return ?? null;
  }
  return found;
}

/**
 * The nearest component above the element that has a name, with its source file and line when the
 * page has them (React before 19 in development keeps `_debugSource`). A bundle that was minified
 * names no component, and the answer is then undefined.
 */
export function componentOf(
  element: Element,
): ComponentFound | undefined {
  return componentTreeOf(element, 1)[0];
}

/**
 * The attribute the dev build puts on every host element of the repository's code: the place it
 * was written, as `file:line:column`. The same name as `ANCHOR_ATTRIBUTE` in `tools/devLive` (a
 * test holds them equal); the page script never imports the build tool.
 */
export const SOURCE_ATTRIBUTE = "data-nv-src";

/**
 * Reads one `data-nv-src` value, or undefined for anything that is not a repository path with a
 * line and a column.
 */
export function parseSource(
  value: string | null,
): { file: string; line: number; column: number } | undefined {
  return parseSourceValue(value);
}

/**
 * Where the element, or its nearest ancestor that has one, was written in the source. Undefined
 * when the page was not built with the dev anchors. An element a library draws (a kit button, a
 * kit rail) carries no mark of its own, so the place is the wrapper that holds it and `inherited`
 * says so: the lines there show where the element is used, not where its own look is set.
 */
export function sourceOf(
  element: Element,
): { file: string; line: number; column: number; inherited?: boolean } | undefined {
  const anchored = element.closest(`[${SOURCE_ATTRIBUTE}]`);
  const place = anchored === null
    ? undefined
    : parseSource(anchored.getAttribute(SOURCE_ATTRIBUTE));
  if (place === undefined) return undefined;
  return anchored === element ? place : { ...place, inherited: true };
}

/**
 * The theme the page shows: the `class` or `data-theme` on the root, or the system's choice.
 */
export function themeOf(document: Document): "light" | "dark" | "unknown" {
  const root = document.documentElement;
  const named = `${root.className} ${root.getAttribute("data-theme") ?? ""}`.toLowerCase();
  if (/\bdark\b/.test(named)) return "dark";
  if (/\blight\b/.test(named)) return "light";
  const view = document.defaultView;
  if (view === null || typeof view.matchMedia !== "function") return "unknown";
  return view.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * The view the page is in: the screen, the board when one is named, and the open dialog or the
 * regions on screen.
 */
export function pageOf(document: Document): {
  url: string;
  title: string;
  screen: string;
  boardId?: string;
  panel?: string;
} {
  const surface = document.querySelector("[data-surface]")?.getAttribute("data-surface");
  const heading = document.querySelector("h1, [role='heading']")?.textContent;
  const screen = shortText(surface ?? heading ?? document.title ?? "page", FEEDBACK_LIMITS.label);
  const board = document.querySelector("[data-board-id]")?.getAttribute("data-board-id") ??
    undefined;
  const dialog = document.querySelector("[role='dialog'], [role='alertdialog']");
  const regions = [...document.querySelectorAll("[data-region]")]
    .map((region) => region.getAttribute("data-region") ?? "")
    .filter((value, index, all) => value !== "" && all.indexOf(value) === index);
  const panel = dialog === null
    ? (regions.length > 0 ? `regions: ${regions.join(", ")}` : undefined)
    : `dialog: ${
      dialog.getAttribute("aria-label") ??
        shortText(dialog.querySelector("h1,h2,h3")?.textContent ?? "open", 80)
    }`;
  const location = document.defaultView?.location;
  return {
    url: shortText(
      `${location?.pathname ?? ""}${location?.search ?? ""}${location?.hash ?? ""}` || "/",
      FEEDBACK_LIMITS.url,
    ),
    title: shortText(document.title, FEEDBACK_LIMITS.label),
    screen: screen === "" ? "page" : screen,
    ...(board === undefined ? {} : { boardId: shortText(board, FEEDBACK_LIMITS.label) }),
    ...(panel === undefined ? {} : { panel: shortText(panel, FEEDBACK_LIMITS.label) }),
  };
}
