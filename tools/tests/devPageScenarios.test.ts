/**
 * @module
 * The promises of the development page that need a browser (`e2e/scenarios/dev/dev-page.feature`),
 * kept on the real thing: `deno task page:dev` runs in a copy of the repository, a browser opens
 * the app it serves, and the tests save files of the copy. The server, the watching of files, the
 * builds, the live updates and the app are all the ones a person works with. Skipped where no
 * browser is installed.
 */
import { assert, assertEquals } from "@std/assert";
import { launchMediaBrowser, type MediaBrowser } from "../launchMedia/playwrightLoader.ts";
import {
  askTheBoard,
  assertNoSourcePlaces,
  assertOnlyTheApp,
  assertSaidWhyOnce,
  saveBoardPart,
  saveHomePart,
  saveUnpatchable,
  shows,
  untilBuilt,
} from "./devPageChecks.ts";
import {
  BUILD_LIMIT_MS,
  copyOfTheRepository,
  type DevPage,
  type DevTab,
  goHome,
  makeBoard,
  openBoard,
  openDevPage,
  removeCopy,
  seen,
  startDevPage,
} from "./realDevPage.ts";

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

/**
 * What the tests share: one copy, one served page and one vault with a board. A start builds the
 * whole app, so it is made once.
 */
interface Stage {
  readonly browser: MediaBrowser;
  readonly copy: string;
  readonly vault: string;
  readonly served: DevPage;
}

let stage: Stage | undefined;

Deno.test.beforeAll(async () => {
  if (browser === null) return;
  const copy = await copyOfTheRepository();
  const served = await startDevPage(copy);
  const vault = await Deno.makeTempDir();
  stage = { browser, copy, vault, served };
  await makeBoard(browser, served.address, vault);
});

Deno.test.afterAll(async () => {
  await browser?.close();
  if (stage === undefined) return;
  await stage.served.stop();
  await Deno.remove(stage.vault, { recursive: true });
  await removeCopy(stage.copy);
});

/**
 * Runs `body` with a tab of its own on the shared page.
 */
async function withTab(body: (tab: DevTab, on: Stage) => Promise<void>): Promise<void> {
  assert(stage !== undefined, "the development page is served");
  const tab = await openDevPage(stage.browser, stage.served.address);
  try {
    await body(tab, stage);
  } finally {
    await tab.close();
  }
}

/**
 * The server and the browser outlive each test, so what they do meanwhile is not a leak of it.
 */
const SHARED = { ignore: browser === null, sanitizeOps: false, sanitizeResources: false };

Deno.test(
  "Working on the app: saving a change to a part shows the change, and nothing on the page is there but the app",
  SHARED,
  () =>
    withTab(async (tab, { copy, served }) => {
      await goHome(tab);
      await assertOnlyTheApp(tab);
      const words = await saveHomePart(copy);
      await seen(tab.page, "the change", shows(words), BUILD_LIMIT_MS);
      // The save itself reached the page: it was swapped in, and no build had to reload the page.
      assertEquals(await tab.loads(), 1);
      await untilBuilt(served.address, words);
      assertEquals(await tab.page.evaluate<boolean>(shows(words)), true);
      await assertOnlyTheApp(tab);
    }),
);

Deno.test(
  "Saving a part shows the change with nothing else on the page: no reload, no element the app did not draw, no source place attribute",
  SHARED,
  () =>
    withTab(async (tab, { copy, served }) => {
      await openBoard(tab);
      await tab.page.evaluate(`window.testKept = document.querySelector("[data-board-zoom]")`);
      const words = await saveBoardPart(copy);
      await seen(tab.page, "the change", shows(words), BUILD_LIMIT_MS);
      // The whole build that follows holds what the page already shows, so it reloads nothing.
      await untilBuilt(served.address, words);
      assertEquals(await tab.loads(), 1);
      assertEquals(
        await tab.page.evaluate<boolean>(
          `document.querySelector("[data-board-zoom]") === window.testKept`,
        ),
        true,
        "the part is the same element as before the save",
      );
      await assertOnlyTheApp(tab);
      await assertNoSourcePlaces(tab);
    }),
);

Deno.test(
  "A change that cannot be swapped in still arrives: the page reloads, and the console says once why it reloaded",
  SHARED,
  () =>
    withTab(async (tab, { copy, served }) => {
      await goHome(tab);
      const words = await saveUnpatchable(copy);
      await seen(tab.page, "the change", shows(words), BUILD_LIMIT_MS);
      await untilBuilt(served.address, words);
      assertEquals(await tab.loads(), 2);
      await assertSaidWhyOnce(tab);
    }),
);

Deno.test(
  "A script on the page cannot ask the board what it draws: a board is open, and the board inspection event comes back with no answer",
  SHARED,
  () =>
    withTab(async (tab) => {
      await openBoard(tab);
      assertEquals(await askTheBoard(tab), []);
    }),
);
