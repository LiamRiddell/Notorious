/**
 * @module
 * The file types a board's picture is made as and the formats a board exports to beyond the open
 * text ones (#1735, ADR-0513). They sit apart so the page, the core and the commands read one list.
 */

/**
 * The file types a painted picture is made as: a PNG, or a JPEG, which has no transparency.
 */
export const PICTURE_FILE_TYPES = ["png", "jpg"] as const;

/**
 * A painted picture's file type.
 */
export type PictureFileType = (typeof PICTURE_FILE_TYPES)[number];

/**
 * The formats a board exports to beyond JSON Canvas, Markdown and CSV: a PNG, a JPEG, a PDF, a
 * Mermaid diagram's SVG drawing (`svg`) and its source (`mmd`), and the board's own SVG picture
 * (`boardsvg`), written by the same painter as the PNG.
 */
export const WINDOW_EXPORT_FORMATS = ["png", "jpg", "pdf", "svg", "boardsvg", "mmd"] as const;
