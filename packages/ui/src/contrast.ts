/**
 * @module
 * The More contrast policy (design specification 4.20.1, #2964): the one place the page learns
 * whether to draw with more contrast. It is on when the person's More contrast setting is On, or
 * Off and the system asks for more contrast (`prefers-contrast: more`, which the page has always
 * followed). The policy puts `data-more-contrast` on the page's root while it is on, so the kit
 * amendments (`kitContrast.ts`) step the borders, secondary text and focus rings up to their
 * `-more` tokens, and the canvas reads the same mark for its selection lines and grid.
 *
 * ```mermaid
 * flowchart LR
 *   OS["prefers-contrast: more"] --> P["contrastPolicy"]
 *   S["More contrast: Off, On"] --> P
 *   P -->|"data-more-contrast"| CSS["Tokens: border, muted-foreground, ring"]
 *   P -->|"the mark"| C["The scene: 2 px selection, stronger grid"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import type { MotionRoot, SystemMotionQuery } from "./motion.ts";

/**
 * The More contrast setting's choices, the default first: follow the system, or always.
 */
export const MORE_CONTRAST_CHOICES = Object.freeze(["off", "on"] as const);

/**
 * The More contrast setting.
 */
export type MoreContrast = (typeof MORE_CONTRAST_CHOICES)[number];

/**
 * The attribute the root carries while more contrast is in force.
 */
export const MORE_CONTRAST_ATTRIBUTE = "data-more-contrast";

/**
 * Where the policy reads the system and marks the page: both absent on a server or in a worker.
 */
export type ContrastEnvironment = {
  readonly query: SystemMotionQuery | null;
  readonly root: MotionRoot | null;
};

/**
 * Whether more contrast is in force and who wants to know when that changes.
 */
export class ContrastPolicy {
  readonly #environment: ContrastEnvironment;
  readonly #listeners = new Set<() => void>();
  #choice: MoreContrast = "off";
  #more: boolean;

  /**
   * A policy over `environment`, following the system until a setting is chosen.
   */
  constructor(environment: ContrastEnvironment) {
    this.#environment = environment;
    this.#more = environment.query?.matches === true;
    environment.query?.addEventListener("change", () => this.#update());
    environment.root?.toggleAttribute(MORE_CONTRAST_ATTRIBUTE, this.#more);
  }

  /**
   * True when more contrast is in force: the setting is On, or the system asks for it.
   */
  more(): boolean {
    return this.#more;
  }

  /**
   * The More contrast setting in force.
   */
  choice(): MoreContrast {
    return this.#choice;
  }

  /**
   * Takes the person's More contrast setting, refusing anything that is not one of its choices.
   */
  choose(choice: unknown): void {
    if (!isMoreContrast(choice)) {
      throw new ArgumentError({ message: "More contrast is off or on", part: "page" });
    }
    this.#choice = choice;
    this.#update();
  }

  /**
   * Calls `listener` whenever the answer changes; returns what stops it.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Works the answer out again; marks the root and tells every listener when it changed.
   */
  #update(): void {
    const more = this.#choice === "on" || this.#environment.query?.matches === true;
    if (more === this.#more) return;
    this.#more = more;
    this.#environment.root?.toggleAttribute(MORE_CONTRAST_ATTRIBUTE, more);
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * True when `value` is one of the More contrast setting's choices.
 */
export function isMoreContrast(value: unknown): value is MoreContrast {
  return MORE_CONTRAST_CHOICES.some((choice) => choice === value);
}

/**
 * The page's own environment: the system's query and the document's root, where there are any.
 */
export function pageContrastEnvironment(): ContrastEnvironment {
  const query = typeof globalThis.matchMedia === "function"
    ? globalThis.matchMedia("(prefers-contrast: more)")
    : null;
  const root = typeof document === "undefined" ? null : document.documentElement;
  return { query, root };
}

/**
 * The page's one contrast policy.
 */
export const contrastPolicy: ContrastPolicy = new ContrastPolicy(pageContrastEnvironment());
