/**
 * @module
 * What a control draws under the real pointer on the real page (#4181, ADR-0692): its fill and its
 * scale at rest, with the pointer over it and with the button held, and the type of a dialog's
 * footer labels. `deno task board:check` reads them on the demo vault's sprint board, and the
 * `@window` scenarios of `e2e/scenarios/ui-framework/` on a board of their own.
 *
 * Nothing here sets `data-hovered` or `data-key-press`: a rule that only answers those marks is
 * one a person never sees.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import type { MediaPage } from "../launchMedia/playwrightLoader.ts";
import { wait } from "../launchMedia/shotKit.ts";

/**
 * The controls read, one of each kind the scenarios name.
 */
export const CONTROLS = ["tool flyout row", "select trigger", "menu row", "sidebar row"] as const;

/**
 * One of the controls.
 */
export type ControlName = (typeof CONTROLS)[number];

/**
 * What a control draws at one moment. `open` is true once a list the control opens is out, so a
 * list that opened on the press is not read as the control's own pressed state.
 */
export interface ControlLook {
  readonly fill: string;
  readonly scale: string;
  readonly open: boolean;
}

/**
 * Where a control is: which of the elements matching `selector` it is.
 */
export interface ControlPlace {
  readonly selector: string;
  readonly index: number;
}

/**
 * The type a label is set in.
 */
export interface LabelType {
  readonly label: string;
  readonly type: string;
}

/**
 * How long a control is given to appear, in milliseconds.
 */
const SHOWN_MS = 15_000;

/**
 * How far apart two readings are taken to see whether a fade is over, in milliseconds.
 */
const SETTLE_MS = 50;

/**
 * A corner of the board with no control in it, where the pointer waits.
 */
const AWAY = { x: 700, y: 640 };

/**
 * The control each name means, leaving out the current row, whose fill is its own.
 */
const SELECTORS: Readonly<Record<ControlName, string>> = {
  "tool flyout row": ".nui-tool-flyout__row:not([data-current='true'])",
  "select trigger": ".nui-dialog [role='combobox']",
  "menu row": ".nui-menu__item:not([data-highlighted='true'])",
  "sidebar row": ".nui-sidebar-item:not([data-active='true'])",
};

/**
 * Presses the button called `name`.
 */
async function pressButton(page: MediaPage, name: string): Promise<void> {
  await page.getByRole("button", { name, exact: true }).first().click({ timeout: SHOWN_MS });
}

/**
 * Opens the export dialog from the Board menu, on the Markdown format.
 */
export async function opensExportDialog(page: MediaPage): Promise<void> {
  await pressButton(page, "Board menu");
  for (const name of ["Board", "Export as", /^Markdown/]) {
    const row = page.getByRole("menuitem", { name, exact: typeof name === "string" });
    await row.click({ timeout: SHOWN_MS });
  }
  await page.getByRole("combobox").waitFor({ state: "visible", timeout: SHOWN_MS });
}

/**
 * How each control is brought on screen, as a person does it.
 */
const REACHES: Readonly<Record<ControlName, (page: MediaPage) => Promise<void>>> = {
  // The slot is named after the shape last picked, on any board, so its tool finds it instead.
  "tool flyout row": (page) =>
    page.locator('[data-tool-rail] button[data-tool="shape"]').click({ timeout: SHOWN_MS }),
  "select trigger": opensExportDialog,
  "menu row": (page) => pressButton(page, "Board menu"),
  "sidebar row": async (page) => {
    const shown = await page.evaluate<boolean>(
      "[...document.querySelectorAll('.nui-sidebar-item')].some((row) => row.checkVisibility())",
    );
    if (!shown) await pressButton(page, "Navigation");
  },
};

/**
 * Brings the control called `name` on screen with the pointer away from it, and answers where it
 * is. A control that does not come is an error, never one left out.
 */
export async function reachControl(page: MediaPage, name: ControlName): Promise<ControlPlace> {
  const selector = SELECTORS[name];
  await REACHES[name](page);
  await page.mouse.move(AWAY.x, AWAY.y);
  await page.waitForFunction(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].some((each) => ` +
      "each.checkVisibility())",
    undefined,
    { timeout: SHOWN_MS },
  );
  // Its place is counted among all of its kind, since a row under the pointer changes its marks.
  const base = selector.replace(/:not\(.*$/, "");
  const index = await page.evaluate<number>(
    `[...document.querySelectorAll(${JSON.stringify(base)})].findIndex((each) => ` +
      `each.matches(${JSON.stringify(selector)}) && each.checkVisibility())`,
  );
  const place = { selector: base, index };
  await settledLook(page, place);
  return place;
}

/**
 * The script that finds the control at `place`.
 */
function elementAt({ selector, index }: ControlPlace): string {
  return `document.querySelectorAll(${JSON.stringify(selector)})[${index}]`;
}

/**
 * What the control at `place` draws once two readings in a row agree with no fade running. The first
 * reading waits too, since a fade starts a frame after the pointer moves and the page is still at
 * the old look until then.
 */
export async function settledLook(page: MediaPage, place: ControlPlace): Promise<ControlLook> {
  const read = `(() => { const each = ${elementAt(place)}; ` +
    "if (!each || each.getAnimations().some((one) => one.playState === 'running')) return ''; " +
    "const style = getComputedStyle(each); return JSON.stringify([style.backgroundColor, " +
    "style.scale, each.dataset.state === 'open']); })()";
  let last = "";
  await wait(2 * SETTLE_MS);
  for (let waited = 0; waited < SHOWN_MS; waited += SETTLE_MS) {
    const now = await page.evaluate<string>(read);
    if (now !== "" && now === last) {
      const [fill, scale, open]: unknown[] = JSON.parse(now);
      return { fill: String(fill), scale: String(scale), open: open === true };
    }
    last = now;
    await wait(SETTLE_MS);
  }
  throw new InvalidOperationError({
    message: `${place.selector} was not on the page, or never stopped changing`,
  });
}

/**
 * Moves the pointer to the middle of the control at `place`.
 */
export async function pointAt(page: MediaPage, place: ControlPlace): Promise<void> {
  const [x, y]: unknown[] = JSON.parse(
    await page.evaluate<string>(
      `(() => { const box = ${elementAt(place)}.getBoundingClientRect(); ` +
        "return JSON.stringify([box.x + box.width / 2, box.y + box.height / 2]); })()",
    ),
  );
  await page.mouse.move(Number(x), Number(y), { steps: 4 });
}

/**
 * Lets the held button go away from the control, so nothing is chosen.
 */
export async function letGoAway(page: MediaPage): Promise<void> {
  await page.mouse.move(AWAY.x, AWAY.y);
  await page.mouse.up();
}

/**
 * What is wrong with a control's look under the pointer, or null when its fill changed.
 */
export function hoverFault(rest: ControlLook, hover: ControlLook): string | null {
  return hover.fill === rest.fill ? `its fill stays ${rest.fill} under the pointer` : null;
}

/**
 * What is wrong with a control's look while it is held, or null when its fill or its scale changed
 * again. A list already open proves nothing about the press, so it is a fault too.
 */
export function heldFault(hover: ControlLook, held: ControlLook): string | null {
  if (held.open) return "its list opened before the button was let go";
  if (held.fill !== hover.fill || held.scale !== hover.scale) return null;
  return `its fill stays ${hover.fill} and its scale ${hover.scale} while it is held`;
}

/**
 * The labels of the open dialog's footer buttons, with the size, line height and weight of each.
 */
export async function footerLabels(page: MediaPage): Promise<LabelType[]> {
  const found: unknown = JSON.parse(
    await page.evaluate<string>(
      "JSON.stringify([...document.querySelectorAll('.nui-dialog__footer .nui-button')]" +
        ".map((each) => { const style = getComputedStyle(each); return [each.textContent ?? '', " +
        "[style.fontSize, style.lineHeight, style.fontWeight].join(' ')]; }))",
    ),
  );
  return (Array.isArray(found) ? found : []).map(([label, type]: unknown[]) => ({
    label: String(label),
    type: String(type),
  }));
}

/**
 * What is wrong with a footer's labels, or null when there are two or more, all of one type.
 */
export function footerFault(labels: readonly LabelType[]): string | null {
  if (labels.length < 2) return `the footer has ${labels.length} buttons, not two`;
  if (new Set(labels.map(({ type }) => type)).size === 1) return null;
  return labels.map(({ label, type }) => `${label} is ${type}`).join(", ");
}

/**
 * Reads every control in the light theme, then the dark, and answers what is wrong, one line for
 * each fault.
 */
export async function controlFaults(page: MediaPage): Promise<string[]> {
  const faults: string[] = [];
  for (const theme of ["light", "dark"]) {
    await page.evaluate(`document.documentElement.setAttribute("data-theme", "${theme}")`);
    for (const name of CONTROLS) {
      const place = await reachControl(page, name);
      const rest = await settledLook(page, place);
      await pointAt(page, place);
      const hover = await settledLook(page, place);
      await page.mouse.down();
      const held = await settledLook(page, place);
      await letGoAway(page);
      for (const fault of [hoverFault(rest, hover), heldFault(hover, held)]) {
        if (fault !== null) faults.push(`${name}, ${theme}: ${fault}`);
      }
      // Menus, flyouts and dialogs close one layer at a time.
      for (let layer = 0; layer < 3; layer++) await page.keyboard.press("Escape");
      await wait(300);
    }
  }
  return faults;
}
