import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { PlaywrightPage } from "../../../storybook/scripts/storybookPackages.ts";
import { servePage as servePageOf, startBrowser } from "./browserPage.ts";

const browser = await startBrowser();

const servePage = () =>
  servePageOf({ entry: "tools/devFeedback/tests/pinAnchorEntry.ts", body: "", style: "" });

/**
 * The onboarding views of the owner's report: each draws kit buttons in the same place, so a loose
 * selector such as `div > button[data-slot="button"]` selects a different one on every view.
 */
const STEP_ONE = `<main><div><button data-slot="button">Get started</button></div></main>`;
const STEP_TWO =
  `<main><div><button data-slot="button">Back</button><button data-slot="button">Skip</button></div></main>`;

const run = <Result>(page: PlaywrightPage, script: string): Promise<Result> =>
  page.evaluate<Result>(script);

/**
 * Opens the page and gives `check` a function that draws a view and one that asks the finder.
 */
async function withPage(
  check: (
    page: PlaywrightPage,
    thread: (selector: string, index: number) => Promise<string>,
  ) => Promise<void>,
): Promise<void> {
  const served = await servePage();
  const context = await browser?.newContext({ viewport: { width: 900, height: 700 } });
  const page = await context?.newPage();
  assert(page !== undefined);
  try {
    await page.goto(served.url);
    await page.waitForFunction("!!window.harness");
    await check(page, async (selector, index) => {
      // The thread is kept in the page, so a test never holds the stored text.
      await run(
        page,
        `window.view = window.harness.thread(${JSON.stringify(selector)}, ${index})`,
      );
      return await run<string>(page, "window.harness.selectorOf(window.view)");
    });
  } finally {
    await context?.close();
    await served.stop();
  }
}

const found = (page: PlaywrightPage) =>
  run<string | null>(page, "window.harness.find(window.view)");

Deno.test({
  name:
    "pins: after the page moves to another view, a loose selector that selects look-alike buttons finds nothing, and the real element is still found",
  ignore: browser === null,
  fn: async () => {
    await withPage(async (page, thread) => {
      await run(page, `window.harness.draw(${JSON.stringify(STEP_ONE)})`);
      const selector = await thread("button", 0);
      assert(selector.includes("data-slot"), selector);
      assertEquals(await found(page), "Get started");
      // The next step: Back and Skip match the same selector, and neither is the button.
      await run(page, `window.harness.draw(${JSON.stringify(STEP_TWO)})`);
      assertEquals(
        await run(page, `document.querySelectorAll(${JSON.stringify(selector)}).length > 0`),
        true,
        "the loose selector does select strangers now",
      );
      assertEquals(await found(page), null, "the pin sits on no stranger");
      // Back on the first step, and with the button among look-alikes: the one with its words.
      await run(page, `window.harness.draw(${JSON.stringify(STEP_ONE)})`);
      assertEquals(await found(page), "Get started");
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(
            `<main><div><button data-slot="button">Back</button><button data-slot="button">Get started</button><button data-slot="button">Skip</button></div></main>`,
          )
        })`,
      );
      assertEquals(await found(page), "Get started", "the confirmed one, not the first match");
    });
  },
});

Deno.test({
  name:
    "pins: a stand-in with the same words but another tag or another file is refused, an element with an id survives an edit of its words",
  ignore: browser === null,
  fn: async () => {
    await withPage(async (page, thread) => {
      // The words are the same but the tag differs: a link is not the button.
      await run(page, `window.harness.draw(${JSON.stringify(STEP_ONE)})`);
      await thread("button", 0);
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(
            `<main><div><a data-slot="button" role="button">Get started</a></div></main>`,
          )
        })`,
      );
      assertEquals(await found(page), null);
      // The place in the source says another file wrote the stand-in: refused though the words match.
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(
            `<main><div><button data-slot="button" data-nv-src="packages/app/src/a.tsx:10:3">Save</button></div></main>`,
          )
        })`,
      );
      await thread("button", 0);
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(
            `<main><div><button data-slot="button" data-nv-src="packages/app/src/b.tsx:10:3">Save</button></div></main>`,
          )
        })`,
      );
      assertEquals(await found(page), null);
      // An element with an id of its own is the same element even when its words are edited.
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(`<main><button id="start">Get started</button></main>`)
        })`,
      );
      assertEquals((await thread("button", 0)).includes("#start"), true);
      await run(
        page,
        `window.harness.draw(${JSON.stringify(`<main><button id="start">Begin</button></main>`)})`,
      );
      assertEquals(await found(page), "Begin");
      // A look-alike without the id is not it.
      await run(
        page,
        `window.harness.draw(${JSON.stringify(`<main><button id="other">Begin</button></main>`)})`,
      );
      assertNotEquals(await found(page), "Begin");
    });
  },
});

Deno.test({
  name:
    "pins: hostile stored selectors and words never pin a stranger, throw, or match an element with no words",
  ignore: browser === null,
  fn: async () => {
    await withPage(async (page, thread) => {
      await run(page, `window.harness.draw(${JSON.stringify(STEP_ONE)})`);
      await thread("button", 0);
      const tricks = [
        "*",
        "button",
        "body *",
        "[data-slot]",
        "button, a",
        `button[data-slot="button"], #x`,
        "__proto__",
        "constructor",
        "a[",
        "<script>alert(1)</script>",
        "button" + "[x]".repeat(5_000),
      ];
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(
            `<main><button data-slot="button">Back</button><button data-slot="button"></button><button data-slot="button" aria-label="Get started!">x</button></main>`,
          )
        })`,
      );
      for (const selector of tricks) {
        await run(
          page,
          `window.view = window.harness.thread("button", 0, { selector: ${
            JSON.stringify(selector.slice(0, 2_000))
          } })`,
        );
        // The stored words are the ones of the first button (Back); the stranger buttons never win.
        const text = await found(page);
        assert(text === "Back" || text === null, `${selector.slice(0, 30)} found ${text}`);
      }
      // An icon-only element has no words to prove it: the stand-in without words is refused.
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(`<main><button data-slot="button"></button></main>`)
        })`,
      );
      await thread("button", 0);
      await run(
        page,
        `window.harness.draw(${
          JSON.stringify(
            `<main><button data-slot="button"></button><button data-slot="button"></button></main>`,
          )
        })`,
      );
      assertEquals(await found(page), null);
    });
  },
});

Deno.test({
  name:
    "pins: the pin of an element that is not on this screen is hidden, and comes back with the element",
  ignore: browser === null,
  fn: async () => {
    await withPage(async (page, thread) => {
      await run(page, `window.harness.draw(${JSON.stringify(STEP_ONE)})`);
      await thread(`button[data-slot="button"]`, 0);
      assertEquals(await run(page, "window.harness.pinsHidden(window.view)"), [false]);
      // The next screen has no such button: the pin is not left over its content.
      await run(page, `window.harness.draw(${JSON.stringify(STEP_TWO)})`);
      assertEquals(await run(page, "window.harness.pinsHidden(window.view)"), [true]);
      await run(page, `window.harness.draw(${JSON.stringify(STEP_ONE)})`);
      assertEquals(await run(page, "window.harness.pinsHidden(window.view)"), [false]);
    });
  },
});

Deno.test({
  name: "pins: the browser closes",
  ignore: browser === null,
  fn: async () => {
    await browser?.close();
  },
});
