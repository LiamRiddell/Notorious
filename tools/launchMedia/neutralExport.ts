/**
 * @module
 * The folder the website's export clip shows. The Export dialog offers the Documents folder next to
 * the page server's data folder, so a recording made with the data folder under the maker's temp
 * folder showed the maker's account name (the clip of 0.35.3). The loop now types a neutral folder
 * into the dialog before the clip begins, and refuses to go on if the field does not read it.
 */
import { IOError } from "@notorious/validation/errors";
import type { MediaPage } from "./playwrightLoader.ts";

/**
 * The folder the clip shows: a plain Documents subfolder of a made up person, never a real account.
 */
export const NEUTRAL_EXPORT_FOLDER = "C:\\Users\\Sam\\Documents\\Exports";

/**
 * The file name at the end of `path`, after its last backslash or slash, or the whole text when it
 * has no separator.
 */
export function fileNameOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return path.slice(cut + 1);
}

/**
 * The path of the file named by `current` (a path, or just a name) inside the neutral folder.
 */
export function neutralFilePath(current: string): string {
  return `${NEUTRAL_EXPORT_FOLDER}\\${fileNameOf(current)}`;
}

/**
 * True when `text` names a folder of the maker's machine: the home folder or the temp folder given
 * (compared without case and with either kind of slash), or any app data, temp or scratch folder
 * a Windows account has.
 */
export function leaksPersonalPath(
  text: string,
  personal: readonly string[],
): boolean {
  const flat = (value: string) => value.toLowerCase().replaceAll("/", "\\");
  const haystack = flat(text);
  const given = personal.filter((each) => each !== "").map(flat);
  if (given.some((each) => haystack.includes(each))) return true;
  return /\\appdata\\|\\temp\\|\\tmp\\/.test(haystack);
}

/**
 * Throws an `IOError` unless `value` is in the neutral folder (a file or the folder itself).
 */
export function requireNeutral(value: string): void {
  const inside = value === NEUTRAL_EXPORT_FOLDER ||
    value.startsWith(`${NEUTRAL_EXPORT_FOLDER}\\`);
  if (!inside) {
    throw new IOError({ message: "the export field does not read the neutral folder" });
  }
}

/**
 * The text of the dialog's field with the id `id`, or an empty string when it is not on the page.
 */
async function fieldText(page: MediaPage, id: string): Promise<string> {
  return await page.evaluate<string>(
    `(() => { const field = document.getElementById(${
      JSON.stringify(id)
    }); return field ? field.value : ""; })()`,
  );
}

/**
 * Replaces the text of the field `id` with `value`, typed as a person types it.
 */
async function typeInto(page: MediaPage, id: string, value: string): Promise<void> {
  const field = page.locator(`#${id}`);
  await field.first().waitFor({ state: "visible", timeout: 15_000 });
  await field.first().click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type(value);
}

/**
 * Sets the dialog's folder (shown for Markdown) and its file (shown for PDF) to the neutral folder.
 * The dialog is open on Markdown; `choose` changes its Format, and the dialog is left on Markdown
 * as it began. Throws an `IOError` when a field does not read the neutral folder afterwards.
 */
export async function setNeutralDestination(
  page: MediaPage,
  choose: (format: string) => Promise<void>,
): Promise<void> {
  await typeInto(page, "export-folder", NEUTRAL_EXPORT_FOLDER);
  requireNeutral(await fieldText(page, "export-folder"));
  await choose("PDF");
  await page.waitForTimeout(400);
  const file = neutralFilePath(await fieldText(page, "export-file"));
  await typeInto(page, "export-file", file);
  requireNeutral(await fieldText(page, "export-file"));
  await choose("Markdown");
  await page.waitForTimeout(400);
  requireNeutral(await fieldText(page, "export-folder"));
}
