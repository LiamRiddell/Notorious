/**
 * @module
 * The app's own title bar, stage one of docs/product/ui/titlebar.md: the mark and the board's
 * place on the left, and Windows' minimize, maximize or restore, and close buttons on the right,
 * drawn in the page while the shell hides the native title bar (ADR-0009).
 *
 * The page talks to the shell through one bound function, `notoriousWindow(action)`, which
 * answers with the window's state: whether the custom frame is on, whether the window is
 * maximized and whether it is the active window. Until the shell says the frame is custom the
 * caption buttons stay hidden and the bar is an ordinary header, so a platform or build without
 * the custom frame shows the native title bar and never two sets of buttons.
 *
 * Sizes and colors come from the kit's tokens (`densityCss()` and `tokensCss()`): the bar and
 * the window frame Windows keeps above the page are `topbar-height` tall together, each caption button `caption-button-width` wide with a `caption-glyph`
 * glyph from Windows' own icon font, as titlebar.md section 2.9 asks.
 */
import { escapeMarkup } from "@notorious/common";

/**
 * What the title bar's buttons and gestures ask the shell to do.
 */
export const TITLE_BAR_ACTIONS = Object.freeze(
  [
    "minimize",
    "toggleMaximize",
    "close",
    "quit",
    "startDrag",
    "systemMenu",
    "state",
    "theme",
    "resizeTop",
    "resizeBottom",
    "resizeLeft",
    "resizeRight",
    "resizeTopLeft",
    "resizeTopRight",
    "resizeBottomLeft",
    "resizeBottomRight",
  ] as const,
);

/**
 * The window's resize handles: the action each sends, and the cursor it shows.
 */
const RESIZE_HANDLES = [
  ["resizeTop", "n"],
  ["resizeBottom", "s"],
  ["resizeLeft", "w"],
  ["resizeRight", "e"],
  ["resizeTopLeft", "nw"],
  ["resizeTopRight", "ne"],
  ["resizeBottomLeft", "sw"],
  ["resizeBottomRight", "se"],
] as const;

/**
 * The bound function the page calls.
 */
export const TITLE_BAR_BINDING = "notoriousWindow";

/**
 * The event the shell sends when the window's state changed: its frame, activation or theme.
 */
export const TITLE_BAR_READY_EVENT = "notorious-window-frame";

/**
 * Windows' caption glyphs by code point, in Segoe Fluent Icons (Windows 11) and Segoe MDL2
 * Assets (Windows 10), which share them (titlebar.md section 2.2).
 */
export const CAPTION_GLYPHS = Object.freeze(
  { minimize: "", maximize: "", restore: "", close: "" } as const,
);

/**
 * What the bar shows on its left.
 */
export interface TitleBarOptions {
  /**
   * The mark, as SVG text from `markSvg()`.
   */
  readonly mark: string;
  /**
   * The app's name, shown in bold.
   */
  readonly title: string;
  /**
   * Where the person is, shown muted after the title; text, escaped here.
   */
  readonly crumb?: string;
}

function glyph(code: string): string {
  return `<span class="tb-glyph" aria-hidden="true">&#x${
    code.codePointAt(0)?.toString(16).toUpperCase()
  };</span>`;
}

/**
 * The title bar's HTML.
 */
export function titleBarHtml(options: TitleBarOptions): string {
  const crumb = options.crumb === undefined || options.crumb === ""
    ? ""
    : `<span class="tb-crumb">/ ${escapeMarkup(options.crumb.slice(0, 200))}</span>`;
  const title = escapeMarkup(options.title.slice(0, 200));
  return `<header class="titlebar" data-titlebar>
  <div class="tb-place">${options.mark}<span class="tb-title">${title}</span>${crumb}</div>
  <div class="tb-captions" role="group" aria-label="Window">
    <button type="button" class="tb-caption" data-window-action="minimize" aria-label="Minimize" title="Minimize">${
    glyph(CAPTION_GLYPHS.minimize)
  }</button>
    <button type="button" class="tb-caption" data-window-action="toggleMaximize" aria-label="Maximize" title="Maximize"><span class="tb-when-restored">${
    glyph(CAPTION_GLYPHS.maximize)
  }</span><span class="tb-when-maximized">${glyph(CAPTION_GLYPHS.restore)}</span></button>
    <button type="button" class="tb-caption tb-close" data-window-action="close" aria-label="Close" title="Close">${
    glyph(CAPTION_GLYPHS.close)
  }</button>
  </div>
</header>
<div class="tb-resize" aria-hidden="true">${
    RESIZE_HANDLES.map(([action, side]) =>
      `<div class="tb-resize-${side}" data-resize-action="${action}"></div>`
    ).join("")
  }</div>`;
}

/**
 * The title bar's CSS. It reads the kit's custom properties, so it follows the theme. The one
 * set of colors written here are the caption buttons' hover and press fills, which are Windows
 * 11's own (Fluent's subtle fills, titlebar.md section 2.2) and have no kit token yet.
 */
export const TITLE_BAR_CSS = `
  .titlebar {
    display: flex; align-items: center; min-width: 0;
    height: calc(var(--topbar-height) - var(--tb-frame-top, 0px));
    padding-inline-start: var(--space-3); user-select: none; -webkit-user-select: none;
    cursor: default; color: var(--foreground);
    --tb-hover: rgb(0 0 0 / 3.5%); --tb-press: rgb(0 0 0 / 2.4%);
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) .titlebar { --tb-hover: rgb(255 255 255 / 5.9%); --tb-press: rgb(255 255 255 / 3.9%); }
  }
  :root[data-theme="dark"] .titlebar { --tb-hover: rgb(255 255 255 / 5.9%); --tb-press: rgb(255 255 255 / 3.9%); }
  .tb-place { display: flex; align-items: center; gap: var(--space-2); min-width: 0; white-space: nowrap; font: var(--text-heading) var(--font-sans); }
  .tb-place svg { display: block; flex: none; }
  .tb-crumb { color: var(--muted-foreground); font-weight: 400; overflow: hidden; text-overflow: ellipsis; }
  .tb-captions { display: none; margin-inline-start: auto; align-self: stretch; }
  html[data-chrome="custom"] .tb-captions { display: flex; }
  .tb-caption {
    width: var(--caption-button-width); height: 100%; padding: 0; border: 0; border-radius: 0;
    background: transparent; color: var(--foreground); display: grid; place-items: center;
    cursor: default; transition: color var(--duration-fast) var(--ease-standard);
  }
  .tb-glyph {
    font-family: "Segoe Fluent Icons", "Segoe MDL2 Assets"; font-size: var(--caption-glyph);
    font-weight: normal; font-style: normal; line-height: 1; speak: never;
  }
  .tb-caption:hover { background: var(--tb-hover); }
  .tb-caption:active { background: var(--tb-press); color: var(--muted-foreground); }
  .tb-close:hover { background: var(--caption-close); color: var(--caption-close-foreground); }
  .tb-close:active {
    background: var(--caption-close-pressed);
    color: var(--caption-close-foreground);
  }
  .tb-caption:focus-visible {
    outline: var(--focus-ring-width) solid var(--ring); outline-offset: calc(-1 * var(--focus-ring-width));
  }
  html[data-inactive] .tb-place, html[data-inactive] .tb-crumb, html[data-inactive] .tb-caption:not(:hover) {
    color: var(--titlebar-inactive-foreground);
  }
  .tb-place { transition: color var(--duration-fast) var(--ease-standard); }
  .tb-resize { display: none; }
  html[data-chrome="custom"]:not([data-maximized]) .tb-resize { display: block; }
  .tb-resize { position: fixed; inset: 0; pointer-events: none; z-index: var(--z-window-edge); }
  .tb-resize > div { position: fixed; pointer-events: auto; background: transparent; }
  .tb-resize-n, .tb-resize-s { left: var(--space-2); right: var(--space-2); height: var(--space-1-5); cursor: ns-resize; }
  .tb-resize-e, .tb-resize-w { top: var(--space-2); bottom: var(--space-2); width: var(--space-1-5); cursor: ew-resize; }
  .tb-resize-n { top: 0; } .tb-resize-s { bottom: 0; } .tb-resize-w { left: 0; } .tb-resize-e { right: 0; }
  .tb-resize-nw, .tb-resize-ne, .tb-resize-sw, .tb-resize-se { width: var(--space-2); height: var(--space-2); }
  .tb-resize-nw { top: 0; left: 0; cursor: nwse-resize; } .tb-resize-se { bottom: 0; right: 0; cursor: nwse-resize; }
  .tb-resize-ne { top: 0; right: 0; cursor: nesw-resize; } .tb-resize-sw { bottom: 0; left: 0; cursor: nesw-resize; }
  .tb-when-maximized, html[data-maximized] .tb-when-restored { display: none; }
  html[data-maximized] .tb-when-maximized { display: inline; }
  @media (forced-colors: active) {
    .titlebar { background: Canvas; color: CanvasText; }
    .tb-crumb, html[data-inactive] .tb-place, html[data-inactive] .tb-crumb { color: CanvasText; }
    .tb-caption, html[data-inactive] .tb-caption:not(:hover) { color: ButtonText; background: Canvas; }
    .tb-caption:hover, .tb-close:hover, .tb-close:active { background: Canvas; color: ButtonText; outline: 1px solid Highlight; outline-offset: -1px; }
    .tb-caption:focus-visible { outline: var(--focus-ring-width) solid Highlight; }
  }
`;

/**
 * The title bar's script. It runs once, adds no globals and sends only the action names in
 * TITLE_BAR_ACTIONS. A drag starts once the pointer has moved four pixels with the primary
 * button held, so a click or a double click on the bar is never taken for a drag; the shell
 * checks the button is still down before it hands the pointer to Windows.
 */
export const TITLE_BAR_SCRIPT = `(() => {
  "use strict";
  const root = document.documentElement;
  const bar = document.querySelector("[data-titlebar]");
  if (bar === null) return;
  const toggle = bar.querySelector('[data-window-action="toggleMaximize"]');
  const show = (state) => {
    if (state === null || typeof state !== "object") return;
    if (state.chrome === "custom") root.setAttribute("data-chrome", "custom");
    const maximized = state.maximized === true;
    root.toggleAttribute("data-maximized", maximized);
    root.toggleAttribute("data-inactive", state.active === false);
    const frameTop = Number(state.frameTop);
    if (Number.isFinite(frameTop) && frameTop >= 0 && frameTop <= 64) {
      root.style.setProperty("--tb-frame-top", frameTop / devicePixelRatio + "px");
    }
    if (toggle !== null) {
      const label = maximized ? "Restore down" : "Maximize";
      toggle.setAttribute("aria-label", label);
      toggle.setAttribute("title", label);
    }
  };
  const send = (action) => {
    const bound = window.bindings && window.bindings.${TITLE_BAR_BINDING};
    if (typeof bound !== "function") return;
    Promise.resolve(bound(action)).then(show, (error) => reportError(error));
  };
  const onCaption = (event) => event.target.closest(".tb-captions") !== null;
  let press = null;
  bar.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || onCaption(event)) return;
    press = { id: event.pointerId, x: event.screenX, y: event.screenY };
    bar.setPointerCapture(event.pointerId);
  });
  bar.addEventListener("pointermove", (event) => {
    if (press === null || event.pointerId !== press.id) return;
    if ((event.buttons & 1) === 0) { press = null; return; }
    if (Math.abs(event.screenX - press.x) + Math.abs(event.screenY - press.y) < 4) return;
    bar.releasePointerCapture(press.id);
    press = null;
    send("startDrag");
  });
  const release = () => { press = null; };
  bar.addEventListener("pointerup", release);
  bar.addEventListener("pointercancel", release);
  bar.addEventListener("dblclick", (event) => {
    if (!onCaption(event)) send("toggleMaximize");
  });
  bar.addEventListener("contextmenu", (event) => {
    if (onCaption(event)) return;
    event.preventDefault();
    send("systemMenu");
  });
  for (const handle of document.querySelectorAll("[data-resize-action]")) {
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      send(handle.getAttribute("data-resize-action"));
    });
  }
  bar.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-window-action]");
    if (button !== null) send(button.getAttribute("data-window-action"));
  });
  let queued = false;
  addEventListener("resize", () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; send("state"); });
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => send("theme"));
  addEventListener("${TITLE_BAR_READY_EVENT}", () => send("theme"));
  send("theme");
})();`;

/**
 * The SHA-256 of TITLE_BAR_SCRIPT, base64, for a Content Security Policy's `script-src`.
 * A test recomputes it, so a change to the script that forgets this fails.
 */
export const TITLE_BAR_SCRIPT_SHA256 = "tUUaA+k5d1gPTjeZwiWcgKiLHrOg1pOYOlCz95QqTIM=";
