import { assert, assertEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import {
  densityCss,
  markSvg,
  TITLE_BAR_ACTIONS,
  TITLE_BAR_BINDING,
  TITLE_BAR_CSS,
  TITLE_BAR_SCRIPT,
  TITLE_BAR_SCRIPT_SHA256,
  titleBarHtml,
  tokensCss,
} from "../module.ts";
import { CAPTION_GLYPHS } from "../src/titleBar.ts";

const BAR = titleBarHtml({ mark: markSvg({ size: 18 }), title: "Notorious", crumb: "First board" });

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

Deno.test("title bar: the recorded hash is the script's, so the page's policy lets it run", async () => {
  assertEquals(await sha256(TITLE_BAR_SCRIPT), TITLE_BAR_SCRIPT_SHA256);
});

Deno.test("title bar: shows the mark, the title and the crumb", () => {
  assert(BAR.includes("<svg"));
  assert(BAR.includes(`<span class="tb-title">Notorious</span>`));
  assert(BAR.includes(`<span class="tb-crumb">/ First board</span>`));
  assert(BAR.startsWith(`<header class="titlebar" data-titlebar>`));
});

Deno.test("title bar: each caption button is named as Windows names it and names an action", () => {
  for (const label of ["Minimize", "Maximize", "Close"]) {
    assert(BAR.includes(`aria-label="${label}" title="${label}"`), label);
  }
  const actions = [...BAR.matchAll(/data-window-action="([^"]+)"/g)].map((match) => match[1]);
  assertEquals(actions, ["minimize", "toggleMaximize", "close"]);
  for (const action of actions) {
    assert(TITLE_BAR_ACTIONS.some((known) => known === action));
  }
  assert(TITLE_BAR_SCRIPT.includes(`maximized ? "Restore down" : "Maximize"`));
});

Deno.test("title bar: the caption glyphs are Windows' own, by code point, hidden from readers", () => {
  assertEquals(
    Object.values(CAPTION_GLYPHS).map((glyph) => glyph.codePointAt(0)?.toString(16)),
    ["e921", "e922", "e923", "e8bb"],
  );
  for (const code of ["E921", "E922", "E923", "E8BB"]) {
    assert(BAR.includes(`<span class="tb-glyph" aria-hidden="true">&#x${code};</span>`), code);
  }
  assert(TITLE_BAR_CSS.includes(`font-family: "Segoe Fluent Icons", "Segoe MDL2 Assets"`));
});

Deno.test("title bar: the maximize button holds both the maximize and the restore glyph", () => {
  assert(
    BAR.includes(
      `<span class="tb-when-restored"><span class="tb-glyph" aria-hidden="true">&#xE922;`,
    ),
  );
  assert(
    BAR.includes(
      `<span class="tb-when-maximized"><span class="tb-glyph" aria-hidden="true">&#xE923;`,
    ),
  );
});

Deno.test("title bar: an empty crumb is left out", () => {
  const bare = titleBarHtml({ mark: "", title: "Notorious" });
  assert(!bare.includes("tb-crumb"));
  assertEquals(titleBarHtml({ mark: "", title: "Notorious", crumb: "" }), bare);
});

Deno.test("title bar: text that looks like markup or script is shown as text", () => {
  for (const text of TEXT_EDGES) {
    const html = titleBarHtml({ mark: "", title: text, crumb: text });
    assert(!html.includes("<script"), text.slice(0, 20));
    assert(!html.includes("<img"), text.slice(0, 20));
  }
  const html = titleBarHtml({ mark: "", title: "a", crumb: "<img src=x onerror=alert(1)>" });
  assert(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

Deno.test("title bar: a very long title or crumb is cut, not passed through", () => {
  const long = "x".repeat(100_000);
  assert(titleBarHtml({ mark: "", title: long, crumb: long }).length < 3_000);
});

Deno.test("title bar script: sends only known actions, through the one binding", () => {
  const sent = [...TITLE_BAR_SCRIPT.matchAll(/send\("([^"]+)"\)/g)].map((match) => match[1]);
  assert(sent.length > 0);
  for (const action of sent) {
    assert(TITLE_BAR_ACTIONS.some((known) => known === action), action);
  }
  assert(TITLE_BAR_SCRIPT.includes(`window.bindings.${TITLE_BAR_BINDING}`));
});

Deno.test("title bar script: takes activation from the host, not the page's focus events", () => {
  assert(TITLE_BAR_SCRIPT.includes(`state.active === false`));
  assert(!/addEventListener\("(blur|focus)"/.test(TITLE_BAR_SCRIPT));
});

Deno.test("title bar script: builds no markup and evaluates no text", () => {
  const banned = [
    "innerHTML",
    "outerHTML",
    "insertAdjacentHTML",
    "eval(",
    "Function(",
    "document.write",
  ];
  for (const word of banned) assert(!TITLE_BAR_SCRIPT.includes(word), word);
});

Deno.test("title bar CSS: hides the caption buttons until the shell says the frame is custom", () => {
  assert(TITLE_BAR_CSS.includes(".tb-captions { display: none;"));
  assert(TITLE_BAR_CSS.includes(`html[data-chrome="custom"] .tb-captions { display: flex; }`));
  assert(!/https?:/.test(TITLE_BAR_CSS));
});

Deno.test("title bar CSS: every custom property it reads is one the kit defines", () => {
  const defined = tokensCss({ followSystem: true }) + densityCss() + TITLE_BAR_CSS;
  const used = new Set(
    [...TITLE_BAR_CSS.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1]),
  );
  for (const name of used) assert(defined.includes(`${name}:`), `${name} is not defined`);
});

Deno.test("title bar CSS: close keeps Windows' red, and forced colors drop every fill", () => {
  assert(TITLE_BAR_CSS.includes(".tb-close:hover { background: var(--caption-close);"));
  assert(TITLE_BAR_CSS.includes("@media (forced-colors: active)"));
  assert(TITLE_BAR_CSS.includes("Highlight"));
});

Deno.test("title bar: the bar gives up the height of the frame Windows keeps above it", () => {
  assert(TITLE_BAR_CSS.includes("height: calc(var(--topbar-height) - var(--tb-frame-top, 0px));"));
  assert(TITLE_BAR_SCRIPT.includes(`root.style.setProperty("--tb-frame-top"`));
  assert(
    TITLE_BAR_SCRIPT.includes("frameTop >= 0 && frameTop <= 64"),
    "a hostile value is ignored",
  );
});

Deno.test("title bar: eight resize handles, shown only for a custom, restored window", () => {
  const actions = [...BAR.matchAll(/data-resize-action="([^"]+)"/g)].map((match) => match[1]);
  assertEquals(actions.length, 8);
  for (const action of actions) {
    assert(TITLE_BAR_ACTIONS.some((known) => known === action), action);
  }
  assert(TITLE_BAR_CSS.includes(".tb-resize { display: none; }"));
  assert(
    TITLE_BAR_CSS.includes(
      `html[data-chrome="custom"]:not([data-maximized]) .tb-resize { display: block; }`,
    ),
  );
  assert(TITLE_BAR_SCRIPT.includes(`send(handle.getAttribute("data-resize-action"))`));
});

Deno.test("title bar CSS: the resize handles are out of the page's layout and transparent", () => {
  assert(TITLE_BAR_CSS.includes(".tb-resize { position: fixed; inset: 0; pointer-events: none;"));
  assert(
    TITLE_BAR_CSS.includes(
      ".tb-resize > div { position: fixed; pointer-events: auto; background: transparent; }",
    ),
  );
});
