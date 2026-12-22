/**
 * @module
 * `deno run ... tools/launchMedia/documentationShots.ts <origin> <out>`: takes the stills of the website's
 * docs pages from the real app, in the light theme, at twice the pixel density, one crop each. It
 * needs the development page serving, as `launch:media` does (docs/architecture/launch-media.md),
 * and drives it as a person does: the demo vault, the chat with the scripted model, Settings, and
 * the export dialog. Each still is written to `<out>/shots/<name>.png`, cropped to its subject, with
 * the whole window beside it as `<name>.window.png` so a crop can be cut again with ffmpeg.
 *
 * ```mermaid
 * flowchart LR
 *   Vault["a fresh demo vault"] --> Page["the real page at 2x"]
 *   Page --> Window["the window, whole"]
 *   Window --> Crop["a crop of the subject"]
 * ```
 */
import { join, resolve } from "@std/path";
import { IOError } from "@notorious/validation/errors";
import { printLine } from "../printing.ts";
import { HERO_BOARD_NAME, PLAN_BOARD_NAME } from "./demoVault.ts";
import { GROUP_QUESTION, mediaScript } from "./mediaScript.ts";
import type { MediaLocator, MediaPage } from "./playwrightLoader.ts";
import { setNeutralDestination } from "./neutralExport.ts";
import { withShotRun } from "./runSetup.ts";
import { allowAndWait, ask, waitForCard } from "./shots.ts";
import {
  openBoard,
  type OpenShot,
  openShot,
  prepareChrome,
  press,
  type ShotRun,
  type Viewport,
  wait,
} from "./shotKit.ts";

/**
 * A box on the page in CSS pixels.
 */
interface Crop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The window of a shot of the board or of Settings: small enough that the app's own text stays
 * readable when the website draws the still at the width of its page column.
 */
const BOARD_WINDOW: Viewport = { width: 1000, height: 720 };
const SETTINGS_WINDOW: Viewport = { width: 1000, height: 1000 };

/**
 * Takes the whole window and a crop of it.
 */
async function shoot(page: MediaPage, out: string, name: string, crop: Crop): Promise<void> {
  // The rig's pointer waits in the corner of the title bar, outside every crop.
  await page.mouse.move(5, 5);
  await page.evaluate(
    "document.activeElement instanceof HTMLElement && document.activeElement.blur()",
  );
  await page.screenshot({ path: join(out, `${name}.window.png`), animations: "disabled" });
  await page.screenshot({ path: join(out, `${name}.png`), animations: "disabled", clip: crop });
  printLine(`shot ${name}`);
}

/**
 * The box of the first visible element `target` matches, or an `IOError` when none shows.
 */
async function boxOf(target: MediaLocator, what: string): Promise<Crop> {
  await target.first().waitFor({ state: "visible", timeout: 20_000 });
  const box = await target.first().boundingBox();
  if (box === null) throw new IOError({ message: `${what} has no place on the page` });
  return box;
}

/**
 * The box of the open dialog, a little larger than the dialog itself.
 */
async function dialogCrop(page: MediaPage): Promise<Crop> {
  const box = await boxOf(page.locator('[role="dialog"]'), "the dialog");
  const pad = 12;
  return {
    x: Math.max(0, box.x - pad),
    y: Math.max(0, box.y - pad),
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
}

/**
 * Opens Settings and the page named `page`.
 */
async function openSettings(page: MediaPage, section: string): Promise<void> {
  await page.keyboard.press("Control+,");
  await wait(1200);
  await page.getByText(section, { exact: true }).first().click();
  await wait(1200);
}

/**
 * The board: the launch plan, with its frame, stickies, note, picture and joined shapes. The
 * link card is taken off first so the still names no other site.
 */
async function boardShots(run: ShotRun, out: string): Promise<void> {
  const shot = await openShot(run, {
    record: false,
    scale: 2,
    viewport: BOARD_WINDOW,
    seed: async (bridge, demo) => {
      await bridge.boardRun(demo.planBoard, [{
        command: "board.block.remove",
        input: { id: "launch-link" },
      }]);
    },
  });
  const page = shot.page;
  await openBoard(page, PLAN_BOARD_NAME);
  await prepareChrome(page, false, BOARD_WINDOW);
  // The fit puts the content at the top edge, under the board name; one scroll of the wheel pans it down.
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, -40);
  await wait(900);
  await page.mouse.move(5, 5);
  await shoot(page, out, "docs-board", {
    x: 0,
    y: 40,
    width: BOARD_WINDOW.width,
    height: BOARD_WINDOW.height - 40,
  });
  await shot.finish("docs-board");
}

/**
 * The agent chat: the question and the approval card, then the finished turn with Show and Undo.
 */
async function chatShots(run: ShotRun, out: string): Promise<void> {
  const window: Viewport = { width: 1000, height: 700 };
  const shot = await openShot(run, { record: false, scale: 2, viewport: window });
  const page = shot.page;
  await openBoard(page, HERO_BOARD_NAME);
  await prepareChrome(page, true, window);
  await ask(page, GROUP_QUESTION);
  await waitForCard(page, 1500);
  const chat = { x: window.width - 408, y: 8, width: 400, height: window.height - 16 };
  await page.mouse.move(5, 5);
  await shoot(page, out, "docs-chat-card", chat);
  await allowAndWait(page);
  await wait(2200);
  await page.mouse.move(5, 5);
  await shoot(page, out, "docs-chat-done", chat);
  await shot.finish("docs-chat");
}

/**
 * Settings, Agents: the page, the Add model form, the Add agent form and the key's one showing.
 */
async function agentSettingsShots(run: ShotRun, out: string): Promise<void> {
  const shot = await openShot(run, { record: false, scale: 2, viewport: SETTINGS_WINDOW });
  const page = shot.page;
  await page.getByText("Recent boards", { exact: false }).first().waitFor({ state: "visible" });
  // The Agents page, cropped to the settings panel down to its Add agent button.
  await openSettings(page, "Agents");
  const heading = await boxOf(page.getByRole("button", { name: "Add agent" }), "Add agent");
  await shoot(page, out, "docs-settings-agents", {
    x: 290,
    y: 56,
    width: SETTINGS_WINDOW.width - 290 - 40,
    height: heading.y + heading.height + 24 - 56,
  });
  // The Add model form, with a model on this computer chosen, then closed.
  await press(page, page.getByRole("button", { name: "Add model" }));
  await wait(1500);
  await press(page, page.locator('[role="dialog"] [role="combobox"]'));
  await wait(700);
  await page.getByRole("menuitemradio", { name: /^A model on this computer/ }).click();
  await wait(1200);
  await page.mouse.move(5, 5);
  await shoot(page, out, "docs-add-model", await dialogCrop(page));
  await press(page, page.locator('[role="dialog"] button:has(svg)'));
  await wait(900);
  // The Add agent form with a name typed, then the key it shows once.
  await press(page, page.getByRole("button", { name: "Add agent" }));
  await wait(2200);
  await page.keyboard.type("Research agent", { delay: 40 });
  await wait(600);
  await shoot(page, out, "docs-add-agent", await dialogCrop(page));
  await press(page, page.locator('[role="dialog"] button:has-text("Add agent")'));
  await page.getByText("notorious_", { exact: false }).first().waitFor({
    state: "visible",
    timeout: 20_000,
  });
  await wait(1200);
  await shoot(page, out, "docs-agent-key", await dialogCrop(page));
  await shot.finish("docs-settings");
}

/**
 * Settings, Keyboard and Privacy.
 */
async function otherSettingsShots(run: ShotRun, out: string): Promise<void> {
  const shot = await openShot(run, { record: false, scale: 2, viewport: SETTINGS_WINDOW });
  const page = shot.page;
  await page.getByText("Recent boards", { exact: false }).first().waitFor({ state: "visible" });
  await openSettings(page, "Keyboard");
  await shoot(page, out, "docs-settings-keyboard", {
    x: 290,
    y: 56,
    width: SETTINGS_WINDOW.width - 290 - 40,
    height: 420,
  });
  await openSettings(page, "Privacy");
  await shoot(page, out, "docs-settings-privacy", {
    x: 290,
    y: 56,
    width: SETTINGS_WINDOW.width - 290 - 40,
    height: 380,
  });
  await shot.finish("docs-settings-other");
}

/**
 * The export dialog, opened from the board menu as a person opens it.
 */
async function exportShots(run: ShotRun, out: string): Promise<void> {
  const window: Viewport = { width: 1000, height: 900 };
  const shot: OpenShot = await openShot(run, { record: false, scale: 2, viewport: window });
  const page = shot.page;
  await openBoard(page, PLAN_BOARD_NAME);
  await prepareChrome(page, false, window);
  // The board menu's Export as list, then the Markdown export dialog.
  await press(page, page.getByRole("button", { name: "Board menu", exact: true }));
  await wait(500);
  await press(page, page.getByRole("menuitem", { name: "Board", exact: true }));
  await press(page, page.getByRole("menuitem", { name: "Export as", exact: true }));
  await wait(900);
  await shoot(page, out, "docs-export-menu", { x: 0, y: 40, width: 760, height: 560 });
  await press(page, page.getByRole("menuitem", { name: /^Markdown/ }));
  await page.getByRole("combobox").waitFor({ state: "visible", timeout: 15_000 });
  // The dialog offers the maker's own Documents folder; a neutral one is typed in before the
  // picture is taken, so no crop of this dialog can show an account name.
  await setNeutralDestination(page, async (format) => {
    await press(page, page.getByRole("combobox"));
    await wait(500);
    await press(page, page.getByRole("option", { name: format, exact: true }));
  });
  await wait(1200);
  await shoot(page, out, "docs-export", await dialogCrop(page));
  // The format list is written out as text, so the docs can name every format it offers.
  await page.getByRole("combobox").click();
  await wait(900);
  await Deno.writeTextFile(
    join(out, "export-formats.txt"),
    await page.evaluate<string>(
      "[...document.querySelectorAll('[role=menuitemradio],[role=option]')].map((e) => e.textContent).join(' | ')",
    ),
  );
  await shot.finish("docs-export");
}

if (import.meta.main) {
  const origin = Deno.args[0] ?? "http://127.0.0.1:47650";
  const out = resolve(Deno.args[1] ?? "docs-shots-out");
  const only = (Deno.args[2] ?? "board,chat,agents,settings,export").split(",");
  const shots = join(out, "shots");
  await Deno.mkdir(shots, { recursive: true });
  await withShotRun({
    origin,
    out,
    script: (vault) => () => {
      const demo = vault();
      return mediaScript(demo?.heroBoard ?? "", demo?.planBoard ?? "");
    },
  }, async (run) => {
    if (only.includes("board")) await boardShots(run, shots);
    if (only.includes("chat")) await chatShots(run, shots);
    if (only.includes("agents")) await agentSettingsShots(run, shots);
    if (only.includes("settings")) await otherSettingsShots(run, shots);
    if (only.includes("export")) await exportShots(run, shots);
  });
  printLine(`done: ${shots}`);
}
