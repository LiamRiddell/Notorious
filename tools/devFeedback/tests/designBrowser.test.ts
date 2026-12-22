import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { PlaywrightPage } from "../../../storybook/scripts/storybookPackages.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { servePage as servePageOf, startBrowser } from "./browserPage.ts";
import { assertFasterThan } from "#test-kit";

/**
 * The design view in a real browser (ADR-0646): nothing floats over the picked element, the option
 * rows wear their variation on the live element by click, number and arrow, the footer stays in view,
 * and Esc puts the original back. The page is the real overlay on a stand-in server and loop.
 */
const browser = await startBrowser();
const SHADOW = `document.getElementById("${FEEDBACK_MARKER}").shadowRoot`;
const PANEL = `${SHADOW}.querySelector(".design-panel")`;
const ROWS = `${PANEL}.querySelectorAll(".design-options .design-row:not([data-skeleton])")`;

/**
 * The design test's page: one plain button the view can vary.
 */
const servePage = () =>
  servePageOf({
    entry: "tools/devFeedback/tests/designBrowserEntry.ts",
    body:
      `<div id="app"><button id="target" class="target" data-slot="button" data-variant="default" data-size="default">Target</button></div>`,
    // The target is styled by a class, as the app's components are; a variation outweighs it.
    style:
      `.target{padding:var(--space-2);background-color:var(--secondary);color:var(--secondary-foreground);border:0;border-radius:var(--radius-md);font:inherit}.target:hover{background-color:var(--accent)}.target[data-variant="outline"]{border:3px solid rgb(255,0,0)}.target[data-size="lg"]{padding:var(--space-6)}`,
  });

const run = async <Result>(page: PlaywrightPage, script: string): Promise<Result> =>
  await page.evaluate<Result>(script);
const wait = (page: PlaywrightPage, ms: number) =>
  run(page, `new Promise((resolve) => setTimeout(resolve, ${ms}))`);
const press = (key: string, extra = "") =>
  `window.dispatchEvent(new KeyboardEvent("keydown", { key: ${
    JSON.stringify(key)
  }, ${extra} bubbles: true, composed: true }))`;
const background = `getComputedStyle(document.getElementById("target")).backgroundColor`;
const scope = `document.getElementById("target").getAttribute("data-nv")`;
const attribute = (name: string, element = `document.getElementById("target")`) =>
  `${element}.getAttribute(${JSON.stringify(name)})`;

/**
 * Opens the page, waits for the overlay, and answers a finish that closes everything.
 */
async function openPage(
  viewport = { width: 1200, height: 800 },
): Promise<{ page: PlaywrightPage; finish: () => Promise<void> }> {
  const served = await servePage();
  const context = await browser?.newContext({ viewport });
  const page = await context?.newPage();
  assert(page !== undefined);
  await page.goto(served.url);
  await page.waitForFunction(`!!document.getElementById("${FEEDBACK_MARKER}")`);
  await run(page, "window.__stayed = true");
  return {
    page,
    finish: async () => {
      await context?.close();
      await served.stop();
    },
  };
}

/**
 * Picks the target with a real click while design mode's pick is on, and answers once the view shows.
 */
async function pickTarget(page: PlaywrightPage): Promise<void> {
  await run(page, press("D", "altKey: true, shiftKey: true, code: 'KeyD',"));
  assertEquals(await run(page, "window.harness.overlay.picking"), true, "Alt+Shift+D picks");
  const box = await run<{ x: number; y: number }>(
    page,
    `(() => { const r = document.getElementById("target").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(`!!${PANEL}`);
}

const setBrief = (words: string) =>
  `(() => { const field = ${PANEL}.querySelector("textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, ${
    JSON.stringify(words)
  }); field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true })); })()`;
const enterInBrief =
  `${PANEL}.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }))`;
const NOTE = `${PANEL}.querySelector("[data-design-note] input")`;
const setNote = (words: string) =>
  `(() => { const field = ${NOTE}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${
    JSON.stringify(words)
  }); field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true })); })()`;

/**
 * Opens the view on the target and has the first round arrive, with motion off so every step is at once.
 */
async function readyRound(page: PlaywrightPage): Promise<void> {
  await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
  await pickTarget(page);
  await run(page, enterInBrief);
  await wait(page, 100);
  await run(page, `window.harness.phase = "ready"`);
  await page.waitForFunction(`${PANEL}?.dataset.phase === "ready"`);
  await wait(page, 300);
}

/**
 * Picks the shown place with Enter, follows the thread to the written source and closes the view
 * with Esc, checking that no `data-nv` and no stylesheet are left at either step.
 */
async function pickAndClose(page: PlaywrightPage): Promise<void> {
  await run(page, press("Enter"));
  await wait(page, 100);
  assertEquals(
    await run(page, "window.harness.calls.at(-1)"),
    "pick:fb-000009-abcdef:fb-000009-abcdef-r1-v2",
  );
  assertEquals(await run(page, `${PANEL}.dataset.phase`), "picking");
  // The chosen look is its own selected row and no skeleton stands in for it.
  assertEquals(
    await run(page, `${PANEL}.querySelectorAll("[data-writing] .design-row").length`),
    1,
  );
  assertEquals(
    await run(page, `${PANEL}.querySelectorAll(".design-row[data-skeleton]").length`),
    0,
  );
  assert(
    (await run<string>(page, `${PANEL}.querySelector(".design-working").textContent`)).includes(
      "Writing",
    ),
  );
  await run(page, `window.harness.phase = "applied"`);
  await page.waitForFunction(`${PANEL}?.dataset.phase === "applied"`, undefined, {
    timeout: 8_000,
  });
  assertEquals(await run(page, scope), null, "no data-nv is left once the source holds the change");
  assertEquals(await run(page, "document.adoptedStyleSheets.length"), 0, "no stylesheet is left");
  await run(page, press("Escape"));
  await wait(page, 400);
  assertEquals(await run(page, `${PANEL}`), null, "Esc closes the view");
}

Deno.test({
  name:
    "design view in a browser: the brief, the waiting skeleton and the ready list leave the element uncovered, each row with its own thumbnail",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
      await pickTarget(page);
      // The brief is in the docked panel, which opened for the pick; nothing floats on the page.
      await page.mouse.move(2, 2);
      assertEquals(await run(page, `${PANEL}.dataset.phase`), "brief");
      assertEquals(
        await run(page, `!!${PANEL}.closest(".dock")`),
        true,
        "the view is in the panel",
      );
      assertEquals(
        await run(
          page,
          `${SHADOW}.querySelectorAll(".design, .design-compare, .popover, .box").length`,
        ),
        0,
        "no card, no side by side layer, no box",
      );
      assert(
        await run(page, `${SHADOW}.activeElement?.tagName === "TEXTAREA"`),
        "focus is in the brief",
      );
      await run(page, setBrief("calmer and denser"));
      await run(page, enterInBrief);
      await wait(page, 100);
      assertEquals(
        await run(page, "window.harness.calls[0]"),
        "submit:3:Design mode: propose 3 variation(s) of this element. Brief: calmer and denser",
      );
      // While the agent works the list shows skeleton rows in its final layout, and its step.
      assertEquals(await run(page, `${PANEL}.dataset.phase`), "generating");
      assertEquals(
        await run(page, `${PANEL}.querySelectorAll(".design-row[data-skeleton]").length`),
        4,
      );
      assertEquals(await run(page, `${PANEL}.querySelectorAll(".design-row").length`), 4);
      assert(
        (await run<string>(page, `${PANEL}.textContent`)).includes("Reading Button.tsx"),
        "the thread's step is shown",
      );
      assertEquals(await run(page, scope), null, "nothing is worn while the agent works");
      const waitingHeight = await run<number>(
        page,
        `${PANEL}.querySelector(".design-options").offsetHeight`,
      );

      // The round arrives: the first variation is worn at once, the sheet is one adopted sheet.
      const original = await run<string>(page, background);
      await run(page, `window.harness.phase = "ready"`);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "ready"`);
      await wait(page, 400);
      assert((await run<string>(page, scope)).endsWith("-r1-v1"), "variation A is worn");
      assertNotEquals(await run(page, background), original, "A changed the computed style");
      assertEquals(await run(page, "document.adoptedStyleSheets.length"), 1);
      assertEquals(await run(page, `${ROWS}.length`), 4, "the original and three variations");
      // Skeleton rows were the final layout: the list is as tall as it was while waiting.
      const readyHeight = await run<number>(
        page,
        `${PANEL}.querySelector(".design-options").offsetHeight`,
      );
      assert(
        Math.abs(readyHeight - waitingHeight) <= 40,
        `the list did not jump: ${waitingHeight} then ${readyHeight}`,
      );
      // Each row has a drawn thumbnail: the original plain, each variation wearing its own scope.
      const thumbs = await run<(string | null)[]>(
        page,
        `[...${ROWS}].map((row) => row.querySelector(".design-thumb").shadowRoot?.querySelector("[data-nv-copy]")?.getAttribute("data-nv") ?? "none")`,
      );
      assertEquals(thumbs[0], "none", "the original's thumbnail wears no scope");
      assert(
        thumbs.slice(1).every((one, index) => one?.endsWith(`-r1-v${index + 1}`) === true),
        `each thumbnail wears its variation: ${JSON.stringify(thumbs)}`,
      );
      // No design layer covers the element: the point over it is the element itself, and the only
      // things drawn over the page are the ring and the tag, which take no click.
      const covered = await run<{ top: string; ring: string; tag: string; side: string }>(
        page,
        `(() => { const r = document.getElementById("target").getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return { top: top?.id ?? top?.tagName ?? "", ring: getComputedStyle(${SHADOW}.querySelector(".design-ring")).pointerEvents,
            tag: ${SHADOW}.querySelector(".design-tag").textContent, side: ${SHADOW}.querySelector(".design-tag").dataset.side }; })()`,
      );
      assertEquals(covered.top, "target", "the element is under the point, not a card");
      assertEquals(covered.ring, "none");
      assert(covered.tag.includes("Button") && covered.tag.includes("A: Ink fill"), covered.tag);
      assertEquals(covered.side, "above");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: a row click, numbers and arrows wear a variation in under 100 ms and the tag follows",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
      const original = await run<string>(page, background);
      await readyRound(page);
      await page.mouse.move(2, 2);
      // A click on a row wears it on the live element, and the row carries the accent ring.
      await run(page, `${ROWS}[2].click()`);
      assert((await run<string>(page, scope)).endsWith("-r1-v2"), "clicking row B wears B");
      assertEquals(await run(page, `${ROWS}[2].getAttribute("aria-selected")`), "true");
      assertEquals(await run(page, `${ROWS}[1].getAttribute("aria-selected")`), "false");
      assert(
        (await run<string>(page, `${SHADOW}.querySelector(".design-tag").textContent`)).includes(
          "B: Round pill",
        ),
        "the tag follows the look shown",
      );

      // Switching is one attribute: reduced motion makes it a jump, timed end to end.
      const timed = await run<{ ms: number; changed: boolean; scope: string }>(
        page,
        `(() => { const before = ${background}; const start = performance.now(); ${
          press("3")
        }; const after = ${background}; return { ms: performance.now() - start, changed: before !== after, scope: ${scope} }; })()`,
      );
      assert(timed.changed, "key 3 changed the computed style at once");
      assert(timed.ms < 100, `the switch took ${timed.ms} ms`);
      assert(timed.scope.endsWith("-r1-v3"));
      const keys = await run<string[]>(
        page,
        `(() => { const seen = []; for (const key of ["0", "ArrowDown", "ArrowDown", "ArrowUp", "2"]) { window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true })); seen.push(${scope}.split("-").at(-1)); } return seen; })()`,
      );
      assertEquals(keys, ["v0", "v1", "v2", "v1", "v2"]);
      await run(page, press("0"));
      assertEquals(await run(page, background), original, "0 shows the original");
      await run(page, press("ArrowUp"));
      assert(
        (await run<string>(page, scope)).endsWith("-r1-v3"),
        "Up wraps from the original to the last",
      );
      await run(page, press("ArrowDown"));
      assert((await run<string>(page, scope)).endsWith("-r1-v0"), "Down wraps to the original");
      // A digit beyond the round, a modified key and the old sideways arrows do nothing.
      await run(page, press("5"));
      await run(page, press("1", "ctrlKey: true,"));
      await run(page, press("ArrowRight"));
      await run(page, press("c"));
      assert((await run<string>(page, scope)).endsWith("-r1-v0"));
      assertEquals(
        await run(page, `${SHADOW}.querySelectorAll(".design-compare").length`),
        0,
        "C opens nothing",
      );

      // No build, no reload, no request: the page is the page we started with.
      assertEquals(await run(page, "window.__stayed"), true);
      assertEquals(
        await run(page, "window.harness.calls.some((call) => call === 'reload')"),
        false,
      );

      // With motion on, a switch is a transition timed by the swap token, not a jump.
      await run(page, `document.documentElement.removeAttribute("data-reduced-motion")`);
      await run(page, press("1"));
      await wait(page, 500);
      const settled1 = await run<string>(page, background);
      const motionMs = await run<number>(
        page,
        `(() => { const start = performance.now(); ${
          press("2")
        }; return performance.now() - start; })()`,
      );
      assertFasterThan(motionMs, 50, `the switch with motion on took ${motionMs} ms`);
      await wait(page, 600);
      assertNotEquals(settled1, await run(page, background));

      await pickAndClose(page);
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: Esc puts the original back and leaves no stylesheet and no data-nv, a refusal is told in the panel",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
      const before = await run<string>(page, background);
      await pickTarget(page);
      // The pointer leaves the element: over it the kit's hover look would be read, not the rest look.
      await page.mouse.move(2, 2);
      await run(page, `window.harness.phase = "ready"`);
      await run(page, enterInBrief);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "ready"`, undefined, {
        timeout: 8_000,
      });
      await wait(page, 300);
      assert((await run<string>(page, scope)) !== null);
      assertNotEquals(await run(page, background), before, "a variation is worn");
      await run(page, press("Escape"));
      await wait(page, 400);
      assertEquals(await run(page, "window.harness.calls.at(-1)"), "discard:fb-000009-abcdef");
      assertEquals(await run(page, scope), null);
      assertEquals(await run(page, background), before, "the original is back");
      assertEquals(await run(page, "document.adoptedStyleSheets.length"), 0);
      assertEquals(
        await run(page, `document.querySelectorAll("[data-nv], style[data-nv-sheet]").length`),
        0,
      );
      assertEquals(await run(page, PANEL), null);
      assertEquals(
        await run(page, `${SHADOW}.querySelector(".design-ring")`),
        null,
        "the ring is gone",
      );
      assertEquals(
        await run(page, `${SHADOW}.querySelector(".design-tag")`),
        null,
        "the tag is gone",
      );

      // A reply the server refused is told in plain words in the panel, and nothing is worn.
      await run(page, `window.harness.phase = "refused"`);
      await pickTarget(page);
      await run(page, enterInBrief);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "refused"`, undefined, {
        timeout: 8_000,
      });
      assert(
        (await run<string>(page, `${PANEL}.textContent`)).includes(
          "did not propose any variations",
        ),
      );
      assertEquals(await run(page, scope), null);
      await run(page, press("1"));
      assertEquals(await run(page, scope), null, "keys 1 to 5 do nothing without a round");
      await run(page, press("Escape"));
      await wait(page, 400);
      assertEquals(await run(page, PANEL), null);
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: a note from the footer makes round two named after its base, Esc clears the note before it closes the view",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await readyRound(page);
      await run(page, press("2"));
      // R moves focus to the footer's revise field, which is always there; Enter sends from B.
      assertEquals(await run(page, `!!${NOTE}`), true, "the revise field is always in the footer");
      await run(page, press("r"));
      await wait(page, 100);
      assert(await run(page, `${SHADOW}.activeElement === ${NOTE}`), "focus is in the note");
      await run(page, setNote("calmer, keep the ink"));
      // Esc clears the words first, the view stays; the words are typed again and sent.
      await run(
        page,
        `${NOTE}.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }))`,
      );
      await wait(page, 100);
      assertEquals(await run(page, `${NOTE}.value`), "", "the first Esc clears the note");
      assertEquals(await run(page, `${PANEL}.dataset.phase`), "ready", "the view stays");
      await run(page, setNote("calmer, keep the ink"));
      await run(
        page,
        `${NOTE}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }))`,
      );
      await wait(page, 100);
      assertEquals(
        await run(page, "window.harness.calls.at(-1)"),
        "revise:fb-000009-abcdef-r1-v2:calmer, keep the ink",
      );
      assertEquals(await run(page, `${PANEL}.dataset.phase`), "generating");
      assertEquals(
        await run(page, `${PANEL}.querySelector(".design-crumb").textContent`),
        "Design · round 2",
        "the head names the round being made",
      );
      assert((await run<string>(page, scope)).endsWith("-r1-v2"), "the look stays worn meanwhile");
      await run(page, `window.harness.stage = 2`);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "ready"`, undefined, {
        timeout: 8_000,
      });
      await wait(page, 300);
      const words = await run<string>(page, `${PANEL}.textContent`);
      for (
        const label of ["Round 1", "Round 2", "B1", "B2", "Calm ink fill", "calmer, keep the ink"]
      ) {
        assert(words.includes(label), `the panel shows ${label}`);
      }
      assert((await run<string>(page, scope)).endsWith("-r2-v1"), "the first of round 2 is worn");
      // An earlier round is shown again from the list of rounds, and its look is worn.
      await run(
        page,
        `[...${PANEL}.querySelectorAll("[role=radio]")].find((one) => one.textContent === "Round 1").click()`,
      );
      await page.waitForFunction(
        `document.getElementById("target").getAttribute("data-nv")?.includes("-r1-")`,
      );
      await run(page, press("Escape"));
      await wait(page, 400);
      assertEquals(await run(page, PANEL), null, "Esc with an empty note closes the view");
      assertEquals(await run(page, scope), null, "no data-nv is left");
      assertEquals(
        await run(page, "document.adoptedStyleSheets.length"),
        0,
        "no stylesheet is left",
      );
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name: "revise note: a second Enter while the first is on its way sends nothing more",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `window.harness.delay = 300`);
      await readyRound(page);
      await run(page, press("r"));
      await wait(page, 100);
      await run(page, setNote("calmer"));
      await run(
        page,
        `(() => { const enter = () => ${NOTE}?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
          enter(); enter(); })()`,
      );
      await wait(page, 500);
      const sent = await run<number>(
        page,
        `window.harness.calls.filter((call) => call.startsWith("revise:")).length`,
      );
      assertEquals(sent, 1, "one note was sent");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: a variation that looks the same as the original or as another is left out in plain words",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `window.harness.same = true`);
      await readyRound(page);
      // Three were proposed: one changes nothing visible, one is a twin of another. One is left.
      assertEquals(await run(page, `${ROWS}.length`), 2, "the original and the one that differs");
      const words = await run<string>(page, `${PANEL}.textContent`);
      assert(words.includes("Round pill"), "the look that differs stays");
      assert(!words.includes("Pill twin"), "the twin does not show");
      assert(!words.includes("Same color"), "the look that changes nothing does not show");
      assert(words.includes("looks the same as the original"), words);
      assert(words.includes("looks the same as variation"), words);
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: the name tag sits above the element and flips below it where there is no room, at the same size",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await readyRound(page);
      const read =
        `(() => { const tag = ${SHADOW}.querySelector(".design-tag"); const ring = ${SHADOW}.querySelector(".design-ring");
        const t = tag.getBoundingClientRect(); const r = ring.getBoundingClientRect();
        return { side: tag.dataset.side, tagTop: t.top, tagBottom: t.bottom, tagHeight: t.height, ringTop: r.top, ringBottom: r.bottom, ringLeft: r.left, ringRight: r.right }; })()`;
      await run(
        page,
        `document.getElementById("target").style.cssText = "position:fixed;left:200px;top:300px"`,
      );
      await wait(page, 300);
      const above = await run<
        { side: string; tagBottom: number; ringTop: number; tagHeight: number }
      >(page, read);
      assertEquals(above.side, "above");
      assert(above.tagBottom <= above.ringTop, "the tag clears the ring");
      await run(
        page,
        `document.getElementById("target").style.cssText = "position:fixed;left:200px;top:-30px"`,
      );
      await wait(page, 300);
      const below = await run<
        { side: string; tagTop: number; ringBottom: number; tagHeight: number }
      >(page, read);
      assertEquals(below.side, "below", "no room above, so the tag flips below");
      assert(below.tagTop >= below.ringBottom, "the tag clears the ring below");
      assertEquals(below.tagHeight, above.tagHeight, "the tag holds its size");
      // A very large element: the ring grows with it, the tag does not.
      await run(
        page,
        `document.getElementById("target").style.cssText = "position:fixed;left:100px;top:200px;width:500px;height:300px"`,
      );
      await wait(page, 300);
      const large = await run<{ tagHeight: number; ringLeft: number; ringRight: number }>(
        page,
        read,
      );
      assertEquals(large.tagHeight, above.tagHeight);
      assert(large.ringRight - large.ringLeft > 400, "the ring follows the element");
      // An element out of the part of the window the panel leaves has no ring over the panel.
      await run(
        page,
        `document.getElementById("target").style.cssText = "position:fixed;left:5000px;top:200px"`,
      );
      await wait(page, 300);
      assertEquals(
        await run(page, `${SHADOW}.querySelectorAll(".design-ring, .design-tag").length`),
        0,
      );
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: an element too big to copy has no thumbnails, says so plainly, and the live preview carries on",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(
        page,
        `(() => { const t = document.getElementById("target"); for (let i = 0; i < 1600; i++) t.append(document.createElement("i")); })()`,
      );
      await readyRound(page);
      const words = await run<string>(page, `${PANEL}.textContent`);
      assert(words.includes("The thumbnails are not available"), "the panel says so");
      assert(words.includes("more than the 1500"), "and why");
      assertEquals(await run(page, `${ROWS}.length`), 4, "every variation is still listed");
      assertEquals(await run(page, `${PANEL}.querySelectorAll("[data-thumbnail='on']").length`), 0);
      await run(page, press("2"));
      assert((await run<string>(page, scope)).endsWith("-r1-v2"), "the live preview still works");
      await run(page, press("Escape"));
      await wait(page, 300);
      assertEquals(await run(page, PANEL), null);
      assertEquals(await run(page, scope), null);
    } finally {
      await finish();
    }
  },
});

const HOSTILE = `(() => {
  window.__ran = 0;
  class Evil extends HTMLElement { constructor() { super(); window.__ran += 1; } }
  customElements.define("evil-box", Evil);
  const host = document.createElement("div");
  host.innerHTML = '<section id="s" onclick="window.__x=1" data-ok="1"><script>window.__s=1</script>' +
    '<iframe src="about:blank"></iframe><object data="x"></object><embed src="x">' +
    '<style>*{display:none}</style><base href="https://evil.example/">' +
    '<evil-box onmouseover="1" href="javascript:alert(1)"><evil-box>deep</evil-box></evil-box>' +
    '<svg onload="window.__y=1"><a xlink:href="java\\tscript:alert(1)" onclick="1"></a></svg>' +
    '<a href=" JaVa\\nScRiPt:alert(1)">link</a><img src="x" onerror="window.__z=1">' +
    '<form action="javascript:1"><input onfocus="1"></form></section>';
  document.body.append(host);
  const before = window.__ran;
  const result = window.harness.copy.copyOf(host.firstElementChild, document);
  const html = result.root.outerHTML;
  host.remove();
  return { constructed: window.__ran - before, html, ran: [window.__x, window.__s, window.__y, window.__z] };
})()`;

Deno.test({
  name:
    "thumbnail copy: script, frames, handlers, custom elements, styles and bases never reach the copy, and no constructor runs",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      const hostile = await run<
        { constructed: number; html: string; ran: (number | null | undefined)[] }
      >(page, HOSTILE);
      assertEquals(hostile.constructed, 0, "no custom element constructor ran for the copy");
      for (
        const gone of [
          "<script",
          "<iframe",
          "<object",
          "<embed",
          "<style",
          "<base",
          "evil-box",
          "onclick",
          "onmouseover",
          "onload",
          "onerror",
          "onfocus",
          "javascript",
          'href="x"',
        ]
      ) {
        assert(
          !hostile.html.toLowerCase().includes(gone),
          `the copy has no ${gone}: ${hostile.html}`,
        );
      }
      assert(hostile.html.includes('data-ok="1"'), "ordinary attributes stay");
      assert(hostile.html.includes("deep"), "text inside a custom element stays");
      assert(hostile.ran.every((value) => value === null || value === undefined), "nothing ran");
      // Deep nesting is walked without recursion: a 1400 deep element copies and keeps its depth.
      const depth = await run<number>(
        page,
        `(() => { const outer = document.createElement("div"); let node = outer;
          for (let i = 0; i < 1400; i++) { const next = document.createElement("div"); node.append(next); node = next; }
          document.body.append(outer);
          const copy = window.harness.copy.copyOf(outer, document).copy;
          let count = 0; for (let n = copy; n; n = n.firstElementChild) count++;
          outer.remove(); return count; })()`,
      );
      assertEquals(depth, 1401);
      const timed = await run<{ ms: number; nodes: number }>(
        page,
        `(() => { const outer = document.createElement("div");
          for (let i = 0; i < 1400; i++) { const item = document.createElement("span"); item.className = "x"; item.textContent = "t" + i; outer.append(item); }
          document.body.append(outer);
          const start = performance.now();
          for (let i = 0; i < 10; i++) window.harness.copy.copyOf(outer, document);
          const ms = (performance.now() - start) / 10;
          const nodes = window.harness.copy.countNodes(outer, 1500);
          outer.remove(); return { ms, nodes }; })()`,
      );
      assert(
        timed.ms < 100,
        `a copy of ${timed.nodes} nodes took ${timed.ms.toFixed(1)} ms, over the 100 ms cap`,
      );
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: a variation the checks left out shifts nothing, and each row wears its own look",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `window.harness.skip = true`);
      await readyRound(page);
      // The first proposal was refused by the checks: two variations show, labeled by their own place.
      assertEquals(await run(page, `${ROWS}.length`), 3);
      assert(
        (await run<string>(page, scope)).endsWith("-r1-v2"),
        "the first one that shows is worn",
      );
      await run(page, press("2"));
      assert((await run<string>(page, scope)).endsWith("-r1-v3"), "the key names the shown place");
      assertEquals(
        await run(
          page,
          `${ROWS}[2].querySelector(".design-thumb").shadowRoot.querySelector("[data-nv-copy]").getAttribute("data-nv").endsWith("-r1-v3")`,
        ),
        true,
      );
    } finally {
      await finish();
    }
  },
});

const border = `getComputedStyle(document.getElementById("target")).borderTopWidth`;

Deno.test({
  name:
    "kit prop preview: a variant change shows on the live element and in the thumbnail, and is put back",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await readyRound(page);
      await page.mouse.move(2, 2);
      const copy = (place: number) =>
        `${ROWS}[${place}].querySelector(".design-thumb").shadowRoot.querySelector("[data-nv-copy]")`;
      // Variation A sets variant: outline, which the element carries as data-variant.
      assertEquals(await run(page, attribute("data-variant")), "outline");
      assertEquals(await run(page, border), "3px", "the kit's outline look is drawn");
      assertEquals(await run(page, attribute("data-size")), "default");
      assertEquals(
        (await run<string>(page, `${PANEL}.textContent`)).includes("cannot show"),
        false,
        "a shown prop needs no note",
      );
      assertEquals(
        await run(page, attribute("data-variant", copy(1))),
        "outline",
        "the thumbnail wears it",
      );
      assertEquals(
        await run(page, attribute("data-variant", copy(0))),
        "default",
        "Original stays",
      );
      // B sets size: the variant goes back at once on the element, and the thumbnails keep their looks.
      await run(page, press("2"));
      assertEquals(await run(page, attribute("data-variant")), "default");
      assertEquals(await run(page, attribute("data-size")), "lg");
      assertEquals(await run(page, attribute("data-size", copy(2))), "lg");
      assertEquals(
        await run(page, attribute("data-variant", copy(1))),
        "outline",
        "A still shows its own look",
      );
      assertEquals(await run(page, attribute("data-size", copy(0))), "default");
      // C sets a prop the element lacks: nothing is written and the details say so.
      await run(page, press("3"));
      assertEquals(await run(page, attribute("data-size")), "default");
      assertEquals(
        await run(page, `document.getElementById("target").hasAttribute("data-tone")`),
        false,
      );
      await run(
        page,
        `[...${ROWS}[3].querySelectorAll("button")].find((b) => b.textContent.includes("Details")).click()`,
      );
      await wait(page, 100);
      const words = await run<string>(page, `${PANEL}.textContent`);
      assert(words.includes("The preview cannot show Button tone: quiet"), words);
      await run(page, press("0"));
      assertEquals(await run(page, attribute("data-variant")), "default");
      await run(page, press("1"));
      await run(page, press("Escape"));
      await wait(page, 400);
      assertEquals(await run(page, PANEL), null);
      assertEquals(await run(page, attribute("data-variant")), "default");
      assertEquals(await run(page, attribute("data-size")), "default");
      assertEquals(await run(page, border), "0px");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "kit prop preview: a redraw mid-preview puts the old element back and the new one gives its own values on close",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await readyRound(page);
      assertEquals(await run(page, attribute("data-variant")), "outline");
      await run(
        page,
        `(() => { const old = document.getElementById("target"); const fresh = old.cloneNode(true);
          fresh.setAttribute("data-variant", "default"); fresh.removeAttribute("data-nv"); old.replaceWith(fresh); })()`,
      );
      await run(page, press("2"));
      assertEquals(await run(page, attribute("data-size")), "lg");
      assertEquals(await run(page, attribute("data-variant")), "default");
      await run(page, press("1"));
      assertEquals(await run(page, attribute("data-variant")), "outline");
      await run(page, press("Escape"));
      await wait(page, 400);
      assertEquals(await run(page, attribute("data-variant")), "default");
      assertEquals(await run(page, `document.querySelectorAll("[data-nv]").length`), 0);
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name: "kit prop preview: a switch still moving when the view closes does not land afterwards",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      // Hold the morph open, switch to variation 2, then close the view mid motion.
      await pickTarget(page);
      await run(page, enterInBrief);
      await wait(page, 100);
      await run(page, `window.harness.phase = "ready"`);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "ready"`);
      await wait(page, 300);
      await run(page, `window.harness.hold = true`);
      await run(page, press("2"));
      assertEquals(
        await run(page, "window.harness.pending.length > 0"),
        true,
        "a morph is waiting",
      );
      await run(page, press("Escape"));
      await wait(page, 300);
      await run(page, `window.harness.pending.forEach((apply) => apply())`);
      assertEquals(await run(page, `document.querySelectorAll("[data-nv]").length`), 0);
      assertEquals(await run(page, attribute("data-size")), "default");
      assertEquals(await run(page, attribute("data-variant")), "default");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: a refused round says so in plain words, holds no empty area, and Revise brief and Try again work",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `window.harness.phase = "refused"`);
      await pickTarget(page);
      await run(page, setBrief("quieter kit button variants"));
      await run(page, enterInBrief);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "refused"`, undefined, {
        timeout: 8_000,
      });
      const words = await run<string>(page, `${PANEL}.textContent`);
      assert(words.includes("Claude did not propose any variations for this element."));
      assert(words.includes("quieter kit button variants"), "the brief is quoted");
      for (const leak of ["must hold", "at least 1", "did not match the format"]) {
        assertEquals(words.includes(leak), false, `${leak} never reaches the person`);
      }
      assertEquals(await run(page, `${PANEL}.querySelectorAll(".design-row").length`), 0);
      // Revise brief goes back to the brief with the words kept; the empty thread is discarded.
      await run(page, press("r"));
      await page.waitForFunction(`${PANEL}?.dataset.phase === "brief"`);
      assertEquals(
        await run(page, `${PANEL}.querySelector("textarea").value`),
        "quieter kit button variants",
      );
      await run(page, enterInBrief);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "refused"`, undefined, {
        timeout: 8_000,
      });
      // Try again asks at once with the same brief.
      const submitted = await run<number>(
        page,
        `window.harness.calls.filter((call) => call.startsWith("submit:")).length`,
      );
      await run(
        page,
        `[...${PANEL}.querySelectorAll("button")].find((b) => b.textContent.includes("Try again")).click()`,
      );
      await wait(page, 600);
      assertEquals(
        await run(page, `window.harness.calls.filter((call) => call.startsWith("submit:")).length`),
        submitted + 1,
      );
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: a click straight after the last move leaves no hover outline or name tag behind",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      // The pick moves the pointer and clicks in the same instant, so the move's frame is still waiting.
      await pickTarget(page);
      await wait(page, 200);
      assertEquals(
        await run(
          page,
          `[...${SHADOW}.querySelectorAll(".highlight, .tag")].filter((part) => !part.hidden).length`,
        ),
        0,
        "no hover outline and no hover tag are shown once the element is picked",
      );
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: Enter in an empty revise field picks the look shown, as the footer button says, and Shift+Enter does not",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await readyRound(page);
      await run(page, press("2"));
      await run(page, press("r"));
      await wait(page, 100);
      assert(await run(page, `${SHADOW}.activeElement === ${NOTE}`), "focus is in the note");
      const pressInNote = (extra: string) =>
        `${NOTE}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ${extra} bubbles: true, composed: true }))`;
      // Words in the field are a revise, not a pick: Enter sends them.
      await run(page, pressInNote("shiftKey: true,"));
      await wait(page, 100);
      assertEquals(await run(page, `${PANEL}.dataset.phase`), "ready", "Shift+Enter picks nothing");
      assertEquals(
        await run(page, `window.harness.calls.filter((call) => call.startsWith("pick:")).length`),
        0,
      );
      // Only blanks count as empty: a field of spaces still picks.
      await run(page, setNote("   "));
      await run(page, pressInNote(""));
      await wait(page, 100);
      assertEquals(
        await run(page, "window.harness.calls.at(-1)"),
        "pick:fb-000009-abcdef:fb-000009-abcdef-r1-v2",
      );
      assertEquals(await run(page, `${PANEL}.dataset.phase`), "picking");
    } finally {
      await finish();
    }
  },
});

Deno.test({
  name:
    "design view in a browser: a block the canvas draws is worn on the page's root, outlined where the board draws it, and put back by Esc",
  ignore: browser === null,
  fn: async () => {
    const { page, finish } = await openPage();
    try {
      await run(page, `document.documentElement.setAttribute("data-reduced-motion", "")`);
      // A stand-in board: a canvas on the right half and a listener that answers the inspection event
      // for one sticky, as the app does.
      await run(
        page,
        `(() => {
          const canvas = document.createElement("canvas");
          canvas.id = "board";
          Object.assign(canvas.style, { position: "fixed", left: "600px", top: "0", width: "600px", height: "800px" });
          document.body.append(canvas);
          document.addEventListener("notorious:board-inspect", (event) => {
            const at = event.detail.at;
            const inside = at !== undefined && at.x >= 700 && at.x <= 900 && at.y >= 200 && at.y <= 400;
            if (!inside && event.detail.id !== "bsticky000001") return;
            event.detail.answer = { id: "bsticky000001", boardId: "board0000000001", type: "sticky",
              board: { x: 100, y: 200, width: 200, height: 200 }, screen: { x: 700, y: 200, width: 200, height: 200 },
              zoom: 1, visible: true, title: "", text: "Book the rail pass", parent: null, locked: false, collapsed: false };
          });
        })()`,
      );
      await run(page, press("D", "altKey: true, shiftKey: true, code: 'KeyD',"));
      await page.mouse.move(800, 300);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForFunction(`!!${PANEL}`);
      await run(page, enterInBrief);
      await wait(page, 100);
      await run(page, `window.harness.phase = "ready"`);
      await page.waitForFunction(`${PANEL}?.dataset.phase === "ready"`);
      await wait(page, 300);
      // The look is worn on the root the scene reads its tokens from, never on the target or the canvas.
      assert(
        (await run<string | null>(page, `document.documentElement.getAttribute("data-nv")`)) !==
          null,
      );
      assertEquals(await run(page, scope), null, "the button is not worn");
      assertEquals(
        await run(page, `document.getElementById("board").getAttribute("data-nv")`),
        null,
      );
      // The outline is the sticky's box, not the canvas's.
      const ring = await run<{ left: number; top: number; width: number; height: number }>(
        page,
        `(() => { const r = ${SHADOW}.querySelector(".design-ring").getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })()`,
      );
      // The ring stands a few pixels outside the box, as it does on an element.
      assert(
        Math.abs(ring.left - 700) <= 8 && Math.abs(ring.top - 200) <= 8,
        `the ring starts at the item, got ${ring.left},${ring.top}`,
      );
      assert(
        ring.width < 400 && ring.height < 400,
        `the ring is the item's box, got ${ring.width}x${ring.height}`,
      );
      // No picture is drawn for a block with no elements, and the panel says so.
      assertEquals(
        await run(page, `${PANEL}.querySelectorAll(".design-row img, .design-row canvas").length`),
        0,
      );
      await run(page, press("Escape"));
      await wait(page, 200);
      assertEquals(await run(page, `document.documentElement.getAttribute("data-nv")`), null);
    } finally {
      await finish();
    }
  },
});
