import { assert, assertEquals } from "@std/assert";
import type { PlaywrightPage } from "../../../storybook/scripts/storybookPackages.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { capture } from "./fixtures.ts";
import { servePage, startBrowser } from "./browserPage.ts";
import { assertFasterThan } from "#test-kit";

/**
 * Pins over the board in a real browser: with thirty pins on canvas items and the page's own words and
 * controls around the board, no pin covers a neighbor's words or controls or another pin, each keeps
 * its 24 pixel size at every zoom, and a pass that follows a pan is far inside a frame.
 */
const browser = await startBrowser();
const SHADOW = `document.getElementById("${FEEDBACK_MARKER}").shadowRoot`;

const CHROME = `
<div id="crumb" style="position:fixed;left:20px;top:16px;display:flex;gap:8px;padding:8px 12px;background:#fff;font:14px sans-serif"><span>Japan trip</span><span>Trip budget</span><button id="menu">Menu</button></div>
<div id="rail" style="position:fixed;left:16px;top:120px;display:flex;flex-direction:column;gap:4px"><button>Select</button><button>Note</button><button>Text</button><button>Shape</button></div>
<canvas id="board" style="position:fixed;inset:0;width:100%;height:100%;z-index:-1"></canvas>`;

/**
 * Thirty items on the stand-in board: a grid, two blocks whose pins would meet, and two under the
 * page's own bar and rail.
 */
function plan(): { id: string; x: number; y: number; w: number; h: number }[] {
  const blocks = Array.from({ length: 24 }, (_, index) => ({
    id: `bgrid${String(index).padStart(8, "0")}`,
    x: 160 + (index % 6) * 120,
    y: 160 + Math.floor(index / 6) * 110,
    w: 100,
    h: 60,
  }));
  return [
    ...blocks,
    { id: "bmeet000000001", x: 700, y: 40, w: 120, h: 60 },
    { id: "bmeet000000002", x: 716, y: 40, w: 120, h: 60 },
    { id: "bunder00000001", x: 30, y: 20, w: 140, h: 50 },
    { id: "bunder00000002", x: 14, y: 120, w: 60, h: 40 },
    { id: "bunder00000003", x: 24, y: 300, w: 60, h: 40 },
    { id: "bunder00000004", x: 60, y: 520, w: 80, h: 40 },
  ];
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Block = ReturnType<typeof plan>[number];

/**
 * The thread of each block, as the store lists it: a comment on a canvas item.
 */
function viewsOf(blocks: readonly Block[]): unknown[] {
  return blocks.map((block, index) => {
    // Each view is a valid capture of the canvas whose item is the block, as the board names it.
    const made = capture(`Comment ${index}`, "canvas#board");
    const box = { x: block.x, y: block.y, width: block.w, height: block.h };
    return {
      id: `fb-${String(index + 1).padStart(6, "0")}-abcdef`,
      number: index + 1,
      status: "open",
      generation: 0,
      receivedAt: "2026-12-06T10:00:00.000Z",
      kind: "comment",
      text: `Comment ${index}`,
      capture: {
        ...made,
        element: { ...made.element, tag: "canvas", selector: "canvas#board" },
        item: {
          id: block.id,
          boardId: "board0000000001",
          type: "stickyNote",
          board: box,
          screen: box,
          zoom: 1,
          title: "",
          text: "",
          locked: false,
          collapsed: false,
        },
      },
      history: [],
      eventCount: 0,
    };
  });
}

const overlaps = (first: Box, second: Box): boolean =>
  first.x < second.x + second.width && second.x < first.x + first.width &&
  first.y < second.y + second.height && second.y < first.y + first.height;

/**
 * The pins drawn now and the page's own words and controls, as boxes on the window.
 */
function measure(page: PlaywrightPage): Promise<{ pins: Box[]; chrome: Box[] }> {
  return page.evaluate(
    `(() => { const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
      const pins = [...${SHADOW}.querySelectorAll(".pin")].filter((e) => !e.hidden).map(box);
      const chrome = [...document.querySelectorAll("#crumb span, #crumb button, #rail button")].map(box);
      return { pins, chrome }; })()`,
  );
}

const settle = (page: PlaywrightPage) =>
  page.evaluate(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 80))))",
  );

/**
 * What must hold at one zoom: a pin for each block on screen, 24 by 24, none over another pin or
 * over the page's words and controls.
 */
async function checkZoom(page: PlaywrightPage, blocks: readonly Block[], zoom: number) {
  await page.evaluate(`window.harness.move(0, 0, ${zoom})`);
  await settle(page);
  const { pins, chrome } = await measure(page);
  // A block wholly off the window has no pin; every other block has one.
  const onScreen =
    blocks.filter((block) =>
      block.x * zoom < 1100 && block.y * zoom < 760 && (block.x + block.w) * zoom > 0 &&
      (block.y + block.h) * zoom > 0
    ).length;
  assertEquals(pins.length, onScreen, `one pin for each block on screen at zoom ${zoom}`);
  assert(onScreen >= 11, "the check has pins to look at");
  for (const [index, pin] of pins.entries()) {
    assertEquals([pin.width, pin.height], [24, 24], `24 px at ${zoom}`);
    for (const other of pins.slice(index + 1)) {
      assert(!overlaps(pin, other), `two pins overlap at zoom ${zoom}`);
    }
    for (const words of chrome) {
      assert(!overlaps(pin, words), `a pin covers the page's words or a control at ${zoom}`);
    }
  }
}

/**
 * The cost in milliseconds of 120 passes while the camera pans.
 */
function panPasses(page: PlaywrightPage): Promise<number[]> {
  return page.evaluate(
    `(() => { const times = []; for (let i = 0; i < 120; i++) { window.harness.camera.x = i * 3; window.harness.camera.y = i * 2; const t = performance.now(); window.harness.overlay.refresh(); times.push(performance.now() - t); } return times; })()`,
  );
}

Deno.test({
  name:
    "pins over the board: none covers a neighbor's words, a control or another pin, all stay 24 pixels, and a pan pass is far inside a frame",
  ignore: browser === null,
  fn: async () => {
    const served = await servePage({
      entry: "tools/devFeedback/tests/canvasBrowserEntry.ts",
      body: CHROME,
      style: "",
    });
    const context = await browser?.newContext({ viewport: { width: 1100, height: 760 } });
    const page = await context?.newPage();
    assert(page !== undefined);
    try {
      await page.goto(served.url);
      await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
      const blocks = plan();
      const shown = blocks.map((block) => ({ ...block, type: "stickyNote", text: "" }));
      await page.evaluate(
        `(() => { const h = window.harness; h.blocks.length = 0; h.blocks.push(...${
          JSON.stringify(shown)
        }); h.items.push(...${JSON.stringify(viewsOf(blocks))}); h.overlay.refresh(); })()`,
      );
      await settle(page);
      for (const zoom of [1, 0.5, 2]) await checkZoom(page, blocks, zoom);
      // A pan pass: the camera moves and the overlay draws again; the pass stays small.
      await page.evaluate("window.harness.move(0, 0, 1)");
      await settle(page);
      const sorted = [...await panPasses(page)].sort((first, second) => first - second);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      assertFasterThan(p95, 16, `a pass is under a frame (p95 ${p95} ms, max ${sorted.at(-1)} ms)`);
    } finally {
      await context?.close();
      await served.stop();
    }
  },
});

const HEADING = `
<h2 id="head" style="position:fixed;left:300px;top:200px;margin:0;font:600 20px sans-serif">Start something new</h2>
<canvas id="board" style="position:fixed;inset:0;width:100%;height:100%;z-index:-1"></canvas>`;

Deno.test({
  name: "a pin on a short heading never covers the heading's own words",
  ignore: browser === null,
  fn: async () => {
    const served = await servePage({
      entry: "tools/devFeedback/tests/canvasBrowserEntry.ts",
      body: HEADING,
      style: "",
    });
    const context = await browser?.newContext({ viewport: { width: 1100, height: 760 } });
    const page = await context?.newPage();
    assert(page !== undefined);
    try {
      await page.goto(served.url);
      await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
      const view = {
        id: "fb-000001-abcdef",
        number: 1,
        status: "open",
        generation: 0,
        receivedAt: "2026-12-06T10:00:00.000Z",
        kind: "comment",
        text: "Heading",
        capture: {
          ...capture("Heading", "#head"),
          element: { ...capture("Heading", "#head").element, tag: "h2" },
        },
        history: [],
        eventCount: 0,
      };
      await page.evaluate(
        `(() => { window.harness.items.push(${
          JSON.stringify(view)
        }); window.harness.overlay.refresh(); })()`,
      );
      await settle(page);
      const found = await page.evaluate<{ pin: Box; words: Box }>(
        `(() => { const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
          const range = document.createRange(); range.selectNodeContents(document.getElementById("head"));
          return { pin: box(${SHADOW}.querySelector(".pin").getBoundingClientRect()), words: box(range.getBoundingClientRect()) }; })()`,
      );
      // The heading is 20 px tall, so its pin is a badge on a corner or beside it, never on its words.
      assert(!overlaps(found.pin, found.words), "a pin covers the words of its own heading");
      assertEquals([found.pin.width, found.pin.height], [24, 24]);
    } finally {
      await context?.close();
      await served.stop();
    }
  },
});

const TOOLS = `
<div id="tools" style="position:fixed;left:300px;top:200px;display:flex;flex-direction:column;gap:6px">${
  [1, 2, 3, 4].map((number) =>
    `<button id="tool${number}" style="width:32px;height:32px;padding:0;border:1px solid #888;background:#fff"><svg width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#c60"/></svg></button>`
  ).join("")
}</div>
<canvas id="board" style="position:fixed;inset:0;width:100%;height:100%;z-index:-1"></canvas>`;

Deno.test({
  name:
    "pins on small tool buttons: none covers its own button's icon, none goes inside, and none covers a neighbor",
  ignore: browser === null,
  fn: async () => {
    const served = await servePage({
      entry: "tools/devFeedback/tests/canvasBrowserEntry.ts",
      body: TOOLS,
      style: "",
    });
    const context = await browser?.newContext({ viewport: { width: 1100, height: 760 } });
    const page = await context?.newPage();
    assert(page !== undefined);
    try {
      await page.goto(served.url);
      await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
      const views = [1, 2, 3, 4].map((number) => ({
        id: `fb-00000${number}-abcdef`,
        number,
        status: "open",
        generation: 0,
        receivedAt: "2026-12-06T10:00:00.000Z",
        kind: "comment",
        text: `Tool ${number}`,
        capture: capture(`Tool ${number}`, `#tool${number}`),
        history: [],
        eventCount: 0,
      }));
      await page.evaluate(
        `(() => { window.harness.items.push(...${
          JSON.stringify(views)
        }); window.harness.overlay.refresh(); })()`,
      );
      await settle(page);
      const found = await page.evaluate<{ pins: Box[]; buttons: Box[]; icons: Box[] }>(
        `(() => { const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
          return { pins: [...${SHADOW}.querySelectorAll(".pin")].filter((e) => !e.hidden).map(box),
            buttons: [...document.querySelectorAll("#tools button")].map(box),
            icons: [...document.querySelectorAll("#tools svg")].map(box) }; })()`,
      );
      // One pin per button, each 24 px, none over an icon, and at most a quarter over any button.
      assertEquals(found.pins.length, 4);
      for (const pin of found.pins) {
        assertEquals([pin.width, pin.height], [24, 24]);
        for (const icon of found.icons) assert(!overlaps(pin, icon), "a pin covers an icon");
        for (const button of found.buttons) {
          const shared =
            Math.max(0, Math.min(pin.x + 24, button.x + button.width) - Math.max(pin.x, button.x)) *
            Math.max(0, Math.min(pin.y + 24, button.y + button.height) - Math.max(pin.y, button.y));
          assert(shared <= 24 * 24 / 4, "at most a quarter of a pin is over a button");
        }
      }
    } finally {
      await context?.close();
      await served.stop();
      await browser?.close();
    }
  },
});
