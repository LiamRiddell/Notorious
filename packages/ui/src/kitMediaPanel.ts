/**
 * @module
 * The media panel: the one frame every product picture and video sits in on the website, and
 * anywhere else the kit shows a picture as a feature. The kit's build does not carry it yet.
 *
 * A panel is a square, `media-panel-size` (480) wide (never wider than the space it is in, so it keeps
 * one size at every breakpoint and shrinks only when the space does). Inside it, from back to
 * front:
 *
 * 1. the backdrop, a copy of the same picture scaled up to cover the whole square. The copy is
 *    made ahead of time, a few dozen pixels wide and already blurred, so scaling it up is the blur
 *    and nothing is filtered while the page scrolls (a live `blur()` on a large element costs
 *    frames, which is why the canvas also draws its shadows as pre-blurred textures);
 * 2. a veil of the canvas color at 15 percent, so the picture in front reads in both
 *    themes: it lightens the backdrop in light and darkens it in dark;
 * 3. the picture or video, sharp and centered, at its own size or smaller to fit the square with
 *    `space-6` of even padding on every side, with the panel's radius and `shadow-lift`.
 *
 * ```mermaid
 * flowchart TB
 *   BACKDROP["Backdrop: pre-blurred copy, object-fit cover"] --> VEIL["Veil: canvas at 15 percent, 60 in the dark theme"]
 *   VEIL --> MEDIA["Picture or video: sharp, centered, fitted with space-6 padding"]
 * ```
 *
 * A clip's backdrop is its poster, never the playing video.
 *
 * Two modifiers change how the picture sits, and the plain panel is the default for most of a
 * page, so a page is not a grid of identical frames:
 *
 * - `nui-media-panel--fill`: the picture covers the whole square, cropped, with no backdrop. It is
 *   for a recording whose app text must stay legible at the panel's size, where fitting it whole
 *   would shrink the text (a tall chat, a wide board with the chat at one edge). The page chooses
 *   which edge stays with `object-position`.
 * - `nui-media-panel--plain`: no square, no backdrop and no veil. The picture takes the width it
 *   is given at its own proportions, with the panel's radius, `shadow-lift` and a hairline. It is
 *   for a recording that is the point of its section.
 */

/**
 * How much of the canvas color covers the backdrop in the light theme, as a percentage.
 */
export const MEDIA_PANEL_VEIL_PERCENT = 15;

/**
 * How much of the canvas color covers the backdrop in the dark theme, as a percentage. The
 * recordings are made in the light theme, so their blurred backdrop is bright; a stronger veil
 * keeps it from reading as a gray slab on a dark page.
 */
export const MEDIA_PANEL_DARK_VEIL_PERCENT = 60;

/**
 * The panel's sheet.
 */
export const MEDIA_PANEL_CSS: string = [
  ".nui-media-panel { position: relative; display: grid; place-items: center; " +
  "width: min(var(--media-panel-size), 100%); aspect-ratio: 1 / 1; container-type: size; " +
  "overflow: hidden; border-radius: var(--radius-panel-large); background: var(--muted); }",
  '.nui-media-panel::after { content: ""; position: absolute; inset: 0; ' +
  `background: light-dark(color-mix(in srgb, var(--canvas) ${MEDIA_PANEL_VEIL_PERCENT}%, transparent), ` +
  `color-mix(in srgb, var(--canvas) ${MEDIA_PANEL_DARK_VEIL_PERCENT}%, transparent)); ` +
  "box-shadow: inset 0 0 0 1px var(--border); border-radius: inherit; pointer-events: none; }",
  ".nui-media-panel__backdrop { position: absolute; inset: 0; width: 100%; height: 100%; " +
  "max-width: none; object-fit: cover; }",
  ".nui-media-panel__media { position: relative; z-index: 1; display: block; " +
  "border-radius: var(--radius-xl); box-shadow: var(--shadow-lift); overflow: hidden; }",
  ".nui-media-panel__media img, video.nui-media-panel__media { display: block; width: auto; " +
  "height: auto; max-width: calc(100cqw - var(--space-6) * 2); " +
  "max-height: calc(100cqh - var(--space-6) * 2); }",
  ".nui-media-panel--fill .nui-media-panel__backdrop { display: none; }",
  ".nui-media-panel--fill::after { z-index: 2; background: none; }",
  ".nui-media-panel--fill .nui-media-panel__media { position: absolute; inset: 0; " +
  "width: 100%; height: 100%; border-radius: 0; box-shadow: none; }",
  ".nui-media-panel--fill .nui-media-panel__media img, " +
  ".nui-media-panel--fill video.nui-media-panel__media { width: 100%; height: 100%; " +
  "max-width: none; max-height: none; object-fit: cover; }",
  ".nui-media-panel--plain { width: 100%; aspect-ratio: auto; container-type: normal; " +
  "overflow: visible; background: none; border-radius: var(--radius-xl); }",
  ".nui-media-panel--plain::after, .nui-media-panel--plain .nui-media-panel__backdrop " +
  "{ display: none; }",
  ".nui-media-panel--plain .nui-media-panel__media { width: 100%; " +
  "outline: 1px solid var(--border); outline-offset: -1px; }",
  ".nui-media-panel--plain .nui-media-panel__media img, " +
  ".nui-media-panel--plain video.nui-media-panel__media { width: 100%; max-width: 100%; " +
  "max-height: none; }",
].join("\n");
