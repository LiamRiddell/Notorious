/**
 * @module
 * How a vault's files leave it in an export, safely (#1676, ADR-0404 §3): each file asset is
 * written under a name every system accepts, with an extension from a fixed list chosen by its
 * sniffed type, never the name it came with. A type the list does not hold is written as `.bin`;
 * HTML as `.html.txt` and SVG as `.svg.txt`, so neither opens as a page or runs a script; no file
 * is written as a shortcut (`.url`, `.lnk` and the rest) or as `desktop.ini`. Every file this
 * device did not get from a person here carries the mark of the internet (`Zone.Identifier`,
 * `ZoneId=3`), so Windows warns before it runs. The asset list is written by a serializer that
 * sorts every key, so two devices exporting one vault write the same bytes.
 *
 * ```mermaid
 * flowchart LR
 *   ASSET["A file asset: label, sniffed type"] --> EXT["Extension from the fixed list<br/>or .bin, .html.txt, .svg.txt"]
 *   ASSET --> NAME["safeFileName of its label<br/>look-alike dots folded"]
 *   EXT & NAME --> FILE["files/name.ext"]
 *   ASSET -->|"not added here"| ZONE["name.ext:Zone.Identifier<br/>ZoneId=3"]
 *   LIST["The asset list"] --> SORTED["Keys sorted, the same bytes on every device"]
 * ```
 */
import { safeFileName } from "./exportFiles.ts";

/**
 * The extension a file of each sniffed type is written with. Nothing else: a type missing here
 * is written as `.bin`.
 */
export const EXPORT_EXTENSIONS: ReadonlyMap<string, string> = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/gif", ".gif"],
  ["image/webp", ".webp"],
  ["image/bmp", ".bmp"],
  ["application/pdf", ".pdf"],
  ["text/plain", ".txt"],
  ["text/markdown", ".md"],
  ["text/csv", ".csv"],
  ["application/json", ".json"],
  ["audio/mpeg", ".mp3"],
  ["audio/wav", ".wav"],
  ["video/mp4", ".mp4"],
  ["video/webm", ".webm"],
  ["application/zip", ".zip"],
  // Written as text, so neither opens as a page nor runs a script when opened.
  ["text/html", ".html.txt"],
  ["image/svg+xml", ".svg.txt"],
]);

/**
 * The extension of a type the list does not hold.
 */
export const UNKNOWN_EXTENSION = ".bin";

/**
 * What a Windows `Zone.Identifier` stream holds for a file from the internet.
 */
export const INTERNET_ZONE = "[ZoneTransfer]\r\nZoneId=3\r\n";

/**
 * Characters that look like a dot, folded to one before a name is made, so a label cannot pass
 * one off as an extension.
 */
const LOOK_ALIKE_DOTS = /[․‧。﹒．｡܁܂⸳⸼]/g;

/**
 * Names no exported file may take, compared without case: the folder settings Windows reads.
 */
const REFUSED_NAMES: ReadonlySet<string> = new Set(["desktop.ini", "autorun.inf", "thumbs.db"]);

/**
 * The extension a file of `type` is written with.
 */
export function exportExtension(type: string): string {
  return EXPORT_EXTENSIONS.get(type) ?? UNKNOWN_EXTENSION;
}

/**
 * The name a file asset labeled `label`, of sniffed `type`, is exported under: its label made
 * safe, with a trailing extension the label gave dropped when it is the one the type takes, and
 * the type's extension from the list, not one of `taken`. A label that would name a folder
 * setting file gets an underscore.
 */
export function exportedAssetName(label: string, type: string, taken: Set<string>): string {
  const extension = exportExtension(type);
  let stem = label.normalize("NFKC").replace(LOOK_ALIKE_DOTS, ".");
  // The type's own extension, `svg` of `.svg.txt`, is the one a label may already end with.
  const own = extension.split(".")[1] ?? "";
  if (own !== "" && stem.toLowerCase().endsWith(`.${own}`)) stem = stem.slice(0, -own.length - 1);
  if (REFUSED_NAMES.has(`${stem}${extension}`.toLowerCase().trim())) stem = `_${stem}`;
  return safeFileName(stem, extension, taken);
}

/**
 * `value` as JSON with every object's keys sorted and no spacing, so one value is always the same
 * bytes. Only plain JSON values: anything else is written as null.
 */
export function sortedJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (Array.isArray(value)) return `[${value.map((item: unknown) => sortedJson(item)).join(",")}]`;
  if (typeof value !== "object") return "null";
  const keys = Object.keys(value).sort();
  const fields = keys.map((key) => `${JSON.stringify(key)}:${sortedJson(Reflect.get(value, key))}`);
  return `{${fields.join(",")}}`;
}
