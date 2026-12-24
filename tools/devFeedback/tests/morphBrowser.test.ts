import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import {
  isPlaywrightModule,
  launchBrowser,
  type PlaywrightBrowser,
  type PlaywrightPage,
} from "../../../storybook/scripts/storybookPackages.ts";
import { LIVE_CLIENT } from "../../devLive/liveClient.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { type FeedbackServer, startFeedbackServer } from "../server.ts";
import { capture as fixtureCapture } from "./fixtures.ts";
import type { FeedbackCapture } from "../schema.ts";
import { assertFasterThan, removeWithRetry } from "#test-kit";

/**
 * A fixture capture of the page's element: a pin is shown only on an element its words confirm
 * (ADR-0644, issue #3814), so the stored tag and words are the page's, not the fixture's button.
 */
function capture(comment: string, selector: string): FeedbackCapture {
  const made = fixtureCapture(comment, selector);
  const leaf = selector.includes("i:nth-of-type");
  const { name: _name, ...rest } = made.element;
  return {
    ...made,
    element: { ...rest, tag: leaf ? "i" : "div", snippet: leaf ? "0" : made.element.snippet },
  };
}

/**
 * The live morph test (docs/architecture/dev-feedback.md, Live morph): the real server, the real
 * overlay bundle and the real live client in a real browser page. A style sheet message is pushed
 * the way the dev server pushes it, and the element a thread follows is sampled on every frame. A
 * change moves through colors between the old and the new one, a person who asked for reduced
 * motion sees it jump, a burst of changes starts each morph from where the last one is, and a
 * subtree is followed only to its cap. The frame times of the morph are measured and printed.
 */
const REPOSITORY = fromFileUrl(new URL("../../../", import.meta.url));
const SHADOW = `document.getElementById("${FEEDBACK_MARKER}").shadowRoot`;
const BEAT_MS = 600;
const RING_MS = 200;
const OLD_SHEET = "#target { background-color: rgb(255, 0, 0); padding-top: 4px; }";
const NEW_SHEET = "#target { background-color: rgb(0, 0, 255); padding-top: 24px; }";

/**
 * Starts a browser the way the Storybook scripts do and, when their package is not installed, from
 * Playwright's own package by name. Null when no browser can start, so the tests are skipped.
 */
async function startBrowser(): Promise<PlaywrightBrowser | null> {
  try {
    return await launchBrowser(true);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  try {
    // A name held in a variable, so the lock file never records a package only this fallback uses.
    const name = "npm:playwright@1.63.0";
    const module: unknown = await import(name);
    if (!isPlaywrightModule(module)) return null;
    const path = Deno.env.get("NOTORIOUS_STORYBOOK_CHROMIUM");
    return await module.chromium.launch(
      path === undefined
        ? { channel: "msedge", headless: true }
        : { executablePath: path, headless: true },
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
}

const browser = await startBrowser();

async function bundleOverlay(folder: string): Promise<string> {
  const output = join(folder, "overlay.js");
  const bundled = await new Deno.Command("deno", {
    args: [
      "bundle",
      "--config",
      join(REPOSITORY, "deno.json"),
      "--platform",
      "browser",
      "--format",
      "iife",
      "--output",
      output,
      join(REPOSITORY, "tools/devFeedback/overlay/main.ts"),
    ],
    stdout: "null",
    stderr: "null",
  }).output();
  assert(bundled.success, "the overlay bundles");
  return output;
}

/**
 * The page's shape: leaves inside each followed element, how many threads follow one, and how many
 * plain elements fill the rest of the page.
 */
interface PageShape {
  readonly children: number;
  readonly threads: number;
  readonly filler: number;
  /**
   * Markup added to the head after the tokens, such as more style sheets.
   */
  readonly head: string;
  /**
   * Selectors of more comments, each on its own thread.
   */
  readonly more: readonly string[];
  /**
   * True: the first thread is a design request (a picked variation is written by an ordinary run on
   * it), which must show its diff card like any thread.
   */
  readonly design: boolean;
}

/**
 * The other threads' elements (`#t1` and on, each with the same leaves) and the filler.
 */
function extras(shape: PageShape, inner: string): string {
  const others = Array.from(
    { length: Math.max(0, shape.threads - 1) },
    (_, index) => `<div id="t${index + 1}">Thread ${index + 1}${inner}</div>`,
  ).join("");
  return `${others}<main>${'<div class="fill">x</div>'.repeat(shape.filler)}</main>`;
}

/**
 * A page like the dev page: the kit's motion tokens the morph reads, one style element the live
 * client swaps, the target, a stand-in for the event source the live client opens, the live client
 * itself and the overlay.
 */
function pageFor(overlayUrl: string, shape: PageShape): string {
  const tokens = `:root { --duration-base: ${BEAT_MS}ms; --ease-standard: linear; ` +
    `--duration-swap: ${RING_MS}ms; --ease-out-strong: linear; --ease-exit: linear; ` +
    `--space-6: 24px; --space-1: 4px; --brand: rgb(0, 0, 255); --brand-old: rgb(255, 0, 0); ` +
    `--nothing: 0; --decoy: rgb(1, 2, 3); --thread-1-ring: rgb(0, 100, 200); }` +
    ` :root[data-theme="dark"] { --brand: rgb(0, 128, 0); --brand-night: rgb(0, 0, 255); }`;
  const inner = Array.from({ length: shape.children }, (_, index) => `<i class="leaf">${index}</i>`)
    .join("");
  const shim = `window.sources = [];
window.EventSource = class { constructor() { window.sources.push(this); } };
window.notoriousTab = Promise.resolve("morph-test");
window.notoriousReport = (error) => { window.reported = String(error); };
window.errors = [];
addEventListener("error", (event) => { window.errors.push(String(event.error ?? event.message)); });`;
  return `<!doctype html><html data-theme="light"><head><style>${OLD_SHEET}</style><style>${tokens}</style>${shape.head}</head>` +
    `<body style="margin:0"><div id="target">The target${inner}</div>${extras(shape, inner)}` +
    `<script>${shim}</script><script>${LIVE_CLIENT.replaceAll("</script", "<\\/script")}</script>` +
    `<script src="${overlayUrl}"></script></body></html>`;
}

async function openPage(shape: Partial<PageShape> = {}): Promise<{
  server: FeedbackServer;
  page: PlaywrightPage;
  stop: () => Promise<void>;
}> {
  const full: PageShape = {
    children: 0,
    threads: 1,
    filler: 0,
    head: "",
    more: [],
    design: false,
    ...shape,
  };
  const folder = await Deno.makeTempDir({ prefix: "notorious-morph-" });
  const overlayPath = await bundleOverlay(folder);
  const server = await startFeedbackServer({ root: join(folder, "store"), overlayPath });
  const pageServer = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen() {} },
    () =>
      new Response(pageFor(`${server.url}/overlay.js?token=${server.token}`, full), {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
  );
  const context = await browser?.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context?.newPage();
  assert(page !== undefined);
  const stop = async () => {
    await context?.close();
    await server.close();
    await pageServer.shutdown();
    await removeWithRetry(folder);
  };
  try {
    const first = capture("Make the target blue", "#target");
    await server.handler.store.add(full.design ? { ...first, design: { count: 3 } } : first);
    for (let index = 1; index < full.threads; index += 1) {
      await server.handler.store.add(capture(`Thread ${index}`, `#t${index}`));
    }
    for (const selector of full.more) {
      await server.handler.store.add(capture(`More on ${selector}`, selector));
    }
    await page.goto(`http://127.0.0.1:${pageServer.addr.port}/`);
    await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
    await page.waitForFunction(
      `!!${SHADOW}.querySelector(".pin") && window.sources.length > 0`,
      undefined,
      {
        timeout: 5_000,
      },
    );
    return { server, page, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * Pushes a style sheet the way the dev server does, then samples the target on every frame for
 * `milliseconds` and answers each frame's time, background and top padding.
 */
function pushAndSample(css: string, milliseconds: number): string {
  return `new Promise((resolve) => {
    const target = document.getElementById("target");
    window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
    JSON.stringify(css)
  } }) });
    const samples = [];
    const start = performance.now();
    const frame = (now) => {
      const style = getComputedStyle(target);
      samples.push({ at: now - start, color: style.backgroundColor, padding: parseFloat(style.paddingTop) });
      if (now - start < ${milliseconds}) requestAnimationFrame(frame); else resolve(samples);
    };
    requestAnimationFrame(frame);
  })`;
}

interface Sample {
  readonly at: number;
  readonly color: string;
  readonly padding: number;
}

function channel(color: string, index: number): number {
  return Number(color.match(/\d+/g)?.[index] ?? 0);
}

Deno.test({
  name:
    "morph: a style change moves through colors between the old and the new, in step with the frames",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      // The sample runs a little past the beat, so the last frame shows the settled look.
      const samples = await run.page.evaluate<Sample[]>(pushAndSample(NEW_SHEET, BEAT_MS + 400));
      const middle = samples.filter((sample) =>
        channel(sample.color, 0) > 20 && channel(sample.color, 0) < 235
      );
      assert(middle.length >= 5, `intermediate colors seen: ${middle.length}`);
      assert(
        samples.some((sample) => sample.padding > 4 && sample.padding < 24),
        "the padding of the element moves between its old and new value",
      );
      const last = samples.at(-1);
      assertEquals(last?.color, "rgb(0, 0, 255)");
      assertEquals(last?.padding, 24);
      const gaps = samples.slice(1).map((sample, index) => sample.at - (samples[index]?.at ?? 0))
        .sort((first, second) => first - second);
      const worst = gaps.at(-1) ?? 0;
      const typical = gaps[Math.floor(gaps.length * 0.95)] ?? 0;
      Deno.stdout.writeSync(
        new TextEncoder().encode(
          `morph frames: ${samples.length} in ${Math.round(samples.at(-1)?.at ?? 0)} ms, ` +
            `p95 gap ${typical.toFixed(1)} ms, worst gap ${worst.toFixed(1)} ms\n`,
        ),
      );
      assert(typical < 34, `the 95th percentile frame gap was ${typical} ms`);
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name:
    "morph: the ring is the pin's color and the element's corners, enters and leaves on the swap beat, and the same words are announced again",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      const push = (css: string) =>
        run.page.evaluate(
          `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
            JSON.stringify(css)
          } }) })`,
        );
      // The status region is watched from the start, so a clear and a set are both seen.
      await run.page.evaluate(
        `window.said = []; new MutationObserver((records) => { for (const record of records) window.said.push(record.addedNodes.length > 0 ? record.addedNodes[0].textContent : ""); }).observe(${SHADOW}.querySelector("[role=status]"), { childList: true });`,
      );
      await push(`${NEW_SHEET} #target { border-radius: 12px; }`);
      const ring = await run.page.evaluate<
        { top: string; width: string; radius: string; ring: string; pin: string }
      >(
        `(() => { const ring = ${SHADOW}.querySelector(".morph-ring"); const pin = ${SHADOW}.querySelector(".pin"); const target = document.getElementById("target").getBoundingClientRect(); return { top: ring.style.top === target.y + "px" ? "placed" : ring.style.cssText, width: ring.style.width === target.width + "px" ? "placed" : ring.style.cssText, radius: ring.style.borderRadius, ring: getComputedStyle(ring).outlineColor, pin: getComputedStyle(pin).color }; })()`,
      );
      assertEquals(ring.top, "placed");
      assertEquals(ring.width, "placed");
      assertEquals(ring.radius, "12px");
      assertEquals(ring.ring, ring.pin, "the ring is the color of its pin");
      // In over the swap beat and out over the same: gone by two beats and a little.
      await run.page.waitForFunction(`!${SHADOW}.querySelector(".morph-ring")`, undefined, {
        timeout: RING_MS * 4,
      });
      await push(OLD_SHEET);
      await push(`${NEW_SHEET} #target { border-radius: 12px; }`);
      const said = await run.page.evaluate<string[]>("window.said");
      const announced = said.filter((words) => words.includes("1 element"));
      assert(announced.length >= 2, `announced ${announced.length} times: ${said.join(" | ")}`);
      assert(said.includes(""), "the words are cleared between swaps");
    } finally {
      await run.stop();
    }
  },
});
Deno.test({
  name: "morph: under reduced motion the element jumps and the change is still announced",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await run.page.evaluate(`document.documentElement.setAttribute("data-reduced-motion", "")`);
      const samples = await run.page.evaluate<Sample[]>(pushAndSample(NEW_SHEET, 200));
      for (const sample of samples) {
        assertEquals(sample.color, "rgb(0, 0, 255)", `at ${sample.at}`);
        assertEquals(sample.padding, 24);
      }
      assertEquals(await run.page.evaluate<number>("document.getAnimations().length"), 0);
      const status = await run.page.evaluate<string>(
        `${SHADOW}.querySelector("[role=status]").textContent`,
      );
      assert(status.includes("1 element"), status);
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name:
    "morph: a second change mid morph starts from where the first is, never from its start or end",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await run.page.evaluate(
        `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
          JSON.stringify(NEW_SHEET)
        } }) })`,
      );
      await new Promise((resolve) => setTimeout(resolve, BEAT_MS / 2));
      const back = "#target { background-color: rgb(255, 0, 0); padding-top: 4px; }";
      const samples = await run.page.evaluate<Sample[]>(pushAndSample(back, BEAT_MS + 300));
      const first = samples[0];
      assert(first !== undefined);
      const red = channel(first.color, 0);
      assert(red > 20 && red < 235, `the second morph began at ${first.color}`);
      assertEquals(samples.at(-1)?.color, "rgb(255, 0, 0)");
    } finally {
      await run.stop();
    }
  },
});

const FOLLOWED =
  `[...document.getAnimations()].filter((animation) => !animation.effect.target.classList.contains("morph-ring")).length`;
const LEAF_SHEET =
  `${NEW_SHEET} .leaf { color: rgb(0, 128, 0); } #t1, #t2, #t3 { background-color: rgb(0, 0, 255); }`;

Deno.test({
  name:
    "morph: a big subtree is followed to exactly the cap, and an element that leaves mid morph reports nothing",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage({ children: 300 });
    try {
      await run.page.evaluate(
        `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
          JSON.stringify(LEAF_SHEET)
        } }) })`,
      );
      assertEquals(await run.page.evaluate<number>(FOLLOWED), 48, "the cap is reached, not passed");
      await run.page.evaluate(`document.getElementById("target").remove()`);
      await new Promise((resolve) => setTimeout(resolve, BEAT_MS + 200));
      // The page's own watchdog path: an error the overlay hands to `reportError` shows up here.
      assertEquals(await run.page.evaluate<string[]>("window.errors"), []);
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "morph: the cap is for the whole swap, so four threads together follow 48 and each is rung",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage({ children: 300, threads: 4 });
    try {
      await run.page.evaluate(
        `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
          JSON.stringify(LEAF_SHEET)
        } }) })`,
      );
      assertEquals(await run.page.evaluate<number>(FOLLOWED), 48);
      assertEquals(
        await run.page.evaluate<number>(`${SHADOW}.querySelectorAll(".morph-ring").length`),
        4,
        "every thread's element is followed first, so each has its ring",
      );
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "morph: a failure inside the morph is reported, and the page still gets its new style",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await run.page.evaluate(
        `window.realStyle = window.getComputedStyle; window.getComputedStyle = () => { throw new TypeError("injected"); };`,
      );
      await run.page.evaluate(
        `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
          JSON.stringify(NEW_SHEET)
        } }) })`,
      );
      await run.page.evaluate("window.getComputedStyle = window.realStyle");
      assert(
        (await run.page.evaluate<string>("document.querySelector('style').textContent")).includes(
          "padding-top: 24px",
        ),
        "the sheet is swapped",
      );
      const errors = await run.page.evaluate<string[]>("window.errors");
      assert(errors.some((error) => error.includes("injected")), `reported: ${errors}`);
      assertEquals(await run.page.evaluate<number>("document.getAnimations().length"), 0);
      // The next swap morphs again: nothing is left half done.
      const samples = await run.page.evaluate<Sample[]>(pushAndSample(OLD_SHEET, 400));
      assert(
        samples.some((sample) => channel(sample.color, 0) > 20 && channel(sample.color, 0) < 235),
      );
    } finally {
      await run.stop();
    }
  },
});

/**
 * The time of a swap with a forced layout after it, in milliseconds, for each of `runs` swaps that
 * alternate between two sheets, with the animations of the last one let go before the next.
 */
function swapTimes(runs: number): string {
  return `(async () => {
    const sheets = [${JSON.stringify(HEAVY_NEW)}, ${JSON.stringify(HEAVY_OLD)}];
    const times = [];
    for (let run = 0; run < ${runs}; run += 1) {
      await new Promise((resolve) => setTimeout(resolve, ${BEAT_MS + 150}));
      const start = performance.now();
      window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: sheets[run % 2] }) });
      void document.body.offsetHeight;
      times.push(performance.now() - start);
    }
    return times;
  })()`;
}

const HEAVY_OLD =
  `${OLD_SHEET} .fill { color: rgb(10, 10, 10); } .leaf { color: rgb(10, 10, 10); }`;
const HEAVY_NEW =
  `${NEW_SHEET} .fill { color: rgb(20, 20, 20); } .leaf { color: rgb(0, 128, 0); } #t1, #t2, #t3, #t4, #t5 { background-color: rgb(0, 0, 255); padding: 8px; }`;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

Deno.test({
  name:
    "morph: on a page of thousands of nodes with six threads the swap costs under one frame more than the page's own, and no frame is long",
  ignore: browser === null,
  fn: async () => {
    const heavy = { children: 400, filler: 3_000 };
    const bare = await openPage({ ...heavy, threads: 1 });
    // The same page with no thread that finds an element: the cost of a swap without a morph.
    await bare.server.handler.store.add(capture("Gone", "#nowhere"));
    let native: number;
    try {
      await bare.page.evaluate(`document.getElementById("target").id = "renamed"`);
      native = median(await bare.page.evaluate<number[]>(swapTimes(5)));
    } finally {
      await bare.stop();
    }
    const run = await openPage({ ...heavy, threads: 6 });
    try {
      const morphed = median(await run.page.evaluate<number[]>(swapTimes(5)));
      const added = morphed - native;
      const samples = await run.page.evaluate<Sample[]>(pushAndSample(HEAVY_OLD, BEAT_MS + 200));
      const worst = Math.max(
        ...samples.slice(1).map((sample, index) => sample.at - (samples[index]?.at ?? 0)),
      );
      Deno.stdout.writeSync(
        new TextEncoder().encode(
          `morph heavy page: native swap ${native.toFixed(1)} ms, with morph ` +
            `${morphed.toFixed(1)} ms, added ${added.toFixed(1)} ms, worst frame gap ` +
            `${worst.toFixed(1)} ms\n`,
        ),
      );
      assert(added < 16.7, `the morph added ${added.toFixed(1)} ms to the swap`);
      assertFasterThan(worst, 50, `the worst frame gap was ${worst.toFixed(1)} ms`);
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "morph: a thread whose element is gone and a page with no threads change styles quietly",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await run.server.handler.store.add(capture("Gone", "#nowhere"));
      const samples = await run.page.evaluate<Sample[]>(pushAndSample(NEW_SHEET, 100));
      assert(samples.length > 0);
      assertEquals(await run.page.evaluate<string[]>("window.errors"), []);
    } finally {
      await run.stop();
    }
  },
});

/**
 * Opens the docked panel and the thread of the page's one comment.
 */
async function openThreadPanel(page: PlaywrightPage): Promise<void> {
  // A panel the last page left open is open again, so the key is pressed only for a closed one.
  const threadOpen = await page.evaluate<boolean>(`!!${SHADOW}.querySelector(".thread-view")`);
  if (threadOpen) return;
  const alreadyOpen = await page.evaluate<boolean>(`!!${SHADOW}.querySelector(".dock")`);
  if (!alreadyOpen) {
    await page.evaluate(
      `window.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, shiftKey: true, code: "KeyP", key: "P", bubbles: true, composed: true }))`,
    );
  }
  // The row holds the thread's words beside its hit button, so the row is found by them.
  const open =
    `[...${SHADOW}.querySelectorAll(".nui-list-row")].find((row) => row.textContent.includes("Make the target blue"))?.querySelector(".nui-list-row__hit")`;
  await page.waitForFunction(`!!${open}`, undefined, { timeout: 5_000 });
  await page.evaluate(`${open}.click()`);
}

const CARD_TEXT = `(${SHADOW}.querySelector(".style-diff") || { textContent: "" }).textContent`;

Deno.test({
  name:
    "style diff: the card shows each changed property with before and after, a swatch and the kit token, and leaves when the change is undone",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      // The thread is open first, so the card is seen arriving and not found already there.
      await openThreadPanel(run.page);
      assertEquals(await run.page.evaluate<string>(CARD_TEXT), "", "no card before a change");
      await run.page.evaluate(
        `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
          JSON.stringify(NEW_SHEET)
        } }) })`,
      );
      await run.page.waitForFunction(`${CARD_TEXT}.includes("space-6")`, undefined, {
        timeout: 3_000,
      });
      const text = await run.page.evaluate<string>(CARD_TEXT);
      for (const part of ["padding top", "4px", "24px", "background color", "brand"]) {
        assert(text.includes(part), `the card says "${part}": ${text}`);
      }
      assert(text.includes("space-1"), `the old value names its token: ${text}`);
      // A color token is never offered for a length: the browser would resolve it to zero.
      const paddingRow = await run.page.evaluate<string>(
        `[...${SHADOW}.querySelectorAll(".style-row")].find((row) => row.textContent.includes("padding")).textContent`,
      );
      assert(!paddingRow.includes("brand"), `a length row names no color token: ${paddingRow}`);
      assert(text.includes("brand-old"), `the old color names its token: ${text}`);
      const swatches = await run.page.evaluate<string>(
        `[...${SHADOW}.querySelectorAll(".style-swatch")].map((swatch) => swatch.style.background).join("|")`,
      );
      assert(swatches.includes("rgb(0, 0, 255)") && swatches.includes("rgb(255, 0, 0)"), swatches);
      await run.page.evaluate(
        `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
          JSON.stringify(OLD_SHEET)
        } }) })`,
      );
      await run.page.waitForFunction(`!${SHADOW}.querySelector(".style-diff")`, undefined, {
        timeout: 3_000,
      });
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "style diff: a reload keeps the card, and a stored value that is not a diff is dropped",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await run.page.evaluate(
        `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
          JSON.stringify(NEW_SHEET)
        } }) })`,
      );
      await run.page.evaluate("setTimeout(() => location.reload(), 0)");
      // The reload starts after the evaluation returns; the new page is waited for, not the old.
      await new Promise((resolve) => setTimeout(resolve, 600));
      await run.page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
      await run.page.waitForFunction(`!!${SHADOW}.querySelector(".pin")`, undefined, {
        timeout: 5_000,
      });
      await openThreadPanel(run.page);
      await run.page.waitForFunction(`${CARD_TEXT}.includes("space-6")`, undefined, {
        timeout: 3_000,
      });
      await run.page.evaluate(
        `sessionStorage.setItem("notorious.feedback.styleDiffs", '{"diffs":{"../x":1}}'); setTimeout(() => location.reload(), 0)`,
      );
      await new Promise((resolve) => setTimeout(resolve, 600));
      await run.page.waitForFunction(`!!${SHADOW}.querySelector(".pin")`, undefined, {
        timeout: 5_000,
      });
      await openThreadPanel(run.page);
      assertEquals(await run.page.evaluate<string>(CARD_TEXT), "");
      assertEquals(
        await run.page.evaluate<string>(
          `String(sessionStorage.getItem("notorious.feedback.styleDiffs"))`,
        ),
        "null",
      );
    } finally {
      await run.stop();
    }
  },
});

const SWAP = (css: string): string =>
  `window.sources[0].onmessage({ data: JSON.stringify({ kind: "css", css: ${
    JSON.stringify(css)
  } }) })`;
const STORED =
  `JSON.parse(sessionStorage.getItem("notorious.feedback.styleDiffs") || '{"diffs":{}}').diffs`;
const BACKGROUND_ROW =
  `[...${SHADOW}.querySelectorAll(".style-row")].find((row) => row.textContent.includes("background")).textContent`;

Deno.test({
  name:
    "style diff: the old side keeps the token it had before the swap, even when the swap redefines it",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await openThreadPanel(run.page);
      // The swap makes `--brand-old` blue, so after it the red the element had has no token.
      await run.page.evaluate(
        SWAP(
          ":root { --brand-old: rgb(0, 0, 255); } #target { background-color: rgb(0, 0, 255); padding-top: 4px; }",
        ),
      );
      await run.page.waitForFunction(`${CARD_TEXT}.includes("background")`, undefined, {
        timeout: 3_000,
      });
      const oldSide = await run.page.evaluate<string>(
        `[...${SHADOW}.querySelectorAll(".style-row")].find((row) => row.textContent.includes("background")).querySelector('[data-side="before"]').textContent`,
      );
      assert(oldSide.includes("brand-old"), `the old red is still named brand-old: ${oldSide}`);
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name:
    "style diff: switching the theme refreshes the chips, and the probes never reach the page's observers",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await openThreadPanel(run.page);
      await run.page.evaluate(
        `window.probed = 0; new MutationObserver((records) => { for (const record of records) for (const node of [...record.addedNodes, ...record.removedNodes]) if (node.nodeType === 1 && node.hasAttribute("data-feedback-probe")) window.probed += 1; }).observe(document, { childList: true, subtree: true, attributes: true });`,
      );
      await run.page.evaluate(SWAP(NEW_SHEET));
      await run.page.waitForFunction(`${CARD_TEXT}.includes("brand")`, undefined, {
        timeout: 3_000,
      });
      const light = await run.page.evaluate<string>(BACKGROUND_ROW);
      assert(light.includes("brand") && !light.includes("brand-night"), light);
      // The dark theme: `--brand` is green there and `--brand-night` is the blue.
      await run.page.evaluate(`document.documentElement.setAttribute("data-theme", "dark")`);
      await run.page.waitForFunction(
        `(${BACKGROUND_ROW}).includes("brand-night")`,
        undefined,
        { timeout: 3_000 },
      );
      assertEquals(await run.page.evaluate<number>("window.probed"), 0);
      assertEquals(
        await run.page.evaluate<number>(
          `document.querySelectorAll("[data-feedback-probe]").length`,
        ),
        0,
      );
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name:
    "style diff: a cross-origin sheet, a name past the cap and a hostile name are never offered as a chip",
  ignore: browser === null,
  fn: async () => {
    // A second origin serves a sheet the page cannot read, and 1,700 more tokens go past the cap.
    const outside = Deno.serve(
      { port: 0, hostname: "127.0.0.1", onListen() {} },
      () =>
        new Response(":root { --outside: rgb(9, 9, 9); }", {
          headers: { "content-type": "text/css" },
        }),
    );
    const many = Array.from(
      { length: 1700 },
      (_, index) => `--k${index}: rgb(${index % 256}, ${Math.floor(index / 256)}, 77);`,
    ).join(" ");
    const head =
      `<link rel="stylesheet" href="http://127.0.0.1:${outside.addr.port}/outside.css">` +
      `<style>:root { ${many} --under_score: rgb(7, 7, 7); --a\\.b: rgb(8, 8, 8); }</style>`;
    const run = await openPage({ head });
    try {
      await openThreadPanel(run.page);
      const rowAfter = async (color: string, words: string): Promise<string> => {
        await run.page.evaluate(SWAP(`#target { background-color: ${color}; padding-top: 4px; }`));
        await run.page.waitForFunction(`${CARD_TEXT}.includes("${words}")`, undefined, {
          timeout: 3_000,
        });
        return await run.page.evaluate<string>(BACKGROUND_ROW);
      };
      assert(
        (await rowAfter("rgb(5, 0, 77)", "5, 0, 77")).includes("k5"),
        "a token inside the cap",
      );
      const past = await rowAfter("rgb(63, 6, 77)", "63, 6, 77");
      assert(!past.includes("k1599"), `a token past the cap is not named: ${past}`);
      for (
        const [color, name] of [["rgb(9, 9, 9)", "outside"], ["rgb(7, 7, 7)", "under_score"], [
          "rgb(8, 8, 8)",
          "a.b",
        ]]
      ) {
        const row = await rowAfter(color ?? "", (color ?? "").slice(4, -1));
        assert(!row.includes(name ?? ""), `${name} is never a chip: ${row}`);
      }
    } finally {
      await run.stop();
      await outside.shutdown();
    }
  },
});

Deno.test({
  name:
    "style diff: two threads on one element and a thread inside another each keep a diff, and a lost element forgets its diff",
  ignore: browser === null,
  fn: async () => {
    // Three comments: two on the target itself and one on its first leaf, then a swap moves both.
    const run = await openPage({
      children: 3,
      more: ["#target", "#target > i:nth-of-type(1)"],
    });
    try {
      await run.page.evaluate(
        SWAP(`#target { padding-top: 24px; } #target i { font-size: 20px; }`),
      );
      await run.page.waitForFunction(
        `Object.keys(${STORED}).length === 3`,
        undefined,
        { timeout: 3_000 },
      );
      const diffs = await run.page.evaluate<
        { changes: { property: string }[]; inside: { label: string }[] }[]
      >(`Object.values(${STORED})`);
      const withPadding = diffs.filter((diff) =>
        diff.changes.some((entry) => entry.property === "paddingTop")
      );
      assertEquals(withPadding.length, 2, "both threads on #target have the padding change");
      assert(
        withPadding.every((diff) => diff.inside.some((entry) => entry.label.startsWith("i"))),
        "the descendants are kept even when a thread sits on one of them",
      );
      assert(
        diffs.some((diff) => diff.changes.some((entry) => entry.property === "fontSize")),
        "the thread on the leaf has its own change",
      );
      await run.page.evaluate(`document.getElementById("target").remove()`);
      await run.page.waitForFunction(
        `Object.keys(${STORED}).length === 0`,
        undefined,
        { timeout: 5_000 },
      );
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name:
    "style diff: equal siblings are one entry, the card says when changes are not shown, and the card has the thread's tone",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage({ children: 60 });
    try {
      await openThreadPanel(run.page);
      await run.page.evaluate(SWAP(`#target i { color: rgb(0, 128, 0); }`));
      await run.page.waitForFunction(`!!${SHADOW}.querySelector(".style-more")`, undefined, {
        timeout: 3_000,
      });
      const text = await run.page.evaluate<string>(CARD_TEXT);
      assert(text.includes("Some changes are not shown"), text);
      assert(/×\s*\d+/.test(text), `equal siblings collapse to one entry with a count: ${text}`);
      const tone = await run.page.evaluate<string>(
        `getComputedStyle(${SHADOW}.querySelector(".style-diff")).getPropertyValue("--diff-tone")`,
      );
      assertEquals(tone.trim(), "rgb(0, 100, 200)", "the card takes the thread's own color");
      assertEquals(
        await run.page.evaluate<string>(
          `${SHADOW}.querySelector(".style-diff").dataset.threadColor`,
        ),
        "1",
      );
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "style diff: a swap that changes nothing announces nothing and shows no card",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage();
    try {
      await openThreadPanel(run.page);
      await run.page.evaluate(SWAP(`${OLD_SHEET} /* a comment only */`));
      await new Promise((resolve) => setTimeout(resolve, 600));
      assertEquals(
        await run.page.evaluate<string>(`${SHADOW}.querySelector("[role=status]").textContent`),
        "",
      );
      assertEquals(await run.page.evaluate<string>(CARD_TEXT), "");
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name:
    "style diff: a design thread whose variation was picked shows its diff card when the written change reaches the page",
  ignore: browser === null,
  fn: async () => {
    const run = await openPage({ design: true });
    try {
      await openThreadPanel(run.page);
      assertEquals(await run.page.evaluate<string>(CARD_TEXT), "", "no card before the change");
      // The pick's thread run saved the component's style, and the page swaps its style text.
      await run.page.evaluate(SWAP(NEW_SHEET));
      await run.page.waitForFunction(`${CARD_TEXT}.includes("space-6")`, undefined, {
        timeout: 3_000,
      });
      const text = await run.page.evaluate<string>(CARD_TEXT);
      for (const part of ["padding top", "4px", "24px", "background color"]) {
        assert(text.includes(part), `the card says "${part}": ${text}`);
      }
    } finally {
      await run.stop();
    }
  },
});

Deno.test({
  name: "morph: close the browser",
  ignore: browser === null,
  fn: async () => {
    await browser?.close();
  },
});
