/**
 * @module
 * A selector path that survives reloads for an element the owner clicked (ADR-0562). The path is the shortest
 * chain of steps, walking up from the element, that selects that element and no other on the page
 * now: an id the framework did not generate, a test id, or the tag with its position among its
 * siblings of the same tag. The path is structural on purpose: the place the element was written
 * (`data-nv-src`) names a line, and a line moves when code is added above it, so it is stored
 * beside the selector as a hint (ADR-0644) and is never a step of it.
 */
import { FEEDBACK_LIMITS } from "../schema.ts";

/**
 * The part of an element the selector builder reads, so a test can pass a plain object.
 */
export interface ElementLike {
  readonly tagName: string;
  readonly id: string;
  readonly parentElement: ElementLike | null;
  readonly previousElementSibling: ElementLike | null;
  readonly nextElementSibling: ElementLike | null;
  getAttribute(name: string): string | null;
}

/**
 * What the builder needs of the page: how many elements a selector matches, whether it matches
 * this element, and how to escape a name.
 */
export interface SelectorScope {
  readonly matches: (selector: string) => ElementLike[];
  readonly escape: (name: string) => string;
}

/**
 * The most steps a path has.
 */
const MAX_STEPS = 10;

/**
 * True for an id a person wrote, false for one a framework made (`:r1:`, `radix-_r_3_`, a long run
 * of digits), which changes from one load to the next.
 */
export function isStableId(id: string): boolean {
  return /^[A-Za-z][\w-]{0,60}$/.test(id) && !/\d{3,}|^radix|^react|^:r|^_r/i.test(id);
}

/**
 * The position of `element` among its siblings with the same tag, counted from 1, or 0 when it
 * has no sibling of that tag.
 */
export function positionAmongSameTag(element: ElementLike): number {
  let before = 0;
  let after = 0;
  for (
    let node = element.previousElementSibling;
    node !== null;
    node = node.previousElementSibling
  ) {
    if (node.tagName === element.tagName) before += 1;
  }
  for (let node = element.nextElementSibling; node !== null; node = node.nextElementSibling) {
    if (node.tagName === element.tagName) after += 1;
  }
  return before + after === 0 ? 0 : before + 1;
}

/**
 * One step of a path: the element's own best handle.
 */
export function stepOf(element: ElementLike, scope: SelectorScope): string {
  const tag = element.tagName.toLowerCase();
  if (element.id !== "" && isStableId(element.id)) return `${tag}#${scope.escape(element.id)}`;
  for (const name of ["data-testid", "data-slot", "data-region", "data-surface"]) {
    const value = element.getAttribute(name);
    if (value !== null && /^[\w .:-]{1,60}$/.test(value)) {
      return `${tag}[${name}="${value.replaceAll('"', "")}"]`;
    }
  }
  const position = positionAmongSameTag(element);
  const suffix = position === 0 ? "" : `:nth-of-type(${position})`;
  return `${tag}${suffix}`;
}

/**
 * The attributes that name the element itself, safe to write into a selector, in the order they are
 * tried. A loose step such as `button[data-slot="button"]` selects every kit button of its place, so
 * the element's own name is added to the last step of the path, and a pin then needs the same name
 * on the page to be found again.
 */
const NAMING_ATTRIBUTES: readonly string[] = ["aria-label", "name"];

/**
 * `step` made more specific with the element's own name, when it has a plain one; the step as it is
 * otherwise. Names with quotes, brackets or other characters a selector would need escaped are not
 * used.
 */
export function namedStep(step: string, element: ElementLike): string {
  for (const attribute of NAMING_ATTRIBUTES) {
    const value = element.getAttribute(attribute);
    if (value !== null && /^[A-Za-z0-9][\w .,:-]{0,59}$/.test(value)) {
      return `${step}[${attribute}="${value}"]`;
    }
  }
  return step;
}

/**
 * True when `path` selects `element` and only it.
 */
function isUnique(path: string, element: ElementLike, scope: SelectorScope): boolean {
  const found = scope.matches(path);
  return found.length === 1 && found[0] === element;
}

/**
 * The selector path of `element`: steps joined by ` > `, from the nearest ancestor that makes it
 * unique down to the element. A path that is never unique within the step limit is the full chain
 * to the limit, still a useful pointer. The path never exceeds `FEEDBACK_LIMITS.selector`.
 */
export function selectorPath(element: ElementLike, scope: SelectorScope): string {
  const steps: string[] = [];
  let node: ElementLike | null = element;
  while (node !== null && steps.length < MAX_STEPS) {
    const step = stepOf(node, scope);
    steps.unshift(node === element ? namedStep(step, node) : step);
    const path = steps.join(" > ");
    if (isUnique(path, element, scope)) return path.slice(-FEEDBACK_LIMITS.selector);
    node = node.parentElement;
  }
  return steps.join(" > ").slice(-FEEDBACK_LIMITS.selector);
}
