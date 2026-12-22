/**
 * @module
 * Choosing a row of the main menu as a person does: the button in the navigation panel's foot,
 * then File, then the row. The button toggles, and the first press can land while the page is still
 * settling and open nothing, so a menu that is not showing is asked for again a few times before
 * the run gives up.
 */

/**
 * The part of the page driver this needs.
 */
export interface MenuPage {
  key(name: "Escape"): Promise<void>;
  press(selector: string, name: string | null): Promise<void>;
  showing(selector: string, name: string | null): Promise<boolean>;
  pause(ms: number): Promise<void>;
}

/**
 * How many times the main menu button is pressed before the run stops.
 */
export const MENU_ATTEMPTS = 4;

const ROW = '[role="menuitem"]';

/**
 * Opens the main menu, retrying while File is not showing, then presses File and each named row
 * in turn. Throws when the menu never opens.
 */
export async function chooseFromMainMenu(page: MenuPage, ...rows: string[]): Promise<void> {
  await chooseFromMainMenuThen(page, async () => {}, ...rows);
}

/**
 * Chooses a row as `chooseFromMainMenu` does, and runs `before` once the menu is open and just
 * before the last row is pressed, so a probe armed there sees that press and no earlier one.
 */
export async function chooseFromMainMenuThen(
  page: MenuPage,
  before: () => Promise<void>,
  ...rows: string[]
): Promise<void> {
  await page.key("Escape");
  for (let attempt = 1; attempt <= MENU_ATTEMPTS; attempt += 1) {
    await page.press("button", "Main menu");
    await page.pause(300);
    if (await page.showing(ROW, "File")) break;
    // Closed again or never opened: pressing once more toggles it into the other state.
    if (attempt === MENU_ATTEMPTS) await page.press("button", "Main menu");
  }
  await page.press(ROW, "File");
  for (const [index, row] of rows.entries()) {
    if (index === rows.length - 1) await before();
    await page.press(ROW, row);
  }
}
