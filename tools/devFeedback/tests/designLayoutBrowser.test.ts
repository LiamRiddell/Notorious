import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { PlaywrightPage } from "../../../storybook/scripts/storybookPackages.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { servePage, startBrowser } from "./browserPage.ts";

/**
 * Layout tests of the design view in a real browser (ADR-0646): the view lives in the docked panel
 * and holds at 800x700, 1280x800 and 1920x1080 in both themes, with the footer always on screen, the
 * list scrolling inside the panel, nothing clipped or overlapping, and nothing floating over the
 * picked element but its ring and its small name tag.
 */
const browser = await startBrowser();
const SHADOW = `document.getElementById("${FEEDBACK_MARKER}").shadowRoot`;
const CARD = `${SHADOW}.querySelector(".design-panel")`;

const BUTTON =
  `<button id="get-started" type="button" class="nui-button text-body-medium" data-slot="button" data-variant="default" data-size="default"><span class="nui-button__label">Get started</span></button>`;

/**
 * Where the button sits: the corner of the page the owner's report happened in, and the opposite.
 */
const CORNERS = {
  "bottom end": "right:40px;bottom:24px",
  "top start": "left:24px;top:24px",
  "middle": "left:35%;top:45%",
} as const;

const run = async <Result>(page: PlaywrightPage, script: string): Promise<Result> =>
  await page.evaluate<Result>(script);
const wait = (page: PlaywrightPage, ms: number) =>
  run(page, `new Promise((resolve) => setTimeout(resolve, ${ms}))`);
const press = (key: string, extra = "") =>
  `window.dispatchEvent(new KeyboardEvent("keydown", { key: ${
    JSON.stringify(key)
  }, ${extra} bubbles: true, composed: true }))`;

/**
 * Opens the page at a window size with the button in a corner and the dock open.
 */
async function openPage(
  width: number,
  height: number,
  corner: keyof typeof CORNERS,
  long: boolean,
  extra: { readonly body: string; readonly style: string } = { body: "", style: "" },
): Promise<{ page: PlaywrightPage; finish: () => Promise<void> }> {
  const served = await servePage({
    entry: "tools/devFeedback/tests/designBrowserEntry.ts",
    body: `<div id="app"><h1>Welcome</h1>${BUTTON}${extra.body}</div>`,
    style: `#get-started{position:fixed;${CORNERS[corner]}}${extra.style}`,
  });
  const context = await browser?.newContext({ viewport: { width, height } });
  const page = await context?.newPage();
  assert(page !== undefined);
  await page.goto(served.url);
  await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
  await run(page, `window.harness.long = ${long}`);
  // The panel docks at the end edge, as in the owner's report.
  await run(page, press("P", "altKey: true, shiftKey: true, code: 'KeyP',"));
  await page.waitForFunction(`!!${SHADOW}.querySelector(".dock")`);
  await wait(page, 450);
  return {
    page,
    finish: async () => {
      await context?.close();
      await served.stop();
    },
  };
}

/**
 * Picks the button for design with a real click on its label, the way the owner did.
 */
async function pickLabel(page: PlaywrightPage): Promise<void> {
  await run(page, press("D", "altKey: true, shiftKey: true, code: 'KeyD',"));
  // A narrow window shuts the panel while the element is picked, and the page settles.
  await wait(page, 700);
  const point = await run<{ x: number; y: number }>(
    page,
    `(() => { const r = document.querySelector("#get-started span").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(`!!${CARD}`);
  // The card's enter motion and its first measure settle.
  await wait(page, 500);
}

/**
 * Asks for variations: Enter in the brief's field.
 */
const propose = (page: PlaywrightPage): Promise<void> =>
  run(
    page,
    `${CARD}.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }))`,
  );

/**
 * What the layout test reads of the panel, in window pixels.
 */
interface Layout {
  readonly view: { readonly width: number; readonly height: number };
  readonly dock: Box;
  readonly panel: Box;
  readonly foot: Box;
  readonly body: Box;
  readonly bodyScrolls: boolean;
  readonly pageScrolls: boolean;
  readonly rows: readonly (Box & { readonly clipped: boolean })[];
  readonly chipLines: readonly number[];
  readonly detailsOffset: number | null;
  readonly ring: Box | null;
  readonly tag: Box | null;
  readonly target: Box;
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Reads the layout now.
 */
const read = (page: PlaywrightPage): Promise<Layout> =>
  run<Layout>(
    page,
    `(() => {
      const box = (element) => {
        if (element === null) return null;
        const r = element.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      };
      const root = ${SHADOW};
      const body = root.querySelector(".design-body");
      return {
        view: { width: innerWidth, height: innerHeight },
        dock: box(root.querySelector(".dock")),
        panel: box(root.querySelector(".design-panel")),
        foot: box(root.querySelector(".design-foot")),
        body: box(body),
        bodyScrolls: body.scrollHeight > body.clientHeight,
        pageScrolls: document.documentElement.scrollWidth > innerWidth,
        rows: [...root.querySelectorAll(".design-row")].map((row) => ({
          ...box(row),
          clipped: [...row.querySelectorAll(".design-row-name, .design-row-reason")].some((text) => text.scrollWidth > text.clientWidth + 1),
        })),
        chipLines: [...root.querySelectorAll(".design-uses")].map((list) => new Set([...list.children].map((chip) => chip.offsetTop)).size),
        detailsOffset: (() => {
          const toggle = root.querySelector(".design-details-toggle");
          const name = root.querySelector(".design-row[data-selected='true'] .design-row-title");
          return toggle === null || name === null ? null : toggle.getBoundingClientRect().left - name.getBoundingClientRect().left;
        })(),
        ring: box(root.querySelector(".design-ring")),
        tag: box(root.querySelector(".design-tag")),
        target: box(document.querySelector("#get-started")),
      };
    })()`,
  );

const apart = (one: Box, other: Box): boolean =>
  one.bottom <= other.top || one.top >= other.bottom || one.right <= other.left ||
  one.left >= other.right;

/**
 * The panel is whole inside the window, its footer is on screen, its rows sit inside the list and
 * are not clipped, and the page itself does not scroll sideways.
 */
function assertHolds(layout: Layout, where: string): void {
  // The panel and its footer, then each row, the chips, Details and the list, in that order.
  const { panel, foot, body, view, dock } = layout;
  assert(
    panel.left >= dock.left - 0.5 && panel.right <= dock.right + 0.5,
    `${where}: the panel is inside the dock`,
  );
  assert(panel.top >= 0 && panel.bottom <= view.height + 0.5, `${where}: the panel is on screen`);
  assert(
    foot.bottom <= view.height + 0.5 && foot.top >= body.bottom - 0.5,
    `${where}: the footer is on screen below the list`,
  );
  assert(!layout.pageScrolls, `${where}: the page does not scroll sideways`);
  for (const [index, row] of layout.rows.entries()) {
    assert(
      row.left >= body.left - 0.5 && row.right <= body.right + 0.5,
      `${where}: row ${index} is inside the list`,
    );
    assert(!row.clipped, `${where}: row ${index} text is not clipped`);
  }
  assert(
    layout.chipLines.every((lines) => lines <= 2),
    `${where}: chips take at most two lines: ${layout.chipLines}`,
  );
  assert(
    layout.detailsOffset === null || Math.abs(layout.detailsOffset) <= 1,
    `${where}: Details starts at the text column: ${layout.detailsOffset}`,
  );
  assert(
    !layout.bodyScrolls || body.bottom <= foot.top + 0.5,
    `${where}: a long list scrolls inside the panel`,
  );
}

/**
 * Nothing but the ring and the tag marks the element: the tag is clear of it, the ring has no fill.
 */
function assertElementFree(layout: Layout, where: string): void {
  assert(layout.tag !== null && layout.ring !== null, `${where}: the ring and the tag are drawn`);
  assert(apart(layout.tag, layout.target), `${where}: the tag stays off the element`);
  // The element is in the part of the window the panel leaves: on screen and never under the panel.
  const { target, view, dock } = layout;
  assert(
    target.left >= 0 && target.top >= 0 && target.right <= view.width &&
      target.bottom <= view.height,
    `${where}: the element is on screen`,
  );
  assert(
    apart(target, dock),
    `${where}: the element ${JSON.stringify(target)} is not under the panel ${
      JSON.stringify(dock)
    }`,
  );
}

const cornerNames: readonly (keyof typeof CORNERS)[] = ["bottom end", "top start", "middle"];

const sizes: readonly (readonly [number, number])[] = [[800, 700], [1280, 800], [1920, 1080]];

for (const [width, height] of sizes) {
  for (const theme of ["light", "dark"] as const) {
    for (const corner of cornerNames) {
      Deno.test({
        name:
          `design view layout at ${width}x${height} in ${theme}, button at the ${corner}: the panel holds in every phase and nothing covers the element`,
        ignore: browser === null,
        fn: async () => {
          const where = `${width}x${height} ${theme} ${corner}`;
          const { page, finish } = await openPage(width, height, corner, false);
          try {
            await run(page, `document.documentElement.setAttribute("data-theme", "${theme}")`);
            await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
            await pickLabel(page);
            assertHolds(await read(page), `${where} brief`);
            await run(page, `window.harness.phase = "generating"`);
            await propose(page);
            await page.waitForFunction(`${CARD}?.dataset.phase === "generating"`);
            await wait(page, 300);
            assertHolds(await read(page), `${where} generating`);
            await run(page, `window.harness.phase = "ready"`);
            await page.waitForFunction(`${CARD}?.dataset.phase === "ready"`, undefined, {
              timeout: 8_000,
            });
            await wait(page, 700);
            for (const key of ["2", "0", "1"]) {
              await run(page, press(key));
              await wait(page, 250);
              const layout = await read(page);
              assertHolds(layout, `${where} key ${key}`);
              assertElementFree(layout, `${where} key ${key}`);
            }
            // The Details disclosure grows the selected row inside the list; the footer stays.
            await run(
              page,
              `${CARD}.querySelector(".design-details button, button[aria-expanded]")?.click()`,
            );
            await wait(page, 300);
            assertHolds(await read(page), `${where} details open`);
            const words = await run<string>(page, `${CARD}.textContent`);
            assert(
              !words.includes("null") && !words.includes("undefined"),
              `${where}: no stray words: ${words}`,
            );
            await run(page, press("Escape"));
            await run(page, press("Escape"));
          } finally {
            await finish();
          }
        },
      });
    }
  }
}

Deno.test({
  name:
    "design view: the inbox Working pill is the kit's warning tone, and the comment box keeps clear of the panel",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage(1092, 1095, "bottom end", false);
    try {
      await pickLabel(page);
      await propose(page);
      await page.waitForFunction(`${CARD}?.dataset.phase === "generating"`);
      await wait(page, 600);
      // The view holds the thread while it is open; the inbox lists it again once it closes.
      await run(page, press("Escape"));
      await wait(page, 600);
      const pills = await run<{ words: string; tone: string | null }[]>(
        page,
        `[...${SHADOW}.querySelectorAll(".log .nui-badge")].map((badge) => ({ words: badge.textContent, tone: badge.dataset.tone ?? null }))`,
      );
      const working = pills.find((pill) => pill.words === "Working");
      assert(working !== undefined, "the thread shows a Working pill");
      assertEquals(working.tone, "warning");
      assertNotEquals(working.tone, "assistant");
      // The settled design thread is reopened while variations wait: its pill says so, calmly.
      await run(
        page,
        `window.harness.items[0].status = "reopened"; window.harness.items[0].history.push({ kind: "reopened", by: "dev loop", text: "", at: "2026-12-14T10:05:00.000Z" }); window.harness.overlay.refresh()`,
      );
      await wait(page, 600);
      const waiting = await run<{ words: string; tone: string | null }[]>(
        page,
        `[...${SHADOW}.querySelectorAll(".log .nui-badge")].map((badge) => ({ words: badge.textContent, tone: badge.dataset.tone ?? null }))`,
      );
      const pick = waiting.find((pill) => pill.words === "Pick a variation");
      assert(
        pick !== undefined,
        `a design thread waiting on a pick says so: ${JSON.stringify(waiting)}`,
      );
      assertEquals(pick.tone, "info");
      assert(!waiting.some((pill) => pill.words === "Reopened"));
      // A plain pick opens the comment box, which also stays out of the panel.
      await run(page, press("F", "altKey: true, shiftKey: true, code: 'KeyF',"));
      const point = await run<{ x: number; y: number }>(
        page,
        `(() => { const r = document.querySelector("#get-started span").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      );
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForFunction(`!!${SHADOW}.querySelector(".box")`);
      await wait(page, 500);
      const box = await run<{ right: number; dock: number; about: string }>(
        page,
        `(() => ({ right: ${SHADOW}.querySelector(".box").getBoundingClientRect().right, dock: ${SHADOW}.querySelector(".dock").getBoundingClientRect().left, about: ${SHADOW}.querySelector(".box .about-label").textContent }))()`,
      );
      assert(box.right <= box.dock + 0.5, "the comment box is clear of the panel");
      assertEquals(box.about, "Button · Get started");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "pins: several threads on one element are one pin with a count, above the element, at its size, and its card lists them newest first",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage(1092, 1095, "bottom end", false);
    try {
      await pickLabel(page);
      await propose(page);
      await page.waitForFunction(`${CARD}?.dataset.phase === "generating"`);
      await wait(page, 600);
      await run(page, press("Escape"));
      // Two more threads on the same element, as a second and a third comment would make.
      await run(
        page,
        `(async () => { const first = window.harness.items[0]; for (const [id, number] of [["fb-00000a-abcdef", 2], ["fb-00000b-abcdef", 3]]) window.harness.items.push({ ...structuredClone(first), id, number, status: "open" }); await window.harness.overlay.refresh(); })()`,
      );
      await run(page, press("P", "altKey: true, shiftKey: true, code: 'KeyP',"));
      await wait(page, 900);
      const pins = await run<
        {
          left: number;
          top: number;
          right: number;
          bottom: number;
          words: string;
          hidden: boolean;
        }[]
      >(
        page,
        `[...${SHADOW}.querySelectorAll(".pin")].map((pin) => { const r = pin.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, words: pin.textContent, hidden: pin.hidden }; })`,
      );
      const shown = pins.filter((pin) => !pin.hidden);
      assertEquals(pins.length, 3, "a pin is kept for each thread");
      assertEquals(shown.length, 1, "the threads share one pin on screen");
      assertEquals(shown[0]?.words, "3", "it shows how many threads it holds");
      assertEquals(shown.map((pin) => pin.right - pin.left), [24], "it holds its size");
      const target = await run<{ top: number }>(
        page,
        `(() => { const r = document.querySelector("#get-started").getBoundingClientRect(); return { top: r.top }; })()`,
      );
      // The button is small, so its pin is a badge on its top end corner: at most half of it dips below the top edge.
      assert((shown[0]?.top ?? Infinity) < target.top, "the pin sits above the element");
      assert(
        (shown[0]?.bottom ?? Infinity) <= target.top + 12,
        "and never deeper than a corner badge",
      );
      await run(page, `${SHADOW}.querySelector(".pin:not([hidden])").click()`);
      await page.waitForFunction(`!!${SHADOW}.querySelector(".popover [data-group-list]")`);
      const numbers = await run<string[]>(
        page,
        `[...${SHADOW}.querySelectorAll(".popover [data-group-list] .number")].map((number) => number.textContent)`,
      );
      assertEquals(numbers, ["3", "2", "1"], "the card lists the threads, newest first");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "name tag: it keeps off a pin and off page text when there is room elsewhere, above, then below, then beside",
  ignore: browser === null,
  fn: async () => {
    // A line of text right above the button, so the tag's first place would cover it.
    const text = {
      body: `<p id="line">A line of words that sits right above the button</p>`,
      style: `#line{position:fixed;left:35%;top:calc(45% - 30px);margin:0;white-space:nowrap}`,
    };
    const { page, finish } = await openPage(1280, 800, "middle", false, text);
    try {
      await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
      await pickLabel(page);
      await propose(page);
      await page.waitForFunction(`${CARD}?.dataset.phase === "generating"`);
      await run(page, `window.harness.phase = "ready"`);
      await page.waitForFunction(`${CARD}?.dataset.phase === "ready"`, undefined, {
        timeout: 8_000,
      });
      await wait(page, 600);
      const placed = await run<{ side: string; tag: Box; line: Box }>(
        page,
        `(() => { const r = (e) => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; };
          const range = document.createRange(); range.selectNodeContents(document.getElementById("line"));
          const tag = ${SHADOW}.querySelector(".design-tag");
          return { side: tag.dataset.side, tag: r(tag), line: r(range) }; })()`,
      );
      assert(
        apart(placed.tag, placed.line),
        `the tag keeps off the text: ${JSON.stringify(placed)}`,
      );
      assertNotEquals(placed.side, "above", "the text is above, so the tag is elsewhere");
      // A pin on the element: another thread on it, drawn above the element's corner.
      await run(page, press("Escape"));
      await wait(page, 400);
      await pickLabel(page);
      await propose(page);
      await run(page, `window.harness.phase = "ready"`);
      await page.waitForFunction(`${CARD}?.dataset.phase === "ready"`, undefined, {
        timeout: 8_000,
      });
      await run(
        page,
        `(async () => { const first = window.harness.items[0]; window.harness.items.push({ ...structuredClone(first), id: "fb-00000a-abcdef", number: 2, status: "open" }); await window.harness.overlay.refresh(); })()`,
      );
      await wait(page, 900);
      const withPin = await run<{ tag: Box; pins: Box[] }>(
        page,
        `(() => { const r = (e) => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; };
          return { tag: r(${SHADOW}.querySelector(".design-tag")), pins: [...${SHADOW}.querySelectorAll(".pin")].map(r) }; })()`,
      );
      assert(withPin.pins.length >= 1, "the other thread has its pin");
      for (const pin of withPin.pins) {
        assert(
          apart(withPin.tag, pin),
          `the tag keeps off the pin ${JSON.stringify(pin)}: ${JSON.stringify(withPin.tag)}`,
        );
      }
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "thumbnails: every row is scaled by the same factor, so a bigger look reads bigger than the original",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage(1280, 800, "middle", false);
    try {
      await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
      await pickLabel(page);
      await propose(page);
      await run(page, `window.harness.phase = "ready"`);
      await page.waitForFunction(`${CARD}?.dataset.phase === "ready"`, undefined, {
        timeout: 8_000,
      });
      await wait(page, 800);
      const scales = await run<number[]>(
        page,
        `[...${CARD}.querySelectorAll(".design-thumb")].map((thumb) => { const fit = thumb.shadowRoot.querySelector("[data-nv-fit]"); const m = new DOMMatrix(getComputedStyle(fit).transform); return Math.round(m.a * 1000) / 1000; })`,
      );
      assert(scales.length >= 2, "there are thumbnails");
      assert(scales.every((scale) => scale === scales[0]), `one shared scale: ${scales}`);
      // A look that makes the element bigger draws bigger than the original in its cell.
      const widths = await run<number[]>(
        page,
        `[...${CARD}.querySelectorAll(".design-thumb")].map((thumb) => thumb.shadowRoot.querySelector("[data-nv-copy]").getBoundingClientRect().width)`,
      );
      const largest = Math.max(...widths);
      assert(
        largest > (widths[0] ?? 0) || widths.every((width) => width === widths[0]),
        `sizes: ${widths}`,
      );
    } finally {
      await finish();
    }
  },
});

/**
 * What the narrow layout test reads: the rows' stacking, the clamp, the chips and the hint.
 */
interface NarrowRead {
  readonly panelWidth: number;
  readonly rows: readonly {
    readonly thumbWidth: number;
    readonly rowWidth: number;
    readonly thumbAboveTitle: boolean;
    readonly keyOnTitleLine: boolean;
    readonly reasonLines: number;
    readonly chipsCut: boolean;
    readonly chipsEllipsis: boolean;
    readonly chipTexts: readonly string[];
  }[];
  readonly hint: string;
  readonly hintLines: number;
  readonly hintOverflows: boolean;
  readonly hintFree: boolean;
  readonly quoteInList: boolean;
}

Deno.test({
  name:
    "narrow panel: rows stack with a full width thumbnail, the reason clamps to two lines, no chip is cut, the hint holds one line, and a chosen row scrolls whole into view under the brief",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage(800, 700, "bottom end", true);
    try {
      await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
      await pickLabel(page);
      const brief =
        "Make it feel calmer and more premium, with a stronger hierarchy and a clear accent";
      await run(
        page,
        `(() => { const area = ${CARD}.querySelector("textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(area, ${
          JSON.stringify(brief)
        }); area.dispatchEvent(new Event("input", { bubbles: true })); })()`,
      );
      await wait(page, 200);
      await propose(page);
      await run(page, `window.harness.phase = "ready"`);
      await page.waitForFunction(`${CARD}?.dataset.phase === "ready"`, undefined, {
        timeout: 8_000,
      });
      await wait(page, 800);
      const read = await run<NarrowRead>(
        page,
        `(() => {
          const root = ${SHADOW};
          const line = (element) => parseFloat(getComputedStyle(element).lineHeight);
          const hint = [...root.querySelectorAll(".design-hint span")].find((each) => getComputedStyle(each).display !== "none");
          return {
            panelWidth: root.querySelector(".design-panel").getBoundingClientRect().width,
            rows: [...root.querySelectorAll(".design-row")].map((row) => {
              const thumb = row.querySelector(".design-thumb").getBoundingClientRect();
              const title = row.querySelector(".design-row-title").getBoundingClientRect();
              const key = row.querySelector(".design-key").getBoundingClientRect();
              const reason = row.querySelector(".design-row-reason");
              const list = row.querySelector(".design-uses");
              return {
                thumbWidth: thumb.width,
                rowWidth: row.getBoundingClientRect().width,
                thumbAboveTitle: thumb.bottom <= title.top + 0.5,
                keyOnTitleLine: Math.abs((key.top + key.bottom) / 2 - (title.top + title.bottom) / 2) <= line(reason) ,
                reasonLines: Math.round(reason.getBoundingClientRect().height / line(reason)),
                chipsCut: list === null ? false : [...list.children].some((chip) => chip.getBoundingClientRect().right > list.getBoundingClientRect().right + 1),
                chipTexts: list === null ? [] : [...list.children].map((chip) => chip.textContent),
                chipsEllipsis: list === null ? false : [...list.querySelectorAll(".nui-badge")].some((badge) => getComputedStyle(badge).textOverflow === "ellipsis" || badge.scrollWidth > badge.clientWidth + 1),
              };
            }),
            hint: hint.textContent,
            hintLines: Math.round(hint.getBoundingClientRect().height / line(hint)),
            hintFree: (() => { const h = hint.getBoundingClientRect(); const b = root.querySelector(".design-foot-row .nui-button")?.getBoundingClientRect(); return b === undefined || h.right <= b.left + 0.5 || h.bottom <= b.top + 0.5 || h.top >= b.bottom - 0.5; })(),
            hintOverflows: hint.scrollWidth > hint.parentElement.clientWidth + 1,
            quoteInList: root.querySelector(".design-body").contains(root.querySelector(".design-quote")),
          };
        })()`,
      );
      assert(read.panelWidth < 336, `the panel is narrow: ${read.panelWidth}`);
      assert(read.quoteInList, "the brief quote scrolls with the list");
      for (const [index, row] of read.rows.entries()) {
        assert(row.thumbWidth >= row.rowWidth - 24, `row ${index}: the thumbnail is full width`);
        assert(row.thumbAboveTitle, `row ${index}: the thumbnail is above the title`);
        assert(row.keyOnTitleLine, `row ${index}: the key badge shares the title line`);
        assert(row.reasonLines <= 2, `row ${index}: the reason clamps to two lines`);
        assert(!row.chipsCut && !row.chipsEllipsis, `row ${index}: no chip is cut`);
      }
      // The test is not vacuous: some row keeps a real chip, not only a count.
      assert(
        read.rows.some((row) => row.chipTexts.some((text) => !text.startsWith("+"))),
        `a chip is shown: ${JSON.stringify(read.rows.map((row) => row.chipTexts))}`,
      );
      assertEquals(read.hint, `0\u2013${read.rows.length - 1} or ↑↓ · Enter picks`);
      assertEquals(read.hintLines, 1);
      assert(!read.hintOverflows, "the hint does not overflow");
      assert(read.hintFree, "the Pick button does not cover the hint");
      // A round opens at the top: the list is not scrolled and Original is wholly in view.
      const opened = await run<{ top: number; originalVisible: boolean }>(
        page,
        `(() => { const root = ${SHADOW}; const body = root.querySelector(".design-body"); const first = root.querySelector(".design-row").getBoundingClientRect(); const box = body.getBoundingClientRect(); return { top: body.scrollTop, originalVisible: first.top >= box.top - 0.5 && first.bottom <= box.bottom + 0.5 }; })()`,
      );
      assertEquals(opened.top, 0, "the list opens from the top");
      assert(opened.originalVisible, "Original is whole in view when the round opens");
      // Each row chosen by its key is whole inside the list, and its title is not under anything.
      for (let place = 0; place < read.rows.length; place += 1) {
        await run(page, press(String(place), `code: "Digit${place}",`));
        await wait(page, 450);
        const shown = await run<{ whole: boolean; titleFree: boolean; selected: string }>(
          page,
          `(() => {
            const root = ${SHADOW};
            const body = root.querySelector(".design-body").getBoundingClientRect();
            const row = root.querySelector(".design-row[data-selected='true']");
            const box = row.getBoundingClientRect();
            const title = row.querySelector(".design-row-title").getBoundingClientRect();
            const hit = root.elementFromPoint(title.left + 4, (title.top + title.bottom) / 2);
            return {
              selected: row.dataset.place,
              whole: box.top >= body.top - 0.5 && (box.bottom <= body.bottom + 0.5 || box.height > body.height),
              titleFree: hit !== null && row.contains(hit) && title.top >= body.top - 0.5,
            };
          })()`,
        );
        assertEquals(shown.selected, String(place));
        assert(shown.whole, `row ${place} is whole inside the list`);
        assert(shown.titleFree, `row ${place}: the title is in view and nothing covers it`);
      }
    } finally {
      await finish();
    }
  },
});
