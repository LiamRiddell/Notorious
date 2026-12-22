/**
 * @module
 * Changes one design token in the built Storybook and checks that every panel and button of
 * every app screen visibly changes, in light and dark, with Playwright (the 0.7.0 goal in
 * docs/releases.md, issues #243 and #1208). A panel is a box drawn on its own (a fill that
 * differs from what is behind it, a border or a shadow) and big enough to hold something, except the
 * window's own empty root, which has the window's size; a
 * button is any `button` or `role="button"` except text renamed in place (a heading's, or the
 * kit's InlineText), which is drawn as text with no box of its own. "Visibly changes" means its box, or a box or a drawn style
 * inside it, is different after the change. Every panel and button that stays the same is
 * listed and the script stops with code 1. `deno task storybook:tokens` builds Storybook and
 * runs it with the token the goal names; `--token` and `--value` try another.
 */
import { STORY_THEMES, type StoryTheme } from "../configuration/theme.ts";
import { serveFolder } from "./staticServer.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";
import { fallbackWhenTimedOut, launchBrowser, type PlaywrightPage } from "./storybookPackages.ts";
import { printLine } from "../../tools/printing.ts";
import { ArgumentError, NotFoundError } from "../../packages/validation/errors.ts";

/**
 * The token changed by default, and what it becomes: the base spacing step.
 */
export const DEFAULT_CHANGE = Object.freeze({
  token: "--space-unit",
  value: "7px",
});

/**
 * The base spacing step's token: the kit's space scale and control sizes are its multiples
 * (ADR-0029), defined in its own tokens since kit 14.
 */
export const SPACE_UNIT = "--space-unit";

/**
 * The stories checked: the app's screens.
 */
export const CHECKED_STORIES = "app-screens--";

/**
 * Where the built Storybook is.
 */
const BUILD = new URL("../../dist/storybook/static/", import.meta.url);

/**
 * The window every story is drawn at.
 */
const VIEWPORT = Object.freeze({ width: 1280, height: 800 });

/**
 * A token name the check accepts: a custom property of plain letters, digits and dashes.
 */
const TOKEN_NAME = /^--[a-z][a-z0-9-]{0,63}$/;

/**
 * A token value the check accepts: no characters that could end the rule it is written into.
 */
const TOKEN_VALUE = /^[^;{}<>\\]{1,200}$/;

/**
 * A script for the page that marks every panel and button with an index and answers each
 * one's look: its box and the boxes and drawn styles inside it.
 */
export const MEASURE = `(() => {
  const DRAWN = ["font-family", "color", "background-color", "border-top-color",
    "border-top-width", "border-top-left-radius", "padding-top", "padding-left", "box-shadow"];
  const visible = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  };
  const filled = (element) => {
    const style = getComputedStyle(element);
    const fill = style.backgroundColor;
    const behind = element.parentElement ? getComputedStyle(element.parentElement).backgroundColor : "";
    const ownFill = fill !== "rgba(0, 0, 0, 0)" && fill !== "transparent" && fill !== behind;
    const border = parseFloat(style.borderTopWidth) > 0 && style.borderTopColor !== "rgba(0, 0, 0, 0)";
    return ownFill || border || style.boxShadow !== "none";
  };
  // A heading that renames on click is drawn as the heading's text, not as a button, and so
  // is any text renamed in place (the kit's InlineText, a Tab stop with no box of its own).
  const isButton = (element) => element.matches('button, [role="button"]') &&
    !element.matches('[role="checkbox"], [role="switch"], [role="radio"], [role="tab"]') &&
    !element.matches(":is(h1, h2, h3) *, .nui-inline-text");
  // The window's own root, filling the whole window with nothing in it, is the page's ground and
  // not a panel: its size is the window's, so no token can change it and it has no inside to measure.
  const isEmptyWindowRoot = (element, box) => element.children.length === 0 &&
    box.width >= innerWidth && box.height >= innerHeight;
  const isPanel = (element) => {
    const box = element.getBoundingClientRect();
    return !isButton(element) && box.width * box.height >= 2000 && !isEmptyWindowRoot(element, box) &&
      filled(element);
  };
  const look = (element) => {
    const parts = [];
    // Boxes are measured from the element's own corner, so being pushed along by its
    // neighbors never counts as the element itself changing.
    const corner = element.getBoundingClientRect();
    for (const node of [element, ...element.querySelectorAll("*")].slice(0, 300)) {
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      parts.push([box.x - corner.x, box.y - corner.y, box.width, box.height]
        .map((value) => Math.round(value * 2) / 2).join(","));
      // A font is only seen where the node holds text of its own.
      const text = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim() !== "");
      for (const name of DRAWN) {
        if (name !== "font-family" || text) parts.push(style.getPropertyValue(name));
      }
    }
    return parts.join("|");
  };
  const targets = [...document.querySelectorAll("body *")].filter((element) =>
    !element.closest("[data-token-check-skip]") && visible(element) &&
    (isButton(element) || isPanel(element))
  );
  return targets.map((element, index) => {
    element.setAttribute("data-token-check", String(index));
    const name = (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
    return {
      kind: isButton(element) ? "button" : "panel",
      name: name.slice(0, 60) || element.className.toString().slice(0, 60),
      look: look(element),
    };
  });
})()`;

/**
 * A script for the page that answers the look of each element marked before.
 */
export const REMEASURE = MEASURE.replace(
  `const targets = [...document.querySelectorAll("body *")].filter((element) =>
    !element.closest("[data-token-check-skip]") && visible(element) &&
    (isButton(element) || isPanel(element))
  );`,
  `const targets = [...document.querySelectorAll("[data-token-check]")]
    .sort((first, second) => Number(first.getAttribute("data-token-check")) -
      Number(second.getAttribute("data-token-check")));`,
);

/**
 * An expression for the page that answers a rule writing every measure the kit defines as a
 * multiple of the base spacing step (a space step, a control size, the menu row and padding, a
 * flyout or dialog padding) as that many units again, read before the step changes.
 *
 * The app page also writes each token as a plain length, which beats the kit's expression, so a new
 * unit alone moves none of them. The multiples are found in the page's own style sheets, where the
 * kit declares `calc(var(--space-unit) * n)`, so a token the kit derives from the unit follows it
 * and one the kit fixes in pixels (a width, a radius) does not. The space and control names are
 * also rewritten from their plain length, as the kit's tables list them.
 */
export const SCALE_FOLLOWS_UNIT = `(() => {
    const root = getComputedStyle(document.documentElement);
    const unit = parseFloat(root.getPropertyValue("--space-unit")) || 4;
    const multiples = new Map();
    const multiple = /^calc\\(var\\(--space-unit\\) \\* (-?[0-9.]+)\\)$/;
    const read = (rules) => {
      for (const rule of rules) {
        if (rule.cssRules && !rule.style) read(rule.cssRules);
        for (const name of rule.style ?? []) {
          if (!name.startsWith("--") || name === "--space-unit") continue;
          const found = multiple.exec(rule.style.getPropertyValue(name).trim());
          if (found) multiples.set(name, found[1]);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try { read(sheet.cssRules); } catch (error) { if (error.name !== "SecurityError") throw error; }
    }
    for (const name of [...root]) {
      const length = parseFloat(root.getPropertyValue(name));
      if (/^--(space|control)-/.test(name) && name !== "--space-unit" && Number.isFinite(length)) {
        multiples.set(name, String(length / unit));
      }
    }
    const lines = [...multiples].map(([name, count]) =>
      name + ": calc(var(--space-unit) * " + count + ") !important;");
    return ":root, [data-theme] { " + lines.join(" ") + " }";
  })()`;

/**
 * A script for the page that sets one token everywhere it is defined.
 */
export function changeScript(token: string, value: string): string {
  if (!TOKEN_NAME.test(token)) {
    throw new ArgumentError({ message: `"${token}" is not a token name` });
  }
  if (!TOKEN_VALUE.test(value)) {
    throw new ArgumentError({
      message: `"${value}" is not a token value the check takes`,
    });
  }
  const rule = JSON.stringify(
    `:root, [data-theme] { ${token}: ${value} !important; }`,
  );
  // The app page also writes each step of the scale as a plain length (`--space-4: 16px`), which
  // beats the kit's multiples of the unit, so a new unit alone moves none of them. Changing the
  // unit therefore also writes each such length again as its multiple of the unit.
  const rederive = token === SPACE_UNIT ? SCALE_FOLLOWS_UNIT : "";
  return `(async () => {
    const style = document.createElement("style");
    style.textContent = ${rule} + (${rederive || '""'});
    document.head.append(style);
    await document.fonts.ready;
    const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await frames();
    // A sliding thumb moves to its new size with a transition once the page has measured it, so
    // what the change did is read after the transitions end (and never later than two seconds).
    const running = document.getAnimations().filter((animation) =>
      animation.effect?.getTiming().iterations !== Infinity
    ).map((animation) => animation.finished.catch(() => null));
    await Promise.race([Promise.all(running), new Promise((resolve) => setTimeout(resolve, 2000))]);
    await frames();
  })()`;
}

/**
 * A panel or button as measured: what it is, its name and its look.
 */
export interface Measured {
  readonly kind: "panel" | "button";
  readonly name: string;
  readonly look: string;
}

/**
 * One story in one theme: how many panels and buttons it has, and those that did not change.
 */
export interface TokenReport {
  readonly story: string;
  readonly theme: StoryTheme;
  readonly checked: number;
  readonly unchanged: readonly Measured[];
  readonly failure: string | null;
}

/**
 * The panels and buttons whose look is the same before and after; elements gone after the
 * change count as changed.
 */
export function unchangedOf(
  before: readonly Measured[],
  after: readonly Measured[],
): Measured[] {
  return before.filter((element, index) => after[index]?.look === element.look);
}

/**
 * Measures one story, changes the token, and measures it again.
 */
async function checkStory(
  page: PlaywrightPage,
  url: string,
  where: { readonly story: string; readonly theme: StoryTheme },
  change: { readonly token: string; readonly value: string },
): Promise<TokenReport> {
  const phase = await openStory(page, url).catch((error: unknown) =>
    fallbackWhenTimedOut(error, "timed out")
  );
  if (!storyPassed(phase)) {
    return { ...where, checked: 0, unchanged: [], failure: `story ${phase}` };
  }
  const before = await page.evaluate<Measured[]>(MEASURE);
  await page.evaluate(changeScript(change.token, change.value));
  const after = await page.evaluate<Measured[]>(REMEASURE);
  return {
    ...where,
    checked: before.length,
    unchanged: unchangedOf(before, after),
    failure: null,
  };
}

/**
 * Changes the token in every app screen, in both themes, and answers a report per screen.
 */
export async function checkTokenReach(
  change: { readonly token: string; readonly value: string } = DEFAULT_CHANGE,
  headless = true,
): Promise<TokenReport[]> {
  const index: unknown = JSON.parse(
    await Deno.readTextFile(new URL("index.json", BUILD)),
  );
  const ids = storyIds(index).filter((id) => id.startsWith(CHECKED_STORIES));
  if (ids.length === 0) {
    throw new NotFoundError({
      message: "the Storybook build lists no app screens",
    });
  }
  // One page per theme, reused for every screen, so each is measured in the same state.
  const server = serveFolder(BUILD);
  const browser = await launchBrowser(headless);
  try {
    const reports: TokenReport[] = [];
    for (const theme of STORY_THEMES) {
      const context = await browser.newContext({
        viewport: VIEWPORT,
        colorScheme: theme,
      });
      const page = await context.newPage();
      for (const story of ids) {
        const url = storyUrl(server.url, story, theme);
        reports.push(await checkStory(page, url, { story, theme }, change));
      }
      await context.close();
    }
    return reports;
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * The lines of the report for one screen.
 */
export function tokenLines(report: TokenReport): string[] {
  const where = `${report.story} (${report.theme})`;
  if (report.failure !== null) return [`${where}: FAILS, ${report.failure}`];
  if (report.unchanged.length === 0) {
    return [`${where}: all ${report.checked} change`];
  }
  return [
    `${where}: FAILS, ${report.unchanged.length} of ${report.checked} stay the same`,
    ...report.unchanged.map((element) => `  ${element.kind} "${element.name}"`),
  ];
}

/**
 * The value after a flag on the command line, or undefined.
 */
function flag(name: string): string | undefined {
  const at = Deno.args.indexOf(name);
  return at === -1 ? undefined : Deno.args[at + 1];
}

if (import.meta.main) {
  const change = {
    token: flag("--token") ?? DEFAULT_CHANGE.token,
    value: flag("--value") ?? DEFAULT_CHANGE.value,
  };
  const reports = await checkTokenReach(
    change,
    !Deno.args.includes("--headed"),
  );
  for (const report of reports) {
    for (const line of tokenLines(report)) printLine(line);
  }
  const failed = reports.filter((report) => report.failure !== null || report.unchanged.length > 0);
  printLine(
    `${change.token}: ${reports.length} screens checked, ${failed.length} failed`,
  );
  Deno.exit(failed.length === 0 ? 0 : 1);
}
