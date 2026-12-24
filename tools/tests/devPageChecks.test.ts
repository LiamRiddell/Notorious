/**
 * @module
 * The question the development page's tests put to an open board (`devPageChecks.ts`), asked of
 * small pages that do answer, so a check that finds nothing is known to look. Skipped where no
 * browser is installed.
 */
import { assertEquals } from "@std/assert";
import { launchMediaBrowser, type MediaBrowser } from "../launchMedia/playwrightLoader.ts";
import { askTheBoard } from "./devPageChecks.ts";

/**
 * The installed browser, or null where there is none and the tests are skipped.
 */
async function startBrowser(): Promise<MediaBrowser | null> {
  try {
    return await launchMediaBrowser();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
}

const browser = await startBrowser();

Deno.test.afterAll(async () => {
  await browser?.close();
});

/**
 * Answers what `askTheBoard` finds on a page with a canvas that runs `script`.
 */
async function asked(script: string): Promise<string[]> {
  if (browser === null) throw new Error("the test runs only with a browser");
  const context = await browser.newContext({
    viewport: { width: 800, height: 600 },
    deviceScaleFactor: 1,
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    await page.goto(
      "data:text/html," + encodeURIComponent(
        `<div class="nui-canvas"><canvas></canvas></div>
        <script>window.testHeard = new Set(); ${script}</script>`,
      ),
    );
    return await askTheBoard({ page });
  } finally {
    await context.close();
  }
}

const OPTIONS = { ignore: browser === null, sanitizeOps: false, sanitizeResources: false };

/**
 * A script that answers the event `name`, as the board once did.
 */
function answers(name: string): string {
  return `window.testHeard.add("${name}");
    document.addEventListener("${name}", (event) => { event.detail.answer = "a note"; });`;
}

Deno.test("askTheBoard: a page that answers nothing gives no answers", OPTIONS, async () => {
  assertEquals(await asked(""), []);
});

Deno.test("askTheBoard: an answer to the old name is found", OPTIONS, async () => {
  const found = await asked(answers("notorious:board-inspect"));
  assertEquals(found.length, 2);
});

Deno.test("askTheBoard: an answer under a new name is found", OPTIONS, async () => {
  const found = await asked(answers("notorious:anything-else"));
  assertEquals(found.length, 2);
});

Deno.test("askTheBoard: a page that starts to answer late is found", OPTIONS, async () => {
  const found = await asked(
    `setTimeout(() => { ${answers("notorious:board-inspect")} }, 1200);`,
  );
  assertEquals(found.length, 2);
});
