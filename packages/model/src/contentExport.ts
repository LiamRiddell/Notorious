/**
 * @module
 * The export runner's content half (#1676): it follows every block's pointer to the asset it
 * names and writes each asset once, however many blocks show it. A content document is written by
 * its owner's writers whatever the plugin switch says (ADR-0406 §2): Markdown always, CSV when
 * the type writes it, each under `content/`. A file asset is written under `files/` by
 * `exportedAssetName`, with the mark of the internet unless a person added it on this device. The
 * asset list, `assets.json`, names every asset written, sorted by id with sorted keys, so two
 * devices export one vault to the same bytes. A pointer naming no asset the vault's registry holds
 * writes nothing and is counted; no path is ever made from a pointer or a label but through the
 * safe name, so nothing written reaches outside the export folder. `readAssetList` reads the list
 * back for the JSON Canvas import, refusing any path that is not one the runner writes.
 *
 * ```mermaid
 * flowchart LR
 *   POINTERS["Every block's pointer"] --> ONCE["Each asset once"]
 *   ONCE -->|"document"| WRITERS["Owner's writers: .md, .csv"]
 *   ONCE -->|"file"| FILE["files/safe name, Zone.Identifier"]
 *   WRITERS & FILE --> LIST["assets.json, sorted"]
 *   ONCE --> LINKS["Each block's link to what it shows"]
 * ```
 */
import {
  checkJson,
  type Infer,
  list,
  literal,
  object,
  oneOf,
  refine,
  text,
} from "@notorious/validation";
import type { CrdtDocument } from "./crdt.ts";
import type { AssetEntry } from "./assets/assetRegistry.ts";
import { contentExport } from "./content/contentReaders.ts";
import { exportedAssetName, INTERNET_ZONE, sortedJson } from "./assetExport.ts";

/**
 * The form of an asset id: a vault id.
 */
const ASSET_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * A block's pointer, as the derived pointer table lists it.
 */
export interface ExportPointer {
  readonly board: string;
  readonly block: string;
  readonly asset: string;
}

/**
 * An asset as the registry describes it to an export.
 */
export interface ExportAsset {
  readonly kind: "document" | "file";
  /**
   * A document's content type, or a file's sniffed type.
   */
  readonly type: string;
  /**
   * The name a person gave it, from its label file; empty when it has none.
   */
  readonly label: string;
  /**
   * True when a person added it on this device, so it carries no mark of the internet.
   */
  readonly addedHere: boolean;
}

/**
 * How the registry's `entry` reads to an export (ADR-0435): its name from its label file, and
 * whether a person added it on this device, as `addedHere` tells from its writer. A trashed asset
 * is not exported.
 */
export function exportAssetOf(
  entry: AssetEntry,
  label: string,
  addedHere: (addedBy: string) => boolean,
): ExportAsset | undefined {
  if (entry.trashed) return undefined;
  return { kind: entry.kind, type: entry.type, label, addedHere: addedHere(entry.addedBy) };
}

/**
 * What the runner reads the vault through: the registry's entries, a content document's current
 * state and a file's bytes, each undefined when the vault cannot give it.
 */
export interface ExportVault {
  asset(id: string): ExportAsset | undefined;
  document(id: string): CrdtDocument | undefined;
  bytes(id: string): Uint8Array | undefined;
}

/**
 * One file the export writes, its path relative to the export folder, and whether it carries
 * the mark of the internet.
 */
export interface ExportedFile {
  readonly path: string;
  readonly contents: string | Uint8Array;
  readonly zone: string | null;
}

/**
 * What the runner answers: the files, each pointed block's link to what it shows, and how many
 * pointers named nothing the vault could give.
 */
export interface ContentExport {
  readonly files: readonly ExportedFile[];
  readonly links: ReadonlyMap<string, string>;
  readonly missing: number;
}

/**
 * The key a block's link is kept under.
 */
export function linkKey(board: string, block: string): string {
  return `${board}/${block}`;
}

/**
 * Writes every asset `pointers` name, once each, from `vault`.
 */
export function exportContent(
  pointers: readonly ExportPointer[],
  vault: ExportVault,
): ContentExport {
  // Each asset once, in id order, so the files and the list come out the same on every device.
  const assets = [...new Set(pointers.map((pointer) => pointer.asset))].sort();
  const taken = new Set<string>(["assets.json"]);
  const paths = new Map<string, string>();
  const files: ExportedFile[] = [];
  const listed: Record<string, unknown>[] = [];
  for (const id of assets) {
    const asset = ASSET_ID.test(id) ? vault.asset(id) : undefined;
    const written = asset === undefined ? null : writeAsset(id, asset, vault, taken);
    if (asset === undefined || written === null) continue;
    files.push(...written.files);
    paths.set(id, written.link);
    listed.push({
      id,
      kind: asset.kind,
      type: asset.type,
      files: written.files.map((file) => file.path),
    });
  }
  // Every pointing block links to what its asset was written as; a pointer to nothing is counted.
  const links = new Map<string, string>();
  let missing = 0;
  for (const pointer of pointers) {
    const path = paths.get(pointer.asset);
    if (path === undefined) missing++;
    else links.set(linkKey(pointer.board, pointer.block), path);
  }
  files.push({
    path: "assets.json",
    contents: `${sortedJson({ format: 1, assets: listed })}\n`,
    zone: null,
  });
  return { files, links, missing };
}

/**
 * The files one asset is written as and the one a block links to, or null when the vault cannot
 * give its content.
 */
function writeAsset(
  id: string,
  asset: ExportAsset,
  vault: ExportVault,
  taken: Set<string>,
): { files: ExportedFile[]; link: string } | null {
  if (asset.kind === "file") {
    const bytes = vault.bytes(id);
    if (bytes === undefined) return null;
    const path = `files/${exportedAssetName(asset.label || id, asset.type, taken)}`;
    return {
      files: [{ path, contents: bytes, zone: asset.addedHere ? null : INTERNET_ZONE }],
      link: path,
    };
  }
  const document = vault.document(id);
  if (document === undefined) return null;
  const markdown = contentExport(asset.type, document, "markdown");
  if (typeof markdown !== "string") return null;
  const stem = exportedAssetName(asset.label || id, "text/markdown", taken).replace(/\.md$/, "");
  const files: ExportedFile[] = [{ path: `content/${stem}.md`, contents: markdown, zone: null }];
  const csv = contentExport(asset.type, document, "csv");
  if (typeof csv === "string") {
    taken.add(`${stem}.csv`.toLowerCase());
    files.push({ path: `content/${stem}.csv`, contents: csv, zone: null });
  }
  return { files, link: files[0]?.path ?? "" };
}

/**
 * The form of a path the runner writes for an asset: a file in `files/` or `content/`, one name
 * deep, not hidden, holding no character Windows refuses.
 */
const ASSET_PATH_FORM = /^(files|content)\/(?!\.)[^/\\:<>"|?*]{1,128}$/;

/**
 * Whether `path` is one the runner writes: of `ASSET_PATH_FORM` and holding no control character.
 */
function isAssetPath(path: string): boolean {
  if (!ASSET_PATH_FORM.test(path)) return false;
  for (let at = 0; at < path.length; at++) if (path.charCodeAt(at) < 0x20) return false;
  return true;
}

/**
 * The asset list as the import reads it, every value checked.
 */
const ASSET_LIST = object({
  format: literal(1),
  assets: list(
    object({
      id: text({ min: 26, max: 26, pattern: ASSET_ID }),
      kind: oneOf(["document", "file"] as const),
      type: text({ min: 1, max: 128 }),
      files: list(
        refine(text({ min: 7, max: 140 }), isAssetPath, "must be a path the export writes"),
        {
          min: 1,
          max: 2,
        },
      ),
    }),
    { max: 1_000_000 },
  ),
});

/**
 * One asset the list names.
 */
export type ListedAsset = Infer<typeof ASSET_LIST>["assets"][number];

/**
 * The assets an exported `assets.json` names, or null when it is not a list the runner writes:
 * a path outside `files/` and `content/`, one naming a parent, an id of no form or one twice.
 */
export function readAssetList(json: string): readonly ListedAsset[] | null {
  const read = checkJson(ASSET_LIST, json, "asset list");
  if (!read.ok) return null;
  const ids = read.value.assets.map((asset) => asset.id);
  if (new Set(ids).size !== ids.length) return null;
  return read.value.assets;
}
