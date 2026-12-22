/**
 * @module
 * The checks of `deno task chat:check`: what a person does in the agent chat on a board, done on the
 * real page with the scripted model of the launch media standing in for a model, and what must be on
 * screen afterwards. Each check opens a fresh demo vault and the board, asks the chat, answers its
 * approval card, and reads the page's own words and state, so a bug that only shows on a board (the
 * chat reaches the core through the board's part host there, and through the window's own port on
 * Home) is found where it happens. A check that fails keeps a picture of the page.
 *
 * ```mermaid
 * flowchart LR
 *   Open["a fresh demo vault, the board, the chat docked"] --> Ask["ask, Allow once"]
 *   Ask --> Press["Undo, Redo, Show or the model menu"]
 *   Press --> Read["read the row's state, the menu, the selection"]
 * ```
 */
import { join } from "@std/path";
import { HERO_BOARD_NAME } from "../launchMedia/demoVault.ts";
import { GROUP_QUESTION, THEMES_QUESTION } from "../launchMedia/mediaScript.ts";
import type { MediaPage } from "../launchMedia/playwrightLoader.ts";
import {
  COMPOSER,
  openBoard,
  type OpenShot,
  openShot,
  prepareChrome,
  press,
  type ShotRun,
  typeSlowly,
  wait,
} from "../launchMedia/shotKit.ts";
import type { CheckName } from "./options.ts";

/**
 * What one check came to: whether it held and, in a sentence, what was seen.
 */
export interface CheckResult {
  readonly name: CheckName;
  readonly ok: boolean;
  readonly detail: string;
}

/**
 * The turn row's own buttons. The board's toolbar has an Undo of its own, so the row's are named by
 * the row (`data-turn-action`), never by their words alone.
 */
const UNDO_BUTTON = "[data-turn-action='undo'] button";
const REDO_BUTTON = "[data-turn-action='redo'] button";

/**
 * How long a check waits for something the page does by itself, in milliseconds.
 */
const WAIT_MS = 25_000;

/**
 * Opens a fresh demo vault and its hero board with the chat docked beside it.
 */
async function openChat(run: ShotRun): Promise<OpenShot> {
  const shot = await openShot(run, { record: false, scale: 1 });
  await openBoard(shot.page, HERO_BOARD_NAME);
  await prepareChrome(shot.page, true);
  return shot;
}

/**
 * Sends `question` from the composer as a person does.
 */
async function ask(page: MediaPage, question: string): Promise<void> {
  await press(page, page.locator(COMPOSER));
  await typeSlowly(page, question);
  await page.keyboard.press("Enter");
}

/**
 * Asks the grouping question, allows the card once and waits for the turn's row with Undo.
 */
export async function groupTheIdeas(page: MediaPage): Promise<void> {
  await ask(page, GROUP_QUESTION);
  const allow = page.getByRole("button", { name: "Allow once", exact: true });
  await allow.waitFor({ state: "visible", timeout: WAIT_MS });
  await press(page, allow);
  await page.locator(UNDO_BUTTON).waitFor({ state: "visible", timeout: WAIT_MS });
}

/**
 * The state the turn row is in (`data-turn-summary`), or an empty word when no row is drawn.
 */
export function rowState(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    "document.querySelector('[data-turn-summary]')?.getAttribute('data-turn-summary') ?? ''",
  );
}

/**
 * Waits until the turn row is in `state`, answering the state it ended in when the time ran out. The
 * page's content policy refuses a script given as text to a wait, so the row is read again each
 * quarter second.
 */
export async function waitForRow(page: MediaPage, state: string): Promise<string> {
  const deadline = Date.now() + WAIT_MS;
  let seen = await rowState(page);
  while (seen !== state && Date.now() < deadline) {
    await wait(250);
    seen = await rowState(page);
  }
  return seen;
}

/**
 * Undo takes the turn back, the row says so and offers Redo, and Redo gives the turn back (#3846).
 */
async function checkUndo(page: MediaPage): Promise<CheckResult> {
  await groupTheIdeas(page);
  // A click waits for the row to stop moving as it comes in, which a glide of the pointer does not.
  await page.locator(UNDO_BUTTON).click();
  const undone = await waitForRow(page, "undone");
  if (undone !== "undone") {
    return { name: "undo", ok: false, detail: `after Undo the row is ${undone || "missing"}` };
  }
  const redo = page.locator(REDO_BUTTON);
  await redo.waitFor({ state: "visible", timeout: WAIT_MS });
  await redo.click();
  const again = await waitForRow(page, "changed");
  return again === "changed"
    ? { name: "undo", ok: true, detail: "Undo read as undone with Redo; Redo gave the turn back" }
    : { name: "undo", ok: false, detail: `after Redo the row is ${again || "missing"}` };
}

/**
 * The two models the scripted server lists, which the model menu must show on a board (#3845).
 */
const SCRIPTED_MODELS = ["scripted-demo", "scripted-demo-fast"] as const;

/**
 * The text of the open model menu, or an empty word when no menu is open.
 */
function menuText(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    "[...document.querySelectorAll('[role=listbox], [role=menu], [role=dialog]')].map((each) => each.textContent ?? '').join(' ')",
  );
}

/**
 * With the chat open on a board the model menu lists the models the core answered (#3845).
 */
async function checkMenu(page: MediaPage): Promise<CheckResult> {
  await press(page, page.getByRole("button", { name: /^Model:/ }));
  const deadline = Date.now() + WAIT_MS;
  let text = await menuText(page);
  while (!SCRIPTED_MODELS.every((model) => text.includes(model)) && Date.now() < deadline) {
    await wait(250);
    text = await menuText(page);
  }
  const missing = SCRIPTED_MODELS.filter((model) => !text.includes(model));
  if (missing.length > 0 || text.includes("lists no models")) {
    const said = text.includes("lists no models") ? "; it says the provider lists no models" : "";
    return {
      name: "menu",
      ok: false,
      detail: `the menu does not list ${missing.join(" and ") || "a model"}${said}`,
    };
  }
  return { name: "menu", ok: true, detail: `the menu lists ${SCRIPTED_MODELS.join(" and ")}` };
}

/**
 * The turn row's own Show, named by the row so a step's Show in the folded steps is not pressed.
 */
const SHOW_BUTTON = "[data-turn-summary] button:has-text('Show')";

/**
 * What the chat says is selected on the board: a chip such as "12 stickies, 3 frames", which the
 * context chips show only while blocks are selected, or an empty word when none is.
 */
function selectionChip(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    "(document.body.innerText.match(/\\b\\d+ (?:stickies|sticky|frames?)(?:, \\d+ (?:stickies|sticky|frames?))*/) ?? [''])[0]",
  );
}

/**
 * Show on a turn selects the blocks the turn made and moved, which the chat's context then names
 * (#3844). The grouping turn adds three frames, which no call's arguments name, and moves twelve
 * stickies in one batch, which names them inside its commands.
 */
async function checkShow(page: MediaPage): Promise<CheckResult> {
  await groupTheIdeas(page);
  await waitForRow(page, "changed");
  const before = await selectionChip(page);
  if (before !== "") {
    return { name: "show", ok: false, detail: `blocks were selected before Show: ${before}` };
  }
  await page.locator(SHOW_BUTTON).click();
  const deadline = Date.now() + WAIT_MS;
  let chip = await selectionChip(page);
  while (chip === "" && Date.now() < deadline) {
    await wait(250);
    chip = await selectionChip(page);
  }
  if (chip === "") {
    return { name: "show", ok: false, detail: "Show selected nothing on the board" };
  }
  const complete = /12 stickies/.test(chip) && /3 frames/.test(chip);
  return complete
    ? { name: "show", ok: true, detail: `Show selected ${chip}` }
    : { name: "show", ok: false, detail: `Show selected ${chip}, not 12 stickies and 3 frames` };
}

/**
 * The chip's label, such as "Model: scripted-demo. Choose another model", or an empty word.
 */
function chipLabel(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    "[...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? '').find((l) => l.startsWith('Model:')) ?? ''",
  );
}

/**
 * Choosing a model in the menu changes the model chip, which reads the app the core answered with
 * (#3852).
 */
async function checkPick(page: MediaPage): Promise<CheckResult> {
  const chosen = SCRIPTED_MODELS[1];
  const first = await chipLabel(page);
  if (first.includes(chosen)) {
    return { name: "pick", ok: false, detail: `the chip already read ${chosen} before the choice` };
  }
  await press(page, page.getByRole("button", { name: /^Model:/ }));
  const option = page.getByRole("option", { name: new RegExp(`^${chosen}, `) }).first();
  await option.waitFor({ state: "visible", timeout: WAIT_MS });
  await option.click();
  const deadline = Date.now() + WAIT_MS;
  let label = await chipLabel(page);
  while (!label.includes(chosen) && Date.now() < deadline) {
    await wait(250);
    label = await chipLabel(page);
  }
  if (!label.includes(chosen)) {
    const detail = `after choosing ${chosen} the chip still reads: ${label}`;
    return { name: "pick", ok: false, detail };
  }
  // The next turn runs on the chosen model: its reply is headed by the agent's name and that model's.
  await ask(page, THEMES_QUESTION);
  const headed = `Board agent\n${chosen}\n`;
  let log = await logText(page);
  while (!log.includes(headed) && Date.now() < deadline + WAIT_MS) {
    await wait(250);
    log = await logText(page);
  }
  if (!log.includes(headed)) {
    const detail = `the chip changed, but the next turn's reply is not headed ${chosen}`;
    return { name: "pick", ok: false, detail };
  }
  return {
    name: "pick",
    ok: true,
    detail: `the chip changed to ${chosen} and the next turn ran on it`,
  };
}

/**
 * The text of the page, in which a reply is headed by the agent's name and then its model's.
 */
function logText(page: MediaPage): Promise<string> {
  return page.evaluate<string>("document.body.innerText");
}

/**
 * The approval card lists what the turn plans to do: its steps reach the page with the card, which
 * they do only when the core heard each call's start before the call (#3844).
 */
async function checkCard(page: MediaPage): Promise<CheckResult> {
  await ask(page, GROUP_QUESTION);
  const allow = page.getByRole("button", { name: "Allow once", exact: true });
  await allow.waitFor({ state: "visible", timeout: WAIT_MS });
  const deadline = Date.now() + WAIT_MS;
  let planned = await cardSteps(page);
  while (planned.length === 0 && Date.now() < deadline) {
    await wait(250);
    planned = await cardSteps(page);
  }
  await press(page, allow);
  return planned.length > 0 && planned.every((phrase) => phrase !== "")
    ? { name: "card", ok: true, detail: `the card plans: ${planned.join("; ")}` }
    : { name: "card", ok: false, detail: "the card lists no steps it plans to do" };
}

/**
 * The phrases the approval card lists under "What it plans to do".
 */
async function cardSteps(page: MediaPage): Promise<string[]> {
  const joined = await page.evaluate<string>(
    "[...document.querySelectorAll('[data-approval-card] ul[aria-label] li')].map((item) => item.textContent ?? '').join('|')",
  );
  return joined === "" ? [] : joined.split("|");
}

/**
 * The checks by name.
 */
const CHECKS: Readonly<Partial<Record<CheckName, (page: MediaPage) => Promise<CheckResult>>>> = {
  undo: checkUndo,
  menu: checkMenu,
  show: checkShow,
  pick: checkPick,
  card: checkCard,
};

/**
 * Runs the check `name` in a fresh window of `run` and answers what it came to; a page that fails
 * to do what a check needs is a failed check with a picture kept in `out`, never a crash.
 */
export async function runCheck(name: CheckName, run: ShotRun, out: string): Promise<CheckResult> {
  const check = CHECKS[name];
  if (check === undefined) return { name, ok: false, detail: "this check is not written yet" };
  const shot = await openChat(run);
  try {
    return await check(shot.page).catch(async (error: unknown) => {
      // A page that does not do what the check needs is a failed check, with its picture kept.
      if (!(error instanceof Error)) throw error;
      await shot.page.screenshot({ path: join(out, `${name}-failed.png`) });
      const reason = error.message.split("\n")[0] ?? "";
      return { name, ok: false, detail: `the page did not do what the check needs: ${reason}` };
    });
  } finally {
    await shot.finish(name);
  }
}
