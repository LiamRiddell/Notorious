/**
 * @module
 * Builds the workbench for one surface: a folder holding `surface.tsx`, which exports `STATES`, the
 * named states of the surface. The build writes `.workbench/` beside it: the page's script (the
 * surface, React and the kit, bundled by `deno bundle`), the kit's page style sheet as Storybook
 * carries it, a Tailwind sheet made from the surface's own classes with the kit's theme, and the
 * page that loads them. A surface that does not compile is refused with the bundler's words, so an
 * agent reads its own mistake.
 */
import { fromFileUrl, join, relative } from "@std/path";
import { ArgumentError, FormatError, NotFoundError } from "@notorious/validation/errors";
import { tailwindInput } from "../../tailwindPage.ts";
import { printLine } from "../../printing.ts";
import { outputWithin } from "./commandWithin.ts";

/**
 * A terminal's color codes, which a build's error words carry and a report should not.
 */
const COLOR_CODES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/**
 * The repository's root, where `deno bundle` runs so the workspace's names resolve.
 */
const ROOT = fromFileUrl(new URL("../../../", import.meta.url));

/**
 * The kit's page style sheet, which `deno task storybook:styles` writes.
 */
const PAGE_STYLES = fromFileUrl(
  new URL("../../../dist/storybook/styles/page.css", import.meta.url),
);

/**
 * The workbench page module the entry starts.
 */
const WORKBENCH_PAGE = fromFileUrl(new URL("./workbenchPage.tsx", import.meta.url));

/**
 * The page that loads the workbench, with a stage padded by the kit's spacing.
 */
export const WORKBENCH_HTML = [
  "<!doctype html>",
  '<html lang="en"><head><meta charset="utf-8"><title>workbench</title>',
  '<link rel="stylesheet" href="page.css"><link rel="stylesheet" href="surface.css"></head>',
  '<body><div id="stage" style="padding: var(--space-6)"></div>',
  '<script type="module" src="workbench.js"></script></body></html>',
  "",
].join("\n");

/**
 * The entry module for a surface: import its states and start the workbench page with them.
 */
export function entrySource(output: string): string {
  const page = relative(output, WORKBENCH_PAGE).replaceAll("\\", "/");
  return [
    'import { STATES } from "../surface.tsx";',
    `import { startWorkbench } from "${page.startsWith(".") ? page : `./${page}`}";`,
    "startWorkbench(STATES);",
    "",
  ].join("\n");
}

/**
 * The workbench's layout parts, whose classes the surface's sheet must carry too.
 */
const LAYOUT_PARTS = fromFileUrl(new URL("./layout.tsx", import.meta.url));

/**
 * Tailwind's input for the surface: the page's input with its sources replaced by the surface
 * folder's own `.tsx` files and the workbench's layout parts.
 */
export function surfaceTailwindInput(folder: string): string {
  const sources = [
    `@source "${cssPathText(folder)}/*.tsx";`,
    `@source "${cssPathText(LAYOUT_PARTS)}";`,
  ];
  const lines = tailwindInput().split("\n").filter((line) => !line.startsWith("@source "));
  const at = lines.findIndex((line) => line.startsWith("@import"));
  lines.splice(at + 1, 0, ...sources);
  return lines.join("\n");
}

/**
 * Any control character, which no CSS string may hold.
 */
const CONTROL_CHARACTER = new RegExp("[\u0000-\u001f\u007f]");

/**
 * A path as the text of a CSS string: forward slashes, and a quote escaped so the path cannot end
 * the string. A path with a line break or another control character is refused, since no CSS
 * string may hold one.
 */
export function cssPathText(path: string): string {
  if (CONTROL_CHARACTER.test(path)) {
    throw new ArgumentError({ message: "a surface folder's path holds a control character" });
  }
  return path.replaceAll("\\", "/").replaceAll('"', '\\"');
}

/**
 * Runs a Deno command from the root, or throws a FormatError with its error text when it fails
 * and a TimeoutError when it runs past its step's deadline.
 */
async function runDeno(args: readonly string[], what: string): Promise<void> {
  const result = await outputWithin(Deno.execPath(), {
    args: [...args],
    cwd: ROOT,
    stdout: "piped",
    stderr: "piped",
  }, what);
  if (result.success) return;
  const words = new TextDecoder().decode(result.stderr).replace(COLOR_CODES, "");
  throw new FormatError({ message: `${what} failed:\n${words.slice(-4_000)}` });
}

/**
 * Builds the workbench for the surface in `folder` and answers the folder the page is in.
 */
export async function buildWorkbench(folder: string): Promise<string> {
  const surface = join(folder, "surface.tsx");
  try {
    await Deno.stat(surface);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({ message: `no surface.tsx in ${folder}` });
  }
  const output = join(folder, ".workbench");
  await Deno.mkdir(output, { recursive: true });
  const entry = join(output, "entry.tsx");
  await Deno.writeTextFile(entry, entrySource(output));
  await runDeno(
    ["bundle", "--platform", "browser", "--output", join(output, "workbench.js"), entry],
    "bundling the surface",
  );
  // The surface's own utility classes, then the kit's page styles beside them.
  const input = join(output, "tailwind.input.css");
  await Deno.writeTextFile(input, surfaceTailwindInput(folder));
  await runDeno(
    ["run", "-A", "npm:@tailwindcss/cli@4.3.3", "-i", input, "-o", join(output, "surface.css")],
    "building the surface's styles",
  );
  await Deno.copyFile(PAGE_STYLES, join(output, "page.css"));
  await Deno.writeTextFile(join(output, "index.html"), WORKBENCH_HTML);
  return output;
}

if (import.meta.main) {
  // The workbench's own process: build the folder named on the command line and print where.
  const folder = Deno.args[0];
  if (folder === undefined) throw new NotFoundError({ message: "name the surface's folder" });
  printLine(await buildWorkbench(folder));
}
