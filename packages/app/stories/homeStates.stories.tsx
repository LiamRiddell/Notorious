/**
 * @module
 * Home's states (#3461, design specification 4.2.4, checks 3 and 4): the start card, the grid card
 * and the list row each at Rest, Hover, Pressed and Focus, the view swap under reduced motion, a
 * menu opened by the mouse with no ring and one opened by Shift+F10 with the first row ringed, the
 * list's Up and Down keys, and the star of a starred board the same amber in the card and the row.
 * Hover is the kit's own `:hover` rule, found in the page's style sheets and matched against the
 * part, since a story cannot hold a real pointer; Pressed holds the part down as a held Enter does
 * (`data-key-press`). Every story runs in both themes.
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

const BOARDS: readonly TreeEntry[] = ["Itinerary", "Packing list", "Budget", "Visa"].map((
  name,
  at,
) => ({
  id: `b${at}@1`,
  kind: "board" as const,
  name,
  parent: PROJECT.id,
  index: at,
  documentId: `01JB8Q50000000000000${String(at).padStart(6, "0")}`,
  starred: at === 1,
}));

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VZT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [PROJECT, ...BOARDS],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

const meta: StoryMeta<Record<string, never>> = {
  title: "App/HomeStates",
  render: () => (
    <div style={{ width: 1100, height: 720 }}>
      <VaultHome
        app={APP}
        actions={{
          createProject: () => Promise.resolve(null),
          createBoard: async () => {},
          rename: async () => {},
          remove: () => Promise.resolve(null),
          restore: async () => {},
          openBoard: () => {},
          closeVault: () => {},
          openBoardInWindow: () => Promise.resolve(),
          copyBoardLink: () => Promise.resolve("notorious://boards/x"),
          homeChoice: (_command, input) =>
            Promise.resolve({
              view: input["view"] === "list" ? "list" : "grid",
              sort: "name",
              starredOnly: false,
            }),
        }}
      />
    </div>
  ),
  args: {},
};

export default meta;

type Play = (context: PlayContext<Record<string, never>>) => Promise<void>;

/**
 * Which part a story is about.
 */
type Part = "start" | "card" | "row";

/**
 * Presses the `view` choice (Grid or List) unless it is the one shown, and waits for its boards.
 * The kept choice outlives a story in the same page, so every story starts by setting its own.
 */
async function showView(root: HTMLElement, view: "Grid" | "List"): Promise<void> {
  const listed = () => root.querySelector("[data-home-list-header]") !== null;
  await waitUntil(() => root.querySelector("[data-entry]") !== null, "the boards");
  if (listed() === (view === "List")) return;
  const choice = [...root.querySelectorAll<HTMLElement>("button, [role='radio']")].find((one) =>
    one.getAttribute("aria-label") === view || one.textContent?.trim() === view
  );
  expectTrue(choice !== undefined, `the ${view} choice`);
  choice?.click();
  await waitUntil(() => listed() === (view === "List"), `the ${view}'s boards`);
}

/**
 * Presses the List choice and waits for the rows.
 */
function showList(root: HTMLElement): Promise<void> {
  return showView(root, "List");
}

/**
 * The card drawn for the board `id`: the element marked with the entry may be the card or hold it.
 */
function cardOf(root: HTMLElement, id: string): HTMLElement {
  const holder = root.querySelector<HTMLElement>(`[data-entry="${id}"]`);
  expectTrue(holder instanceof HTMLElement, `the entry ${id}`);
  const scope = holder ?? root;
  return scope.closest<HTMLElement>(".nui-board-card") ??
    scope.querySelector<HTMLElement>(".nui-board-card") ?? scope;
}

/**
 * The part's surface (what is drawn: the card or the row) and its control (what takes the keys).
 */
function partOf(root: HTMLElement, part: Part): { surface: HTMLElement; control: HTMLElement } {
  const holder = part === "start"
    ? root.querySelector<HTMLElement>("[data-start-row] [role='listitem']")
    : root.querySelector<HTMLElement>(`[data-entry="b0@1"]`);
  expectTrue(holder instanceof HTMLElement, `the ${part}`);
  const scope = holder ?? root;
  const surface = part === "row"
    ? scope.querySelector<HTMLElement>(".nui-list-row") ?? scope
    : part === "card"
    ? cardOf(root, "b0@1")
    : scope.querySelector<HTMLElement>(".nui-board-card") ?? scope;
  const control = surface.querySelector<HTMLElement>(".nui-board-card__link, .nui-list-row__hit") ??
    scope.querySelector<HTMLElement>("button, a") ?? scope;
  return { surface, control };
}

/**
 * What the part's surface looks like, as one string that changes when its fill, edge, shadow,
 * scale or ring does.
 */
function lookOf(surface: HTMLElement, control: HTMLElement): string {
  const read = (element: HTMLElement, pseudo?: string) => {
    const style = getComputedStyle(element, pseudo);
    return [
      style.backgroundColor,
      style.borderTopColor,
      style.boxShadow,
      style.scale,
      style.outlineStyle,
    ].join("|");
  };
  return [read(surface), read(control), read(control, "::after")].join("||");
}

/**
 * The kit's `:hover` rule that applies to `element`: a rule of the page's style sheets whose
 * selector, with `:hover` taken out, the element matches.
 */
function hoverRuleFor(element: HTMLElement): CSSStyleRule | null {
  for (const sheet of element.ownerDocument.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch (failure) {
      if (!(failure instanceof DOMException)) throw failure;
      continue;
    }
    const found = hoverRuleIn(rules, element);
    if (found !== null) return found;
  }
  return null;
}

/**
 * The hover rule among `rules`, looking inside layers, media and supports blocks, that applies to
 * `element`.
 */
function hoverRuleIn(rules: CSSRuleList, element: HTMLElement): CSSStyleRule | null {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      if (appliesOnHover(rule, element)) return rule;
    } else if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) {
      const inside = hoverRuleIn(rule.cssRules, element);
      if (inside !== null) return inside;
    }
  }
  return null;
}

/**
 * Whether `rule` is a `:hover` rule that changes something and that `element` (or the part it is
 * in) matches once `:hover` is taken out of its selector.
 */
function appliesOnHover(rule: CSSStyleRule, element: HTMLElement): boolean {
  if (!rule.selectorText.includes(":hover") || rule.style.length === 0) return false;
  for (const selector of rule.selectorText.split(",")) {
    const rest = selector.replaceAll(":hover", "").trim();
    if (rest === "" || rest.endsWith(" ")) continue;
    try {
      if (element.matches(rest) || element.closest(rest) !== null) return true;
    } catch (failure) {
      // A selector the page cannot match (a pseudo element, say) is not a hover rule for this part.
      if (!(failure instanceof DOMException) || failure.name !== "SyntaxError") throw failure;
    }
  }
  return false;
}

/**
 * A story that draws `part` (the list's rows first when it is a row), then plays `check`.
 */
function story(
  name: string,
  part: Part,
  check: (surface: HTMLElement, control: HTMLElement) => Promise<void> | void,
): Story<Record<string, never>> {
  const play: Play = async (context) => {
    const root = context.canvasElement;
    await showView(root, part === "row" ? "List" : "Grid");
    // The first draw settles: skeletons give way to cards.
    await waitUntil(() => root.querySelector("[data-entry]") !== null, "the boards");
    const { surface, control } = partOf(root, part);
    await check(surface, control);
  };
  return { name, play };
}

const rest = (surface: HTMLElement) => {
  expectTrue(surface.getBoundingClientRect().width > 0, "the part is drawn at rest");
};

const hover = (surface: HTMLElement, control: HTMLElement) => {
  const rule = hoverRuleFor(control) ?? hoverRuleFor(surface);
  expectTrue(rule !== null, "the kit has a hover rule for this part");
  expectTrue((rule?.style.length ?? 0) > 0, "and it changes something");
};

const pressed = async (surface: HTMLElement, control: HTMLElement) => {
  const before = lookOf(surface, control);
  control.setAttribute("data-key-press", "true");
  surface.setAttribute("data-key-press", "true");
  try {
    await waitUntil(() => lookOf(surface, control) !== before, "the part looks pressed");
  } finally {
    control.removeAttribute("data-key-press");
    surface.removeAttribute("data-key-press");
  }
};

const focused = async (surface: HTMLElement, control: HTMLElement) => {
  control.focus({ focusVisible: true });
  expectTrue(control.matches(":focus-visible"), "the keyboard's focus is a visible one");
  const drawn = () => {
    const after = getComputedStyle(control, "::after");
    const own = getComputedStyle(control);
    return after.boxShadow !== "none" || after.outlineStyle !== "none" ||
      own.boxShadow !== "none" || own.outlineStyle !== "none" ||
      getComputedStyle(surface).boxShadow !== "none";
  };
  await waitUntil(drawn, "a ring is drawn round the part");
  control.blur();
};

export const StartCardRest = story("A start card at rest", "start", rest);
export const StartCardHover = story(
  "A start card under the pointer has a hover rule",
  "start",
  hover,
);
export const StartCardPressed = story("A start card pressed changes its look", "start", pressed);
export const StartCardFocus = story(
  "A start card takes the focus ring from the keyboard",
  "start",
  focused,
);
export const GridCardRest = story("A board card at rest", "card", rest);
export const GridCardHover = story(
  "A board card under the pointer has a hover rule",
  "card",
  hover,
);
export const GridCardPressed = story("A board card pressed changes its look", "card", pressed);
export const GridCardFocus = story(
  "A board card takes the focus ring from the keyboard",
  "card",
  focused,
);
export const ListRowRest = story("A list row at rest", "row", rest);
export const ListRowHover = story("A list row under the pointer has a hover rule", "row", hover);
export const ListRowPressed = story("A list row pressed changes its look", "row", pressed);
export const ListRowFocus = story(
  "A list row takes the focus ring from the keyboard",
  "row",
  focused,
);

/**
 * The swap to the list under reduced motion: the rows are drawn at once, with no fade.
 */
export const SwapReducedMotion: Story<Record<string, never>> = {
  name: "Grid and List swap at once under reduced motion",
  play: async (context) => {
    const root = context.canvasElement;
    const page = root.ownerDocument.documentElement;
    await showView(root, "Grid");
    page.setAttribute("data-reduced-motion", "");
    try {
      await showList(root);
      // Under reduced motion the page may not mark the swap at all; if it does, nothing fades.
      const swapped = root.querySelector<HTMLElement>("[data-home-swap]");
      expectEqual(
        swapped === null ? "none" : getComputedStyle(swapped).animationName,
        "none",
        "no fade runs",
      );
      expectTrue(root.querySelector("[data-entry]") !== null, "the rows are drawn at once");
    } finally {
      page.removeAttribute("data-reduced-motion");
    }
  },
};

/**
 * The star of a starred board is the same amber glyph in the card and in the row.
 */
export const StarMatches: Story<Record<string, never>> = {
  name: "A starred board's star is the same amber in the card and the row",
  play: async (context) => {
    const root = context.canvasElement;
    const colorIn = (scope: HTMLElement, selector: string) => {
      const star = scope.querySelector<HTMLElement>(selector);
      expectTrue(star !== null, `a star in ${selector}: ${scope.outerHTML.slice(0, 700)}`);
      return star === null ? "" : getComputedStyle(star).color;
    };
    await showView(root, "Grid");
    const card = colorIn(cardOf(root, "b1@1"), ".nui-board-card__star");
    await showList(root);
    await waitUntil(
      () => root.querySelector(`[data-entry="b1@1"] .nui-list-row__title svg`) !== null,
      "the row's star",
    );
    const row = root.querySelector<HTMLElement>(`[data-entry="b1@1"]`) ?? root;
    expectEqual(
      colorIn(row, ".nui-list-row__title svg"),
      card,
      "the row's star is the card's amber",
    );
  },
};

/**
 * A menu opened by Shift+F10 on a board's card rings its first row; the keyboard's focus is the
 * ring, and the highlighted fill is its mark. (A menu opened by the mouse shows no ring: a story
 * cannot send a real press, so that half is held by the kit's menu rule and checked by hand.)
 */
export const MenuRing: Story<Record<string, never>> = {
  name: "A menu opened with Shift+F10 rings the first row",
  play: async (context) => {
    const root = context.canvasElement;
    const page = root.ownerDocument;
    await showView(root, "Grid");
    partOf(root, "card").control.focus({ focusVisible: true });
    (page.activeElement ?? page.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }),
    );
    await waitUntil(() => page.querySelector("[role='menuitem']") !== null, "the menu");
    await waitUntil(() => {
      const first = page.querySelector<HTMLElement>("[role='menuitem']");
      return first?.matches(":focus-visible") === true ||
        first?.getAttribute("data-highlighted") === "true";
    }, "the first row is ringed");
  },
};

/**
 * Down and Up step through the list's rows, End goes to the last one and Home back to the first.
 */
export const ListKeys: Story<Record<string, never>> = {
  name: "Down, Up, End and Home step through the list's rows",
  play: async (context) => {
    const root = context.canvasElement;
    const page = root.ownerDocument;
    await showList(root);
    await waitUntil(() => root.querySelector(`[data-entry="b0@1"]`) !== null, "the rows");
    const entryOn = () => page.activeElement?.closest("[data-entry]")?.getAttribute("data-entry");
    const press = (key: string) =>
      (page.activeElement ?? page.body).dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    root.querySelector<HTMLElement>(`[data-entry="b0@1"] .nui-list-row__hit`)?.focus();
    expectEqual(entryOn(), "b0@1", "on the first row");
    press("ArrowDown");
    await waitUntil(() => entryOn() === "b1@1", "Down is the next row");
    press("ArrowUp");
    await waitUntil(() => entryOn() === "b0@1", "Up is the row before");
    press("End");
    await waitUntil(() => entryOn() === "b3@1", "End is the last row");
    // The list is in its sort order, so its first row is not the first board made: Home goes to
    // the row drawn first, and Up from the second row went to it too.
    const first = root.querySelector("[data-row-key]")?.getAttribute("data-row-key");
    expectEqual(first !== null && first !== undefined, true, "the first row");
    press("Home");
    await waitUntil(() => entryOn() === first, "Home is the first row");
  },
};
