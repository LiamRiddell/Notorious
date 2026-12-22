/**
 * @module
 * Escaping for the website build, kept apart so the kit's tag renderer and the page builder can
 * both use it.
 */

/**
 * Escapes text for use in HTML text and in a quoted attribute.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
