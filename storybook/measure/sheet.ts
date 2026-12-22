/**
 * @module
 * The side by side sheet (fiveStars 05): `deno task measure:sheet <surface>` measures the
 * surface, draws its first story in light beside the reference whiteboard shot its table names, at
 * the same scale, with the target values and what was measured under them, and saves the picture in
 * `dist/measure/sheets/`. The pictures stay outside the repository, as the research's shots do;
 * the repository keeps a text index of each sheet in `docs/research/fiveStars/<surface>/`. The
 * the reference whiteboard shots folder is `--shots <folder>` or `NOTORIOUS_REFERENCE_SHOTS`.
 */
import { number, object, read } from "../../packages/validation/module.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";
import { STORY_VIEWPORT } from "../configuration/viewport.ts";
import { serveFolder } from "../scripts/staticServer.ts";
import { openStory, storyUrl } from "../scripts/storyPages.ts";
import { launchBrowser, type PlaywrightBrowser } from "../scripts/storybookPackages.ts";
import { printLine } from "../../tools/printing.ts";
import type { Verdict } from "./comparison.ts";
import { BUILD, loadTargets, measureSurfaces, REPORTS, type StoryReport } from "./measure.ts";
import type { TargetFile } from "./targets.ts";

/**
 * Where the sheets' pictures go.
 */
export const SHEETS = new URL("sheets/", REPORTS);

/**
 * Where each sheet's text index goes, one folder per surface.
 */
export const INDEX = new URL("../../docs/research/fiveStars/", import.meta.url);

/**
 * The sheet page's size, as the page answers it: at most a large monitor's worth of pixels.
 */
const PAGE_SIZE = object({
  width: number({ min: 1, max: 16_384, whole: true }),
  height: number({ min: 1, max: 16_384, whole: true }),
});

/**
 * Text made safe to place in the sheet's HTML.
 */
export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

/**
 * The sheet's page: ours and the reference whiteboard's side by side at their own pixel size, then
 * the rows.
 */
export function sheetHtml(surface: string, story: string, verdicts: readonly Verdict[]): string {
  const rows = verdicts.map((verdict) =>
    `<tr class="${verdict.pass ? "pass" : "fail"}"><td>${verdict.pass ? "Pass" : "Fail"}</td>` +
    `<td>${escapeHtml(verdict.row)}</td><td>${escapeHtml(verdict.property)}</td>` +
    `<td>${escapeHtml(String(verdict.expect))}</td><td>${escapeHtml(verdict.measured)}</td>` +
    `<td>${escapeHtml(verdict.token ?? "")}</td></tr>`
  ).join("");
  return `<!doctype html><meta charset="utf-8"><style>
body { margin: 16px; font: 14px/20px system-ui, sans-serif; background: #fff; color: #111; }
.pair { display: flex; gap: 16px; align-items: flex-start; }
figure { margin: 0; } figcaption { font-weight: 600; margin-bottom: 4px; }
table { border-collapse: collapse; margin-top: 16px; }
td { border: 1px solid #ddd; padding: 2px 8px; } .fail td:first-child { color: #b00020; }
.pass td:first-child { color: #0a7a2f; }
</style><h1>${escapeHtml(surface)}: ${escapeHtml(story)}</h1>
<div class="pair"><figure><figcaption>Notorious</figcaption><img src="ours.png"></figure>
<figure><figcaption>The reference whiteboard</figcaption><img src="reference.png"></figure></div>
<table>${rows}</table>`;
}

/**
 * The text index of one sheet, for `docs/research/fiveStars/<surface>/README.md`.
 */
export function indexText(file: TargetFile, story: StoryReport, date: string): string {
  const passed = story.verdicts.filter((verdict) => verdict.pass).length;
  const lines = [
    `# ${file.surface} beside the reference whiteboard`,
    "",
    `${file.description}`,
    "",
    `Sheet of ${date}: \`${story.story}\` in ${story.theme} beside the reference whiteboard shot ` +
    `\`${
      file.referenceShot ?? "none"
    }\`, written to \`dist/measure/sheets/${file.surface}.png\` by ` +
    `\`deno task measure:sheet ${file.surface}\`. The pictures stay outside the repository.`,
    "",
    `${passed} of ${story.verdicts.length} rows pass.`,
    "",
    "| State | Row | Property | Target | Measured | Token |",
    "| --- | --- | --- | --- | --- | --- |",
    ...story.verdicts.map((verdict) =>
      `| ${verdict.pass ? "Pass" : "Fail"} | ${verdict.row} | ${verdict.property} | ` +
      `${verdict.expect} | ${verdict.measured.replaceAll("|", "/")} | ${verdict.token ?? ""} |`
    ),
  ];
  return lines.join("\n") + "\n";
}

/**
 * Draws the sheet's page and saves its picture, sized to the whole page.
 */
async function drawSheet(browser: PlaywrightBrowser, folder: URL): Promise<Uint8Array> {
  const server = serveFolder(folder);
  try {
    const probe = await browser.newContext({ viewport: STORY_VIEWPORT });
    const first = await probe.newPage();
    await first.goto(new URL("sheet.html", server.url + "/").href, { waitUntil: "load" });
    const answer: unknown = await first.evaluate<unknown>(
      "({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })",
    );
    const size = read(PAGE_SIZE, answer, "sheet size");
    await probe.close();
    const context = await browser.newContext({ viewport: size });
    const page = await context.newPage();
    await page.goto(new URL("sheet.html", server.url + "/").href, { waitUntil: "load" });
    const picture = await page.screenshot({ animations: "disabled" });
    await context.close();
    return picture;
  } finally {
    await server.close();
  }
}

/**
 * Writes the sheet for one surface and its text index.
 */
export async function writeSheet(surface: string, shots: string): Promise<void> {
  const file = await loadTargets(surface);
  if (file.referenceShot === undefined) {
    throw new NotFoundError({
      message: `${surface} names no reference whiteboard shot to set beside it`,
    });
  }
  // Measure first, so the sheet shows this build's numbers.
  const [report] = await measureSurfaces([file]);
  const story = report?.stories.find((each) => each.theme === "light");
  if (story === undefined) throw new NotFoundError({ message: `${surface} measured no story` });
  const work = new URL(`${surface}/`, SHEETS);
  await Deno.mkdir(work, { recursive: true });
  await Deno.copyFile(`${shots}/${file.referenceShot}`, new URL("reference.png", work));
  // Then draw our story in light, and set it beside the reference whiteboard's shot in one page.
  const browser = await launchBrowser(true);
  const server = serveFolder(BUILD);
  try {
    const context = await browser.newContext({ viewport: STORY_VIEWPORT, colorScheme: "light" });
    const page = await context.newPage();
    await openStory(page, storyUrl(server.url, story.story, "light"));
    await Deno.writeFile(
      new URL("ours.png", work),
      await page.screenshot({ animations: "disabled" }),
    );
    await context.close();
    await Deno.writeTextFile(
      new URL("sheet.html", work),
      sheetHtml(surface, story.story, story.verdicts),
    );
    await Deno.writeFile(new URL(`${surface}.png`, SHEETS), await drawSheet(browser, work));
  } finally {
    await server.close();
    await browser.close();
  }
  // The text index goes into the repository; the pictures stay out.
  const index = new URL(`${surface}/`, INDEX);
  await Deno.mkdir(index, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  await Deno.writeTextFile(new URL("README.md", index), indexText(file, story, date));
  printLine(
    `Sheet: dist/measure/sheets/${surface}.png; index: docs/research/fiveStars/${surface}/README.md`,
  );
}

/**
 * The value after a flag on the command line, or undefined.
 */
function flag(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

if (import.meta.main) {
  const surface = Deno.args.find((arg, at) =>
    !arg.startsWith("--") && Deno.args[at - 1] !== "--shots"
  );
  const shots = flag(Deno.args, "--shots") ?? Deno.env.get("NOTORIOUS_REFERENCE_SHOTS");
  if (surface === undefined || shots === undefined) {
    printLine(
      "Usage: deno task measure:sheet <surface> --shots <the reference whiteboard shots folder>",
    );
    Deno.exit(2);
  }
  await writeSheet(surface, shots);
}
