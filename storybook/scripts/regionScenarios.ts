/**
 * @module
 * The states of the window the keyboard tour goes round (#1731, #2993): one that draws the title
 * bar, the rail, who is here, the board and the canvas controls from page load, and one for each
 * region that appears only with a state (a selection's toolbar, a docked panel, the cursor chat, a
 * toast). Each names the built story that draws it, the keys that bring the state on, and the
 * regions it must draw. Written out here and not read back from the code under test, so a region
 * that stops being drawn fails the tour.
 */

/**
 * One state of the window to tour.
 */
export interface RegionScenario {
  /**
   * What the state is called in the tour's report.
   */
  readonly name: string;
  /**
   * The built story that draws the state.
   */
  readonly story: string;
  /**
   * Whether the tour starts from page load, over the skip links to the title bar (the window's
   * entry), or with the keyboard already in the window.
   */
  readonly entry: boolean;
  /**
   * The keys pressed once the story is ready to bring the state on, as a person would.
   */
  readonly prepare: readonly string[];
  /**
   * A selector that must be drawn once the keys are pressed, or an empty text for none.
   */
  readonly ready: string;
  /**
   * The regions the state must draw.
   */
  readonly required: readonly string[];
  /**
   * Whether Tab and Shift+Tab also walk the state from page load (#2994).
   */
  readonly walks: boolean;
}

/**
 * The skip links by name in their order.
 */
export const SKIP_LINKS = Object.freeze([
  "Skip to the board",
  "Skip to first block",
  "Keyboard shortcuts",
]);

/**
 * The regions whose first stop names itself, so the live region does not repeat them.
 */
export const SELF_NAMED = Object.freeze(["board"]);

/**
 * The window's states, the entry first.
 */
export const SCENARIOS: readonly RegionScenario[] = Object.freeze([
  {
    name: "entry",
    story: "board-chrome--at-rest",
    entry: true,
    prepare: [],
    ready: "",
    required: ["title", "tools", "people", "board", "view"],
    walks: true,
  },
  {
    name: "toolbar",
    story: "board-chrome--at-rest",
    entry: false,
    // Tab on the board's stop steps to the first block and selects it, which draws its toolbar.
    prepare: ["F6", "Tab"],
    ready: '[data-region="toolbar"][data-visible="true"]',
    required: ["board", "toolbar"],
    walks: false,
  },
  {
    name: "panel",
    story: "board-docked-panels--presses-reach-the-board-with-a-panel",
    entry: false,
    prepare: ["F6"],
    ready: '[data-region="panel"]',
    required: ["board", "panel"],
    walks: true,
  },
  {
    name: "chat",
    story: "board-chrome--at-rest",
    entry: false,
    prepare: ["/"],
    ready: "[data-chat-input]",
    required: ["board", "chat"],
    walks: false,
  },
  {
    name: "chat after F6",
    story: "board-chrome--at-rest",
    entry: false,
    prepare: ["F6", "/"],
    ready: "[data-chat-input]",
    required: ["board", "chat"],
    walks: false,
  },
  {
    name: "toasts",
    story: "board-chrome--toast-over-the-board",
    entry: false,
    prepare: ["F6"],
    ready: '[data-region="toasts"] [data-toast-slot]',
    required: ["board", "toasts"],
    walks: true,
  },
]);

/**
 * The regions of the ring no state draws, each with the reason, so a region that is neither toured
 * nor excused fails the tour. Every region has a state now, so none is excused.
 */
export const NOT_DRAWN: Readonly<Record<string, string>> = Object.freeze({});

/**
 * The regions the states draw between them.
 */
export function touredRegions(): string[] {
  return [...new Set(SCENARIOS.flatMap((scenario) => scenario.required))];
}
