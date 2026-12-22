/// <reference lib="dom" />
/**
 * @module
 * The collector: the script that runs inside the rendered page and reads it into a snapshot. Its
 * functions reference only each other and the page's globals, because `collectorScript` sends
 * their source text to the page and runs it there; nothing here may import or close over a value.
 * Each element is read once: its box, the box its own text is laid out in (which can be wider than
 * the box when the text is cut), its scroll sizes, the computed styles the rules read, what it is
 * for a person (role, name, interactive, focusable, disabled) and how much of it another element
 * covers, found by asking the page what is drawn at points inside it.
 */

/**
 * What the collector is asked to read.
 */
export interface CollectOptions {
  /**
   * The computed style properties to read, by camelCase name.
   */
  readonly styleProperties: readonly string[];
  /**
   * The token groups to resolve: a name, a pattern over custom property names, and the CSS
   * property whose computed value the token is read through.
   */
  readonly tokenGroups: readonly { group: string; pattern: string; property: string }[];
  /**
   * Attributes whose presence says an element shows its full text in a tooltip.
   */
  readonly tooltipAttributes: readonly string[];
  /**
   * The most elements read; a page with more is read up to this many.
   */
  readonly maxElements: number;
  /**
   * Selectors whose elements and everything inside them no rule reports.
   */
  readonly ignoreWithin: readonly string[];
  /**
   * Selectors of the design system's own parts, whose values the token checks trust.
   */
  readonly trustedSelectors: readonly string[];
  /**
   * The least target size, which the hit probe measures up to.
   */
  readonly minimumTarget: number;
}

/**
 * A short, stable path to an element: tag names with an id, a test id or a position, from the
 * body down, at most 10 steps.
 */
export function pathOfElement(element: Element): string {
  const steps: string[] = [];
  let at: Element | null = element;
  while (at !== null && at !== document.body && steps.length < 10) {
    const tag = at.tagName.toLowerCase();
    const id = at.getAttribute("id");
    const testId = at.getAttribute("data-testid");
    if (id !== null && id !== "" && !/\d{3,}|:/.test(id)) {
      steps.unshift(`${tag}#${id}`);
      break;
    }
    if (testId !== null && testId !== "") {
      steps.unshift(`${tag}[data-testid="${testId}"]`);
      break;
    }
    const parent: Element | null = at.parentElement;
    const same = parent === null
      ? []
      : [...parent.children].filter((child) => child.tagName === at?.tagName);
    steps.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(at) + 1})` : tag);
    at = parent;
  }
  return steps.join(" > ");
}

/**
 * The role an element plays for assistive technology: its `role`, or the one its tag implies.
 */
export function roleOfElement(element: Element): string {
  const explicit = element.getAttribute("role");
  if (explicit !== null && explicit.trim() !== "") return explicit.trim().split(/\s+/)[0] ?? "";
  const tag = element.tagName.toLowerCase();
  if (tag === "a") return element.hasAttribute("href") ? "link" : "";
  if (tag === "input") {
    const type = (element.getAttribute("type") ?? "text").toLowerCase();
    if (type === "checkbox" || type === "radio" || type === "range") {
      return type === "range" ? "slider" : type;
    }
    return type === "button" || type === "submit" || type === "reset" ? "button" : "textbox";
  }
  // Elements whose tag alone implies a role, as the ARIA in HTML table gives it.
  const implied: Record<string, string> = {
    button: "button",
    select: "combobox",
    textarea: "textbox",
    summary: "button",
    dialog: "dialog",
    img: "img",
    h1: "heading",
    h2: "heading",
    h3: "heading",
    h4: "heading",
  };
  return implied[tag] ?? "";
}

/**
 * The part of an element the name reads: its attributes, the label it sits inside and its text.
 */
export interface NamedElement {
  getAttribute(name: string): string | null;
  closest(selector: string): { textContent: string | null } | null;
  textContent: string | null;
}

/**
 * The part of a page the name reads: elements found by id and by selector.
 */
export interface NamePage {
  getElementById(id: string): { textContent: string | null } | null;
  querySelector(selector: string): { textContent: string | null } | null;
}

/**
 * The name an element is announced by, roughly as the accessible name algorithm finds it.
 */
export function nameOfElement(element: NamedElement, page: NamePage = document): string {
  const label = element.getAttribute("aria-label");
  if (label !== null && label.trim() !== "") return label.trim();
  const labeledBy = element.getAttribute("aria-labelledby");
  if (labeledBy !== null) {
    const words = labeledBy.split(/\s+/).map((id) => page.getElementById(id)?.textContent ?? "");
    const joined = words.join(" ").trim();
    if (joined !== "") return joined;
  }
  const id = element.getAttribute("id");
  const forLabel = id === null ? null : page.querySelector(`label[for="${CSS.escape(id)}"]`);
  const wrapping = element.closest("label");
  const fromLabel = (forLabel ?? wrapping)?.textContent?.trim() ?? "";
  if (fromLabel !== "") return fromLabel;
  const alternatives = ["alt", "title", "placeholder"].map((name) => element.getAttribute(name));
  const alternative = alternatives.find((value) => value !== null && value.trim() !== "");
  if (alternative !== undefined && alternative !== null) return alternative.trim();
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * The selector that finds every element a person can operate.
 */
export const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[contenteditable=true]",
  "[tabindex]:not([tabindex='-1'])",
  ...[
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "slider",
    "spinbutton",
    "combobox",
    "textbox",
  ].map((role) => `[role=${role}]`),
].join(",");

/**
 * The opacity and color of each drawing (SVG) an element holds directly, joined by commas. The
 * walk reads an icon as no record of its own, and the design system dims the icon inside a button
 * rather than the button, so a rule that asks whether a control looks unavailable reads this (#3229).
 */
export function drawnLookOfElement(element: { readonly children: Iterable<unknown> }): string {
  const looks: string[] = [];
  for (const child of element.children) {
    if (!(child instanceof SVGElement)) continue;
    const style = getComputedStyle(child);
    looks.push(`${style.opacity}/${style.color}`);
  }
  return looks.join(",").slice(0, 400);
}

/**
 * The text an element holds directly, in its own text nodes, with runs of space folded.
 */
export function ownTextOfElement(element: Element): string {
  let joined = "";
  for (const node of element.childNodes) {
    if (node.nodeType === 3) joined += node.textContent ?? "";
  }
  return joined.replace(/\s+/g, " ").trim().slice(0, 400);
}

/**
 * The box the element's own text nodes are laid out in, which reaches past the element's box
 * when the text is cut or overflows; null when it holds no text of its own.
 */
export function textBoxOfElement(element: Element): DOMRect | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const node of element.childNodes) {
    if (node.nodeType !== 3 || (node.textContent ?? "").trim() === "") continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      if (box.width === 0 && box.height === 0) continue;
      left = Math.min(left, box.left);
      top = Math.min(top, box.top);
      right = Math.max(right, box.right);
      bottom = Math.max(bottom, box.bottom);
    }
  }
  if (left === Infinity) return null;
  return new DOMRect(left, top, right - left, bottom - top);
}

/**
 * The part of `box` a person can see: cut to the element's own box and every ancestor's box that
 * hides or scrolls overflow; null when nothing of it shows. A truncated name lays out its whole
 * text past its ellipsis, and only the part before the cut can be covered.
 */
export function shownBoxOfElement(element: Element, box: DOMRect): DOMRect | null {
  let left = box.left, top = box.top, right = box.right, bottom = box.bottom;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    const holder = at.getBoundingClientRect();
    left = Math.max(left, holder.left);
    top = Math.max(top, holder.top);
    right = Math.min(right, holder.right);
    bottom = Math.min(bottom, holder.bottom);
  }
  if (right - left < 1 || bottom - top < 1) return null;
  return new DOMRect(left, top, right - left, bottom - top);
}

/**
 * Ends every running animation the page made with script (Web Animations), which the freeze's
 * style sheet cannot reach, so a state is read at its end: a focus ring that grows in is read
 * grown. An animation that never ends is left running.
 */
export function settleAnimations(): void {
  for (const animation of document.getAnimations()) {
    const timing = animation.effect?.getComputedTiming();
    if (timing === undefined || timing.endTime === Infinity) continue;
    animation.finish();
  }
}

/**
 * Whether an element is one of the design system's own parts as the design system drew it: it
 * matches a trusted selector, carries no inline style, and has no class of its own beyond those a
 * trusted selector accepts. A part the surface restyled (`style`, or a utility class added to a
 * kit part) is judged like anything the surface wrote.
 */
export function isUntouchedPart(element: Element, selectors: readonly string[]): boolean {
  if (!selectors.some((selector) => element.matches(selector))) return false;
  if (element.hasAttribute("style")) return false;
  const probe = document.createElement("div");
  return [...element.classList].every((name) => {
    probe.className = name;
    return selectors.some((selector) => probe.matches(selector));
  });
}

/**
 * The part of a control the hit size reads: where it is drawn, what it holds and the label it sits in.
 */
export interface HitMeasured extends LabeledControl {
  getBoundingClientRect(): {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  contains(other: unknown): boolean;
}

/**
 * The width and height a pointer can hit on a control: its box, or, for a control smaller than
 * `least` on a side, `least` on that side when the page answers the control at both ends of a
 * `least` wide line through its center (an invisible hit area drawn by a pseudo element).
 */
export function hitSizeOfElement(
  element: HitMeasured,
  least: number,
): { w: number; h: number } {
  const box = element.getBoundingClientRect();
  const centerX = box.left + box.width / 2, centerY = box.top + box.height / 2;
  const reach = least / 2 - 0.5;
  const hits = (x: number, y: number) => {
    // A point outside the window cannot be asked what is drawn there (the page answers null), so
    // it is no evidence that the control's hit area stops short; the side inside the window decides.
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
    const hit = document.elementFromPoint(x, y);
    return hit !== null && (hit === element || element.contains(hit));
  };
  // A control with a label takes the press through the label too (a radio or checkbox in its
  // label), so its target is the union of its box and its labels' boxes (#3229).
  const reached = labeledBox(element, box);
  const w =
    reached.width >= least || !(hits(centerX - reach, centerY) && hits(centerX + reach, centerY))
      ? reached.width
      : least;
  const h =
    reached.height >= least || !(hits(centerX, centerY - reach) && hits(centerX, centerY + reach))
      ? reached.height
      : least;
  return { w, h };
}

/**
 * The part of an element the label union reads: where it is drawn and which label wraps it.
 */
export interface LabeledControl {
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number };
  closest(selector: string): LabeledControl | null;
  querySelectorAll?(selector: string): { length: number };
}

/**
 * Whether `value` can say where it is drawn.
 */
export function isMeasured(value: unknown): value is LabeledControl {
  return typeof value === "object" && value !== null &&
    typeof Reflect.get(value, "getBoundingClientRect") === "function";
}

/**
 * The size of a control's box joined with the boxes of the labels that name it: its `labels`, else
 * the label it sits inside. A control with no label is its own box.
 */
export function labeledBox(
  element: LabeledControl,
  box: { left: number; top: number; right: number; bottom: number },
): { width: number; height: number } {
  const named: unknown = Reflect.get(element, "labels");
  const labels: LabeledControl[] = Array.isArray(named) || named instanceof NodeList
    ? [...named].filter(isMeasured)
    : [];
  const wrapping = element.closest("label");
  if (wrapping !== null && !labels.includes(wrapping)) labels.push(wrapping);
  let left = box.left, top = box.top, right = box.right, bottom = box.bottom;
  for (const label of labels) {
    // A label that wraps several controls is not any one control's target: leave it out.
    const held = label.querySelectorAll?.("input,button,select,textarea,meter,output,progress");
    if (held !== undefined && held.length > 1) continue;
    const around = label.getBoundingClientRect();
    left = Math.min(left, around.left);
    top = Math.min(top, around.top);
    right = Math.max(right, around.right);
    bottom = Math.max(bottom, around.bottom);
  }
  return { width: right - left, height: bottom - top };
}

/**
 * Whether an element is hidden from sight on purpose for screen readers only (the one pixel
 * clipped box of a visually hidden heading or label), so neither it nor what it holds is drawn.
 */
export function isVisuallyHiddenElement(element: Element): boolean {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  if (style.clip === "rect(0px, 0px, 0px, 0px)" || style.clipPath === "inset(50%)") return true;
  return box.width <= 1 && box.height <= 1 && style.overflow !== "visible";
}

/**
 * Whether an element is out of reach on purpose: inside an inert or hidden subtree, or behind
 * the topmost modal dialog.
 */
export function isInertElement(element: Element, modal: Element | null): boolean {
  if (element.closest("[inert],[aria-hidden='true']") !== null) return true;
  return modal !== null && !modal.contains(element);
}

/**
 * The topmost open modal dialog on the page, or null.
 */
export function topModalOfPage(): Element | null {
  const modals = [
    ...document.querySelectorAll("dialog[open], [role=dialog][aria-modal=true], [aria-modal=true]"),
  ].filter((dialog) => dialog.getClientRects().length > 0);
  return modals.length === 0 ? null : modals[modals.length - 1] ?? null;
}

/**
 * Whether an element shows its full text another way: a tooltip attribute on it or on one of its
 * three nearest ancestors.
 */
export function hasTooltipOfElement(element: Element, attributes: readonly string[]): boolean {
  let at: Element | null = element;
  for (let step = 0; step < 4 && at !== null; step++) {
    const holder: Element = at;
    if (attributes.some((name) => (holder.getAttribute(name) ?? "").trim() !== "")) return true;
    at = holder.parentElement;
  }
  return false;
}

/**
 * The element whose layer a covering element belongs to, when that layer is a transient overlay a
 * story opens on purpose (a menu, a listbox, a tooltip, a popover); null for anything else.
 */
export function transientLayerOfElement(element: Element): Element | null {
  return element.closest(
    "[role=menu],[role=listbox],[role=tooltip],[data-radix-popper-content-wrapper],[popover]",
  );
}

/**
 * Whether the page answers `hit` at a point outside `hit`'s own box through a pseudo element with
 * nothing drawn: the stretched hit area a row's main button lays over the whole row. A person
 * sees what is under it, so it covers nothing.
 */
export function isInvisibleHitArea(hit: Element, x: number, y: number): boolean {
  const own = hit.getBoundingClientRect();
  if (x >= own.left && x <= own.right && y >= own.top && y <= own.bottom) return false;
  return ["::before", "::after"].every((pseudo) => {
    const style = getComputedStyle(hit, pseudo);
    if (style.content === "none" || style.content === "normal") return true;
    const fill = style.backgroundColor.replace(/\s/g, "");
    const clear = fill === "transparent" || fill.endsWith(",0)") || fill === "rgba(0,0,0,0)";
    return clear && style.backgroundImage === "none" && style.boxShadow === "none";
  });
}

/**
 * Whether most of a box is cut: nothing of it shows, or less than half of its area, or a size that is
 * not a number or has no area. Exactly half still counts as reachable.
 */
export function mostlyCut(
  whole: { readonly width: number; readonly height: number },
  shown: { readonly width: number; readonly height: number } | null,
): boolean {
  if (shown === null) return true;
  const total = whole.width * whole.height;
  const seen = shown.width * shown.height;
  if (!Number.isFinite(total) || !Number.isFinite(seen) || total <= 0) return true;
  return seen < total / 2;
}

/**
 * Whether a pointer cannot reach an element: nothing or less than half of the element's own box
 * shows (a row scrolled out of its list, cut by every box that hides overflow; the box of its text
 * is not what is measured), or the page answers the middle of what shows with a transient layer
 * that does not hold it (a menu a story opened over it). Such a control is not walked with the
 * pointer, since hovering its middle would hover the layer or the clip's edge.
 */
export function unreachableOfElement(element: Element): boolean {
  const whole = element.getBoundingClientRect();
  const shown = shownBoxOfElement(element, whole);
  if (shown === null || mostlyCut(whole, shown)) return true;
  const x = shown.left + shown.width / 2, y = shown.top + shown.height / 2;
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
  const hit = document.elementFromPoint(x, y);
  if (hit === null) return false;
  const layer = transientLayerOfElement(hit);
  return layer !== null && !layer.contains(element);
}

/**
 * Whether a control holds a look under the pointer on purpose because it is part of an open menu:
 * the control that opened a menu (it names a menu or a popup and is expanded) or the menu's row the
 * keyboard or pointer has highlighted. An expanded control that opens no menu, an opener whose menu
 * is closed and a highlighted part that is no menu row are not held. `attribute` reads one
 * attribute of the control, null when it has none.
 */
export function holdsMenuLook(attribute: (name: string) => string | null): boolean {
  const popup = attribute("aria-haspopup");
  const opensMenu = popup === "menu" || popup === "true";
  if (opensMenu && attribute("aria-expanded") === "true") return true;
  const role = attribute("role") ?? "";
  return role.startsWith("menuitem") && attribute("data-highlighted") === "true";
}

/**
 * Whether the element is selected, checked, pressed or current, or holds its menu open or is a
 * menu's highlighted row, so it may keep its look under the pointer.
 */
export function keepsItsLookElement(element: Element): boolean {
  return element.matches(
    "[aria-selected=true],[aria-checked=true],[aria-pressed=true],[aria-current]:not([aria-current=false])," +
      "[data-state=active],[data-state=checked],[data-state=on],:checked",
  ) || holdsMenuLook((name) => element.getAttribute(name));
}

/**
 * How much of an element another element covers: the share of up to five points inside its box
 * (or its text's box) where the page draws something that is neither it, inside it, around it nor
 * a transient overlay, and the path of the first such element.
 */
export function coverageOfElement(
  element: Element,
  box: DOMRect,
): { share: number; by: string } {
  const points: [number, number][] = [[0.5, 0.5], [0.2, 0.3], [0.8, 0.3], [0.2, 0.7], [0.8, 0.7]];
  let tried = 0, covered = 0, by = "";
  for (const [across, down] of points) {
    const x = box.left + box.width * across, y = box.top + box.height * down;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (hit === null) continue;
    tried++;
    const related = hit === element || element.contains(hit) || hit.contains(element);
    // A canvas answers for every point of its box, its transparent pixels too, so a hit on one
    // says nothing about what a person sees there.
    if (related || hit.tagName === "CANVAS" || transientLayerOfElement(hit) !== null) continue;
    if (isInvisibleHitArea(hit, x, y)) continue;
    covered++;
    if (by === "") by = pathOfElement(hit);
  }
  return { share: tried === 0 ? 0 : covered / tried, by };
}
