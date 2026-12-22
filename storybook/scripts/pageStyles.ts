/**
 * @module
 * Writes the style sheet Storybook's preview carries, `dist/storybook/styles/page.css`, made
 * the way the app's page is made (ADR-0020): the kit's typefaces and rules, the Tailwind sheet
 * built by Tailwind's CLI from the classes in `@notorious/ui` and `@notorious/app`, and around
 * them the app page's own styles (the kit's tokens for both themes, the density sizes and the
 * desktop rules), taken from `appPage()` itself so the stories can never drift from the app.
 * The Storybook tasks run it first.
 */
import { fromFileUrl } from "@std/path";
import { appPage } from "../../apps/desktop/ui/appPage.ts";
import { KIT_FONTS, kitStyleSheet, sliceStyleSheet } from "../../tools/kitStyles.ts";
import { printLine } from "../../tools/printing.ts";
import { tailwindInput } from "../../tools/tailwindPage.ts";
import { FormatError, IOError } from "../../packages/validation/errors.ts";
import {
  CANVAS_MONO_SCRIPT,
  CANVAS_SCRIPT,
  SCRIPT_FACE_IDS,
} from "../../packages/protocol/src/scriptFonts.ts";

/**
 * The folder the style sheet and Tailwind's files are written to.
 */
export const STYLES_FOLDER: URL = new URL(
  "../../dist/storybook/styles/",
  import.meta.url,
);

/**
 * The style sheet Storybook's preview reads.
 */
export const PAGE_STYLES: URL = new URL("page.css", STYLES_FOLDER);

/**
 * The styles of a page made by `appPage()`: what is inside its one `<style>` element, or
 * undefined when the page has no such element or more than one.
 */
export function stylesOfPage(html: string): string | undefined {
  if (typeof html !== "string") return undefined;
  const opening = html.indexOf("<style>");
  const closing = html.indexOf("</style>");
  if (opening === -1 || closing < opening) return undefined;
  // A second style element would mean the page changed shape; refuse rather than guess.
  if (html.indexOf("<style>", opening + 1) !== -1) return undefined;
  return html.slice(opening + "<style>".length, closing).trim();
}

/**
 * Runs Tailwind's CLI on the app's Tailwind input and answers the sheet it wrote.
 */
async function tailwindSheet(): Promise<string> {
  const input = new URL("tailwind.input.css", STYLES_FOLDER);
  const output = new URL("tailwind.css", STYLES_FOLDER);
  await Deno.writeTextFile(input, tailwindInput());
  const result = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "-A",
      "npm:@tailwindcss/cli@4.3.3",
      "--minify",
      "-i",
      fromFileUrl(input),
      "-o",
      fromFileUrl(output),
    ],
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!result.success) {
    throw new IOError({ message: `Tailwind's CLI stopped with code ${result.code}` });
  }
  return await Deno.readTextFile(output);
}

if (import.meta.main) {
  await Deno.mkdir(STYLES_FOLDER, { recursive: true });
  // The page's bundled sheet is the kit's styles then Tailwind's, as tools/tailwindPage.ts
  // writes it; appPage() puts the tokens and the desktop rules around it. The canvas and script
  // faces the core hands the app's page a slice at a time are carried inline (ADR-0415).
  const slices = await sliceStyleSheet([CANVAS_SCRIPT, CANVAS_MONO_SCRIPT, ...SCRIPT_FACE_IDS]);
  const bundled = [await kitStyleSheet(KIT_FONTS), slices, await tailwindSheet()].join(
    "\n",
  );
  const styles = stylesOfPage(
    await appPage({ script: "", second: "", styles: bundled }),
  );
  if (styles === undefined) {
    throw new FormatError({ message: "appPage() no longer has one <style> element" });
  }
  await Deno.writeTextFile(PAGE_STYLES, styles);
  printLine(`Storybook page styles: ${Math.round(styles.length / 1024)} KB`);
}
