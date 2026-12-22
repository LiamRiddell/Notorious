/**
 * @module
 * The overlay's style sheet (ADR-0562). Every value is a kit token the page already defines
 * (`--popover`, `--border`, `--space-*`, `--radius-*`, the `tone-*` pairs), which custom properties
 * carry into the overlay's shadow tree, so both themes follow the page with no color of its own.
 */

import { threadColorRules } from "./threadColor.ts";

/**
 * The sheet the overlay adds after the page's own style sheets (ADR-0618). The kit's components bring
 * their own look; this sheet only places the surfaces and draws the parts the kit has no component
 * for (the pins, the pick outline, a tool call's row). Every value is a kit token.
 */
export const OVERLAY_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: var(--z-toast); font-family: var(--font-sans); color: var(--foreground); }
.views { display: contents; pointer-events: auto; }
.layer > .highlight, .layer > .tag { pointer-events: none; }
.visually-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.grow { flex: 1; }

/* The docked panel: the kit's docked side panel, at the window's end edge. */
.dock { position: fixed; inset-block: 0; inset-inline-end: 0; width: var(--dock-width); display: flex; flex-direction: column; background: var(--card); color: var(--card-foreground); border-inline-start: var(--stroke-hairline) solid var(--border); animation: dock-in var(--duration-base) var(--ease-out-strong); }
.dock[data-side="start"] { inset-inline-end: auto; inset-inline-start: 0; border-inline-start: 0; border-inline-end: var(--stroke-hairline) solid var(--border); }
.dock[data-side="start"] .resizer { display: none; }
.dock[data-closing="true"] { animation: dock-out var(--duration-swap) var(--ease-exit) forwards; pointer-events: none; }
.resizer { position: absolute; inset-block: 0; inset-inline-start: calc(var(--space-2) * -1); width: var(--space-4); cursor: col-resize; touch-action: none; z-index: 1; }
.resizer::after { content: ""; position: absolute; inset-block: 0; inset-inline-start: calc(50% - var(--stroke-emphasis) / 2); width: var(--stroke-emphasis); background: transparent; transition: background var(--duration-fast) var(--ease-standard); }
.resizer:hover::after, .resizer:focus-visible::after { background: var(--ring); }
.resizer:focus-visible { outline: none; }
.surface { display: flex; flex-direction: column; flex: 1; min-height: 0; animation: surface-in var(--duration-swap) var(--ease-standard); }
.inbox, .thread-view { display: flex; flex-direction: column; flex: 1; min-height: 0; }

/* The inbox head and filters. */
.inbox-head { display: flex; align-items: center; gap: var(--space-1); min-height: var(--control-xl); padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4); color: var(--foreground); }
/* The title gives way before the count does, so "2 waiting" is never cut. */
.inbox-title { min-width: 0; margin: 0 var(--space-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inbox-head > .nui-badge { flex: none; }
.filters { padding: var(--space-1) var(--space-3) var(--space-3); }
.log { flex: 1; min-height: 0; overflow: auto; overflow-anchor: auto; padding: var(--space-1) var(--space-4); scrollbar-width: thin; scrollbar-color: var(--border) transparent; outline: none; }
.log:focus-visible { box-shadow: inset 0 0 0 var(--focus-ring-width) var(--ring); }
.number { display: inline-grid; place-items: center; flex: none; min-width: var(--space-6); height: var(--space-6); padding: 0 var(--space-1); border-radius: var(--radius-full); background: var(--thread-fill, var(--primary)); color: var(--thread-on-color, var(--primary-foreground)); font-size: var(--text-caption-size); line-height: var(--text-caption-line); font-weight: 500; }
.icon-action { position: relative; display: inline-flex; flex: none; }
.icon-action .nui-tooltip__bubble { position: absolute; z-index: 1; white-space: nowrap; pointer-events: none; }
.row-sub { display: flex; align-items: center; gap: var(--space-2); min-width: 0; }
.row-sub > .nui-badge { flex: none; }
.row-sub-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-time { color: var(--muted-foreground); font-variant-numeric: tabular-nums; }

/* The thread head: back or close, the task's title, its status and its actions. */
.thread-head { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3) var(--space-3) var(--space-3) var(--space-3); border-bottom: var(--stroke-hairline) solid var(--border); }
.thread-head-row { display: flex; align-items: flex-start; gap: var(--space-2); }
.thread-title { flex: 1; min-width: 0; margin: 0; padding-block: var(--space-1-5); overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; font-size: var(--text-heading-size); line-height: var(--text-heading-line); font-weight: 600; }
.thread-actions { display: flex; flex: none; gap: var(--space-1); }
.thread-meta { display: flex; align-items: center; gap: var(--space-2); min-width: 0; padding-inline-start: var(--space-1); color: var(--muted-foreground); }
.thread-view[data-mode="dock"] .thread-meta { padding-inline-start: calc(var(--control-sm) + var(--space-2)); }
.thread-meta > .nui-badge, .thread-meta > .number { flex: none; }
.element-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line); }

/* The conversation. */
.conversation { display: flex; flex-direction: column; gap: var(--space-5); padding-block: var(--space-3); }
.block { animation: block-in var(--duration-entrance) var(--ease-out-strong); }
.you-words { white-space: pre-wrap; overflow-wrap: anywhere; }
.words { display: flex; flex-direction: column; gap: var(--space-2); overflow-wrap: anywhere; }
.words p, .words ul, .words ol { margin: 0; }
.md-list { padding-inline-start: var(--space-5); }
.md-heading { font-weight: 600; }
.words code, .files code { padding: 0 var(--space-1); background: var(--muted); border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: var(--text-mono-small-size); }
.code-block { margin: 0; padding: var(--space-2) var(--space-3); overflow: auto; background: var(--muted); border-radius: var(--radius-md); font-family: var(--font-mono); font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line); white-space: pre; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.code-block code { padding: 0; background: transparent; }
.status-line { margin: 0; color: var(--muted-foreground); font-size: var(--text-small-size); line-height: var(--text-small-line); }

/* A tool call: one row, opening to what it returned. */
.step, .step-group { margin-block: var(--space-0-5); }
.step-head { display: flex; align-items: center; gap: var(--space-2); width: 100%; min-height: var(--control-sm); padding: 0 var(--space-2); border: 0; border-radius: var(--radius-md); background: transparent; color: var(--muted-foreground); font: inherit; font-size: var(--text-small-size); line-height: var(--text-small-line); text-align: start; }
button.step-head { cursor: pointer; transition: background var(--duration-fast) var(--ease-standard); }
button.step-head:hover { background: var(--accent); }
button.step-head:active { background: var(--secondary-hover); }
button.step-head:focus-visible { outline: var(--focus-ring-width) solid var(--ring); outline-offset: var(--focus-ring-gap); }
.step-tool { flex: none; color: var(--foreground); font-weight: 500; }
.step-target { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); font-size: var(--text-mono-small-size); }
.step-time { flex: none; font-family: var(--font-mono); font-size: var(--text-mono-small-size); font-variant-numeric: tabular-nums; }
.step-mark { display: inline-flex; flex: none; }
.step-mark[data-tone="done"] { color: var(--tone-green-fg); }
.step-mark[data-tone="failed"] { color: var(--tone-red-fg); }
.step-mark[data-tone="stopped"] { color: var(--tone-amber-fg); }
.step-body { display: flex; flex-direction: column; gap: var(--space-1); margin: var(--space-1) 0 var(--space-2) var(--space-6); animation: surface-in var(--duration-swap) var(--ease-standard); }
.diff, .output-text { margin: 0; padding: var(--space-2) var(--space-3); overflow: auto; max-height: calc(var(--space-16) * 3); background: var(--muted); border-radius: var(--radius-md); font-family: var(--font-mono); font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line); white-space: pre; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.output-text[data-failed="true"] { color: var(--tone-red-fg); background: var(--tone-red-bg); }
.diff { border-inline-start: var(--stroke-emphasis) solid var(--thread-color, transparent); }
.diff-line[data-kind="add"] { color: var(--tone-green-fg); background: var(--tone-green-bg); }
.diff-line[data-kind="del"] { color: var(--tone-red-fg); background: var(--tone-red-bg); }
.output-cut { margin: 0; color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); }

/* The style diff of a thread: the card's edge takes the thread's tone, its rows scroll inside it so the conversation keeps its room. */
.style-diff { --diff-tone: var(--thread-color, var(--ring)); display: flex; flex-direction: column; flex: none; margin: var(--space-2) var(--space-3) 0; border: var(--stroke-hairline) solid var(--border); border-inline-start: var(--stroke-emphasis) solid var(--diff-tone); border-radius: var(--radius-lg); background: var(--card); animation: block-in var(--duration-entrance) var(--ease-out-strong); }
.style-diff[data-closing="true"] { animation: popover-out var(--duration-swap) var(--ease-exit) forwards; pointer-events: none; }
.style-diff .step-head { border-radius: var(--radius-md); }
.style-diff .step-head > .nui-icon:first-child { color: var(--diff-tone); }
.style-body { display: flex; flex-direction: column; gap: var(--space-2); max-height: calc(var(--space-16) * 3); overflow: auto; padding: var(--space-1) var(--space-3) var(--space-3); scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.style-rows { display: flex; flex-direction: column; gap: var(--space-1-5); margin: 0; padding: 0; list-style: none; }
.style-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); min-width: 0; font-size: var(--text-small-size); line-height: var(--text-small-line); }
.style-prop { flex: 1 0 100%; color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); text-transform: capitalize; }
.style-value { display: inline-flex; align-items: center; gap: var(--space-1-5); min-width: 0; max-width: 100%; }
.style-text { min-width: 0; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line); }
.style-value[data-side="before"] .style-text { color: var(--muted-foreground); text-decoration: line-through; text-decoration-color: var(--tone-red-border); }
.style-swatch { flex: none; width: var(--space-4); height: var(--space-4); border-radius: var(--radius-sm); border: var(--stroke-hairline) solid var(--border); }
.style-token { flex: none; padding: 0 var(--space-1); border-radius: var(--radius-sm); background: var(--muted); color: var(--muted-foreground); font-family: var(--font-mono); font-size: var(--text-caption-size); line-height: var(--text-caption-line); }
.style-label { margin: 0; color: var(--muted-foreground); font-family: var(--font-mono); font-size: var(--text-mono-small-size); font-weight: 500; }
.style-more { margin: 0; color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); }

/* The closing summary of a fix. */
.summary { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3) var(--space-4); background: var(--tone-green-bg); border: var(--stroke-hairline) solid var(--tone-green-border); border-radius: var(--radius-lg); }
.summary-head { display: flex; align-items: center; gap: var(--space-2); color: var(--tone-green-fg); }
.summary-title { flex: 1; margin: 0; font-size: var(--text-label-size); line-height: var(--text-label-line); font-weight: 600; }
.summary-time { color: var(--muted-foreground); font-size: var(--text-caption-size); font-variant-numeric: tabular-nums; }
.files { display: flex; flex-direction: column; gap: var(--space-1); margin: 0; padding: 0; list-style: none; }
.files li { display: flex; align-items: center; gap: var(--space-2); min-width: 0; color: var(--muted-foreground); }
.files-more { padding-inline-start: var(--space-6); }
.checks { display: flex; flex-wrap: wrap; gap: var(--space-1-5); }

/* The line that says what Claude is doing now, and the composer under it. */
.now-slot { padding: 0 var(--space-4); }
.now { display: flex; align-items: center; gap: var(--space-2); min-height: var(--control-lg); margin-bottom: var(--space-2); padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3); background: var(--assistant-soft); border: var(--stroke-hairline) solid var(--assistant-border); border-radius: var(--radius-lg); font-size: var(--text-small-size); line-height: var(--text-small-line); animation: line-in var(--duration-entrance) var(--ease-out-strong); }
.now-label { flex: 1; min-width: 0; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.now[data-kind="waiting"] { background: var(--tone-amber-bg); border-color: var(--tone-amber-border); }
.now[data-kind="waiting"] .now-label { white-space: normal; }
.now-time { flex: none; color: var(--muted-foreground); font-family: var(--font-mono); font-size: var(--text-mono-small-size); font-variant-numeric: tabular-nums; }
.composer { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3) var(--space-4) var(--space-4); border-top: var(--stroke-hairline) solid var(--border); }
.composer-foot { display: flex; align-items: center; gap: var(--space-2); }
.composer-hint { flex: 1; min-width: 0; color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); }

/* The pictures of a thread: each figure holds its final size, so nothing jumps when one arrives. */
.pictures { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-2) 0; }
.shots { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.shot { margin: 0; width: min(var(--shot-width), var(--shot-share, 100%)); display: flex; flex-direction: column; gap: var(--space-1); }
.shots.pair .shot { --shot-share: calc(50% - var(--space-1)); }
.shot-open { display: block; position: relative; width: 100%; aspect-ratio: var(--shot-ratio); max-height: calc(var(--space-6) * 8); padding: 0; overflow: hidden; background: var(--secondary); border: var(--stroke-hairline) solid var(--border); border-radius: var(--radius-md); cursor: zoom-in; }
.shot-open:hover { border-color: var(--ring); }
.shot-open:focus-visible { outline: var(--stroke-emphasis) solid var(--ring); outline-offset: var(--stroke-hairline); }
.shot-open img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; opacity: 0; transition: opacity var(--duration-fast) var(--ease-standard); }
.shot[data-state="ready"] img { opacity: 1; }
.shot[data-state="ready"] .shot-skeleton, .shot[data-state="failed"] .shot-skeleton { display: none; }
.shot-skeleton { position: absolute; inset: 0; background: linear-gradient(90deg, var(--secondary), var(--accent), var(--secondary)); background-size: 200% 100%; animation: shot-wait 1.4s var(--ease-standard) infinite; }
.shot-failed { position: absolute; inset: 0; display: none; place-items: center; padding: var(--space-2); color: var(--muted-foreground); text-align: center; font-size: var(--text-caption-size); }
.shot[data-state="failed"] .shot-failed { display: grid; }
.shot[data-state="failed"] .shot-open, .shot[data-state="waiting"] .shot-open { cursor: default; }
.shot figcaption { color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); }
.lightbox-host { display: contents; pointer-events: auto; }
.picture-dialog { width: min(var(--shot-width), calc(100vw - var(--space-6) * 2)); max-width: none; }
.picture-dialog .nui-dialog__body { overflow-x: hidden; }
.picture-large { display: block; min-height: 0; max-width: 100%; max-height: calc(100vh - var(--space-6) * 6); margin: 0 auto; object-fit: contain; }
@keyframes shot-wait { from { background-position: 100% 0; } to { background-position: -100% 0; } }
@media (prefers-reduced-motion: reduce) { .shot-skeleton { animation: none; } .shot-open img { transition: none; } }

/* The calm note. */
.note-slot { padding: var(--space-2) var(--space-3) 0; }
.note-float { position: fixed; top: var(--chrome-inset); left: 50%; transform: translateX(-50%); width: min(calc(var(--flyout-width) * 2), calc(100vw - var(--space-4))); box-shadow: var(--shadow-float); border-radius: var(--radius-lg); animation: line-in var(--duration-entrance) var(--ease-out-strong); }

/* The floating thread beside a pin. */
.popover { position: fixed; width: 380px; max-width: calc(100vw - var(--space-4)); height: min(460px, calc(100vh - var(--space-4))); display: flex; flex-direction: column; background: var(--card); color: var(--card-foreground); border: var(--stroke-hairline) solid var(--border); border-radius: var(--radius-xl); box-shadow: var(--shadow-float-raised); animation: popover-in var(--duration-slow) var(--ease-out-expo); }
.popover[data-closing="true"] { animation: popover-out var(--duration-swap) var(--ease-exit) forwards; pointer-events: none; }
.popover .thread-view { overflow: hidden; border-radius: inherit; }
.popover::before { content: ""; position: absolute; width: var(--space-2); height: var(--space-2); background: var(--card); border: var(--stroke-hairline) solid var(--border); transform: rotate(45deg); }
.popover[data-side="end"]::before { left: calc(var(--space-1) * -1 - 1px); top: calc(var(--caret, 16px) - var(--space-1)); border-top-color: transparent; border-right-color: transparent; }
.popover[data-side="start"]::before { right: calc(var(--space-1) * -1 - 1px); top: calc(var(--caret, 16px) - var(--space-1)); border-bottom-color: transparent; border-left-color: transparent; }
.popover[data-side="below"]::before { top: calc(var(--space-1) * -1 - 1px); left: calc(var(--caret, 16px) - var(--space-1)); border-bottom-color: transparent; border-right-color: transparent; }
.popover[data-side="above"]::before { bottom: calc(var(--space-1) * -1 - 1px); left: calc(var(--caret, 16px) - var(--space-1)); border-top-color: transparent; border-left-color: transparent; }
.popover[data-side="inside"]::before { display: none; }

/* The comment box a pick opens. */
.box { position: fixed; width: 396px; max-width: calc(100vw - var(--space-4)); display: flex; flex-direction: column; background: var(--card); color: var(--card-foreground); border: var(--stroke-hairline) solid var(--border); border-radius: var(--radius-xl); box-shadow: var(--shadow-float-raised); animation: popover-in var(--duration-slow) var(--ease-out-expo); }
.box[data-closing="true"] { animation: popover-out var(--duration-swap) var(--ease-exit) forwards; pointer-events: none; }
.box .about { padding: var(--space-3) var(--space-4) 0; }
/* What a pick is about: the words a person reads, then the path a tool finds it by; each is one line, shortened with an ellipsis, and the path is the hover title. */
.about-words { display: flex; flex-direction: column; min-width: 0; }
.about-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--foreground); font-size: var(--text-label-size); line-height: var(--text-label-line); font-weight: 500; }
.about-detail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted-foreground); font-family: var(--font-mono); font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line); }
.box .composer { border-top: 0; padding-top: var(--space-2); }

/* The design view in the panel (ADR-0646): the header, the brief, the option rows and a footer that never scrolls away. */
.design-panel { container: design-panel / inline-size; --design-thumb-width: calc(var(--space-16) * 1.75); --design-thumb-height: calc(var(--space-16) * 1.25); display: flex; flex-direction: column; flex: 1; min-height: 0; }
.design-head { display: flex; align-items: flex-start; gap: var(--space-2); flex: none; padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4); border-bottom: var(--stroke-hairline) solid var(--border); }
.design-head-text { display: flex; flex: 1; flex-direction: column; gap: var(--space-0-5); min-width: 0; padding-block: var(--space-1); }
.design-crumb, .design-count-label, .design-reason-label { color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); font-weight: 500; }
.design-quote { flex: none; max-height: calc(var(--space-16) * 1.5); margin: 0; padding: var(--space-2) var(--space-3); overflow: auto; overflow-wrap: anywhere; background: var(--secondary); color: var(--muted-foreground); border-radius: var(--radius-md); font-size: var(--text-small-size); line-height: var(--text-small-line); }
.design-body { display: flex; flex: 1; flex-direction: column; gap: var(--space-3); min-height: 0; padding: var(--space-3) var(--space-4); overflow: auto; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.design-brief, .design-waiting, .design-rounds { display: flex; flex-direction: column; gap: var(--space-3); }
.design-rounds { gap: var(--space-2); }
.design-count { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.design-options { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; outline: none; border-radius: var(--radius-lg); }
.design-row { display: grid; grid-template-columns: var(--design-thumb-width) minmax(0, 1fr); align-items: center; gap: var(--space-3); padding: var(--space-2); background: var(--card); border: var(--stroke-hairline) solid var(--border); border-radius: var(--radius-lg); cursor: pointer; transition: border-color var(--duration-fast) var(--ease-standard), box-shadow var(--duration-fast) var(--ease-standard), background-color var(--duration-fast) var(--ease-standard); }
.design-row:hover { background: var(--secondary); }
.design-row[data-selected="true"] { border-color: var(--selection); box-shadow: 0 0 0 var(--focus-ring-width) var(--selection-fill); }
.design-row[data-skeleton] { cursor: default; }
.design-row[data-skeleton]:hover { background: var(--card); }
.design-row[data-pending] { cursor: default; min-height: calc(var(--space-16) * 2.15); }
.design-row[data-pending]:hover { background: var(--card); }
.design-row[data-pending] .design-row-text { gap: var(--space-2); }
.design-row[data-pending] .design-row-name { color: var(--muted-foreground); }
.design-key[data-pending] { color: var(--muted-foreground); }
.design-thumb-cell { position: relative; width: var(--design-thumb-width); height: var(--design-thumb-height); }
.design-thumb { position: absolute; inset: 0; overflow: hidden; background: var(--background); border: var(--stroke-hairline) solid var(--border); border-radius: var(--radius-md); }
.design-key { position: absolute; z-index: 1; top: var(--space-1); left: var(--space-1); min-width: var(--space-4); padding: 0 var(--space-1); text-align: center; background: var(--card); color: var(--muted-foreground); border: var(--stroke-hairline) solid var(--border); border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line); }
.design-row[data-selected="true"] .design-key { background: var(--selection); color: var(--selection-foreground); border-color: var(--selection); }
.design-row-text { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
.design-row-title { display: flex; align-items: baseline; gap: var(--space-1-5); margin: 0; font-size: var(--text-label-size); line-height: var(--text-label-line); font-weight: 600; }
.design-row-label { flex: none; color: var(--muted-foreground); }
.design-row-name { min-width: 0; overflow-wrap: anywhere; }
.design-row-reason, .design-note-line, .design-reason-text, .design-working { margin: 0; overflow-wrap: anywhere; color: var(--muted-foreground); font-size: var(--text-small-size); line-height: var(--text-small-line); }
.design-working-step { display: block; color: var(--foreground); }
.design-uses { display: flex; flex-wrap: wrap; gap: var(--space-1); margin: 0; padding: 0; list-style: none; }
.design-details { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-2); margin-top: var(--space-1); }
.design-details-toggle { width: auto; padding-inline: 0; }
.design-uses > li { min-width: 0; max-width: 100%; }
.design-uses .nui-badge { white-space: nowrap; }
.design-reasons { display: flex; flex-direction: column; gap: var(--space-2); animation: surface-in var(--duration-swap) var(--ease-standard); }
.design-reason { display: flex; flex-direction: column; gap: var(--space-0-5); }
.design-reason-text { color: var(--foreground); }
.design-reason-text[data-pending] { color: var(--muted-foreground); }
.design-skeleton { background: linear-gradient(90deg, var(--secondary), var(--accent), var(--secondary)); background-size: 200% 100%; animation: shot-wait 1.4s var(--ease-standard) infinite; }
.design-skeleton-line { height: var(--space-3); border-radius: var(--radius-sm); }
.design-row[data-skeleton] { min-height: calc(var(--space-16) * 2.15); }
.design-row[data-skeleton] .design-row-text { gap: var(--space-2); }
.design-skeleton-line[data-short="true"] { width: 60%; }
.design-refused { animation: surface-in var(--duration-swap) var(--ease-standard); }
.design-refused-actions { display: flex; align-items: center; gap: var(--space-2); }
.design-foot { display: flex; flex: none; flex-direction: column; gap: var(--space-2); padding: var(--space-3) var(--space-4) var(--space-4); background: var(--card); border-top: var(--stroke-hairline) solid var(--border); }
.design-revise { display: flex; flex-direction: column; }
.design-foot-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.design-hint [data-width="narrow"], .design-reason[data-summary] { display: none; }
.design-row { scroll-margin-block: var(--space-3); }
.design-hint { flex: 1; min-width: 0; color: var(--muted-foreground); font-size: var(--text-caption-size); line-height: var(--text-caption-line); }

/* The floating 280 px panel: each option row stacks, with the thumbnail full width on top, then the key and title on one line, the reason clamped to two lines (its full text is under Details), then the chips. The wide layout is untouched. */
@container design-panel (max-width: 21rem) {
  .design-row[data-pending] { min-height: calc(var(--space-16) * 3.4); }
  .design-row { grid-template-columns: auto minmax(0, 1fr); align-items: start; column-gap: var(--space-2); row-gap: var(--space-2); }
  .design-thumb-cell { display: contents; }
  .design-thumb { position: relative; inset: auto; grid-column: 1 / -1; height: calc(var(--space-16) * 1.5); }
  .design-key { position: static; margin-top: var(--space-0-5); }
  .design-row-reason { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  .design-row[data-skeleton] { min-height: calc(var(--space-16) * 3.4); }
  .design-hint [data-width="wide"] { display: none; }
  .design-foot-row { flex-wrap: wrap; row-gap: var(--space-2); }
  .design-hint { flex: 1 1 auto; min-width: max-content; }
  .design-hint [data-width="narrow"] { display: inline; white-space: nowrap; }
  .design-foot-row > :not(.design-hint) { margin-inline-start: auto; }
  .design-reason[data-summary] { display: flex; }
}

/* The ring and name tag of the picked element: the only thing design mode draws over the page. They are placed in window pixels, so they hold their size on screen at every zoom, and they take no click. */
.design-ring { position: fixed; pointer-events: none; border: var(--stroke-emphasis) solid var(--selection); border-radius: var(--radius-md); animation: surface-in var(--duration-swap) var(--ease-standard); }
.design-tag { position: fixed; max-width: calc(100vw - var(--space-8)); padding: 0 var(--space-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; background: var(--selection); color: var(--selection-foreground); border-radius: var(--radius-sm); font-size: var(--text-caption-size); line-height: var(--space-6); font-weight: 600; animation: surface-in var(--duration-swap) var(--ease-standard); }
.design-ring[data-closing="true"], .design-tag[data-closing="true"] { animation: popover-out var(--duration-swap) var(--ease-exit) forwards; }

/* The floating handle, where the page has no title bar slot. */
.handle { position: fixed; right: var(--chrome-inset); bottom: var(--chrome-inset); display: flex; align-items: center; gap: var(--space-2); animation: line-in var(--duration-entrance) var(--ease-out-strong); }

/* Pick mode and the pins. */
.highlight { position: fixed; pointer-events: none; outline: var(--stroke-emphasis) solid var(--selection); background: var(--selection-fill); }
.highlight[hidden], .tag[hidden] { display: none; }
.extra-mark[data-closing="true"] { animation: mark-out var(--duration-swap) var(--ease-exit) forwards; }
.extra-mark { position: fixed; pointer-events: none; outline: var(--stroke-emphasis) dashed var(--selection); outline-offset: calc(var(--stroke-emphasis) * -1); animation: mark-in var(--duration-entrance) var(--ease-out-strong); }
.tag { position: fixed; padding: 0 var(--space-2); background: var(--primary); color: var(--primary-foreground); border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: var(--text-caption-size); line-height: var(--text-caption-line); white-space: nowrap; }
.pin { position: fixed; display: grid; place-items: center; width: var(--space-6); height: var(--space-6); margin: calc((var(--space-6) + var(--space-2)) * -1) 0 0 calc(var(--space-2) * -1); padding: 0; border-radius: var(--radius-full); border: var(--stroke-emphasis) solid var(--thread-color, var(--card)); box-shadow: var(--shadow-float); font-family: var(--font-sans); font-size: var(--text-caption-size); line-height: 1; font-weight: 600; cursor: pointer; pointer-events: auto; transition: transform var(--duration-fast) var(--ease-standard); }
.pin:hover { transform: scale(1.1); }
.pin:active { transform: scale(0.96); }
.pin[hidden] { display: none; }
.pin:focus-visible { outline: var(--focus-ring-width) solid var(--ring); outline-offset: var(--focus-ring-gap); }
.pin[data-missing="true"] { border-style: dashed; border-color: var(--tone-neutral-border); }
.pin[data-state="working"] { animation: pin-pulse var(--duration-breath) var(--ease-breath) infinite; }
.pin[data-state="waiting"] { outline: var(--stroke-emphasis) dashed var(--tone-amber-fg); outline-offset: var(--space-0-5); }
.pin[data-state="closed"] { opacity: 0.5; }
.pin[data-group] { font-weight: 700; }
.pin[hidden][data-grouped] { display: none; }
.group-list { display: flex; flex-direction: column; min-height: 0; flex: 1; border-radius: inherit; overflow: hidden; }
.group-head { padding: var(--space-3) var(--space-4) var(--space-1); }
/* The list scrolls inside its own frame, so the focus ring is drawn on the frame and no row ever scrolls under it. */
.group-body { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: calc(var(--focus-ring-width) + var(--focus-ring-gap)); border-radius: inherit; }
.group-body:has(.log:focus-visible) { box-shadow: inset 0 0 0 var(--focus-ring-width) var(--ring); }
.group-body .log:focus-visible { box-shadow: none; }
.group-body .log { padding-block: var(--space-2); }
.group-title { margin: 0; font-size: var(--text-body-size); line-height: var(--text-body-line); font-weight: 600; }
.group-finished { padding: var(--space-1) 0; }
.group-back { padding: var(--space-2) var(--space-3) 0; }
/* The ring a style change draws round the element a thread follows, in the thread's tone; its fade is played from script on the kit's tokens, and it is only drawn, never hit. */
.morph-ring { position: fixed; pointer-events: none; border-radius: var(--radius-md); outline: var(--stroke-emphasis) solid var(--morph-color, var(--ring)); outline-offset: var(--space-0-5); }

@keyframes dock-in { from { transform: translateX(var(--space-6)); opacity: 0; } }
@keyframes dock-out { to { transform: translateX(var(--space-6)); opacity: 0; } }
@keyframes surface-in { from { opacity: 0; } }
@keyframes block-in { from { transform: translateY(var(--space-2)); opacity: 0; } }
@keyframes mark-in { from { opacity: 0; } }
@keyframes mark-out { to { opacity: 0; } }
@keyframes line-in { from { transform: translateY(var(--space-2)); opacity: 0; } }
@keyframes popover-in { from { transform: translateY(var(--space-2)); opacity: 0; } }
@keyframes popover-out { to { transform: translateY(var(--space-1)); opacity: 0; } }
${threadColorRules()}
@keyframes pin-pulse { 50% { box-shadow: 0 0 0 var(--space-1) var(--tone-amber-border); } }
@media (prefers-reduced-motion: reduce) { .dock, .surface, .block, .style-diff, .step-body, .now, .note-float, .popover, .box, .extra-mark, .design-ring, .design-tag, .design-refused, .design-reasons, .design-skeleton, .handle, .pin, .resizer::after { animation: none; transition: none; } }
/* The app's Reduce motion setting marks the page's root, which a shadow tree cannot match, so the controller marks the layer. This comes last so it wins over every state rule above and the kit's own. */
.layer[data-reduced="true"] *, .layer[data-reduced="true"] *::before, .layer[data-reduced="true"] *::after { animation: none; transition: none; }
`;
