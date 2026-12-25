/**
 * @module
 * The colors and widths the overlay draws with, from the scene's theme (#1724): the selection,
 * the guides, the handles' fill (a contrast theme's, else the `selection-handle` token), the halo,
 * the padlock's disc and ink, the outlines' width under more contrast, the find color, the card
 * and the overlay's marks.
 */
import type { OverlayStyle } from "./overlay/overlayTypes.ts";
import type { OverlayTokens, SceneTheme } from "./sceneTheme.ts";
import { FALLBACK_OVERLAY } from "./sceneThemeFallback.ts";

/**
 * The overlay's style for `theme`.
 */
export function overlayStyleOf(theme: SceneTheme): OverlayStyle {
  return {
    selection: theme.selection,
    guide: theme.guide,
    handleFill: theme.handle ?? (theme.overlay ?? FALLBACK_OVERLAY).handle,
    font: theme.fontSans,
    halo: theme.canvas,
    lockFill: theme.lock ?? theme.card,
    lineWidth: theme.selectionWidth ?? 1,
    lockInk: theme.muted,
    find: theme.find ?? theme.selection,
    assistant: theme.assistant ?? theme.selection,
    card: theme.card,
    connector: theme.connector,
    ink: theme.cardForeground,
    border: theme.border,
    muted: theme.muted,
    mono: theme.fontMono,
    ...(theme.overlay === undefined ? {} : { marks: theme.overlay }),
    ...(theme.line === undefined ? {} : { line: theme.line }),
  };
}

/**
 * How far an outset kind's selection line sits outside its block in `theme`, in screen pixels,
 * `selection-offset-outset` (ADR-0418).
 */
export function outsetOf(theme: SceneTheme): number {
  return (theme.overlay ?? FALLBACK_OVERLAY).selectionOffsetOutset;
}

/**
 * The overlay's marks in `theme`, the light theme's when it names none.
 */
export function marksIn(theme: SceneTheme): OverlayTokens {
  return theme.overlay ?? FALLBACK_OVERLAY;
}
