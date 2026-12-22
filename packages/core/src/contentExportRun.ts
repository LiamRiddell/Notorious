/**
 * @module
 * The vault export's content half in the core (#1676, ADR-0404 addendum): it gathers every
 * block's pointer from the boards being exported, reads each asset they name once from the vault
 * worker (its registry entry and name, a content document's state or a file's bytes), runs the
 * model's `exportContent` over them and hands back the files the export worker writes beside the
 * boards, under the same top folder. A document is written by its plugin's writers whatever the
 * switch says; a pointer naming nothing the vault gives, a trashed asset, or one that will not
 * load writes nothing and is counted. The registry records who added an asset, never on which
 * device, so every file is written with the mark of the internet: the safe reading of "not
 * known to be added here".
 *
 * ```mermaid
 * flowchart LR
 *   BOARDS["Boards being exported"] --> POINTERS["Each block's content pointer"]
 *   POINTERS --> READ["Each asset once: entry, state or bytes"]
 *   READ --> RUN["exportContent"]
 *   RUN --> FILES["Worker files under the top folder"]
 * ```
 */
import {
  ASSET_ID_PATTERN,
  CrdtDocument,
  type ExportAsset,
  type ExportBoardAt,
  exportContent,
  type ExportPointer,
  safeFileName,
} from "@notorious/model";
import { loggedFallback } from "@notorious/validation/errorReports";
import { contentWorkerFiles, type WorkerFile } from "./exportThread.ts";
import type { VaultThread } from "./vaultThread.ts";
import { readAsset, readFileAsset } from "./vaultAssetCalls.ts";

/**
 * The most assets one export reads: as many as one export writes files.
 */
export const MAX_EXPORTED_ASSETS = 10_000;

/**
 * What the export reads of the vault: an asset's entry, a document's state, a file's bytes.
 */
export type ContentExportVault = Pick<VaultThread, "assetRequest" | "readContent">;

/**
 * Every block's pointer at a content document or file, on the boards being exported.
 */
export function exportPointersOf(boards: readonly ExportBoardAt[]): ExportPointer[] {
  return boards.flatMap(({ board }) =>
    board.blocks.flatMap((block) => {
      const asset = block.content?.asset;
      return asset === undefined || board.id === undefined
        ? []
        : [{ board: board.id, block: block.id, asset }];
    })
  );
}

/**
 * One asset as the export reads it, or null when the vault gives nothing usable for it.
 */
interface ReadAsset {
  readonly asset: ExportAsset;
  readonly document?: CrdtDocument;
  readonly bytes?: Uint8Array;
}

/**
 * Reads `id` from `vault`: its entry, then a document's state or a file's bytes. An asset the
 * vault does not hold, one in the trash and one that will not read are null; a failure is logged.
 */
async function readExported(vault: ContentExportVault, id: string): Promise<ReadAsset | null> {
  try {
    const view = await readAsset(vault, id);
    if (view === null || view.trashed) return null;
    const asset = { kind: view.kind, type: view.type, label: view.name, addedHere: false };
    if (view.kind === "document") {
      // Read once, kept by nothing in the vault worker: an export loads no content actor.
      const document = CrdtDocument.create();
      document.import(await vault.readContent(id));
      return { asset, document };
    }
    const file = await readFileAsset(vault, id);
    return { asset: { ...asset, type: file.type }, bytes: file.bytes };
  } catch (error) {
    return loggedFallback(error, null, "core");
  }
}

/**
 * What the export writes for the content the boards point at: the export worker's files under the
 * top folder, each pointing block's link to its file (by `board/block`, from the top folder), and
 * how many pointers wrote nothing.
 */
export interface VaultContent {
  readonly files: readonly WorkerFile[];
  readonly links: ReadonlyMap<string, string>;
  readonly missing: number;
}

/**
 * The content export of the boards of the vault `name` (`VaultContent`).
 */
export async function vaultContentFiles(
  vault: ContentExportVault,
  name: string,
  boards: readonly ExportBoardAt[],
): Promise<VaultContent> {
  const pointers = exportPointersOf(boards);
  if (pointers.length === 0) return { files: [], links: new Map(), missing: 0 };
  // Each asset of an id's form once, at most as many as an export writes files, one at a time; a
  // pointer of another form is never asked of the vault, and is counted as writing nothing.
  const ids = [...new Set(pointers.map((pointer) => pointer.asset))]
    .filter((id) => ASSET_ID_PATTERN.test(id))
    .slice(0, MAX_EXPORTED_ASSETS);
  const read = new Map<string, ReadAsset>();
  for (const id of ids) {
    const found = await readExported(vault, id);
    if (found !== null) read.set(id, found);
  }
  const exported = exportContent(pointers, {
    asset: (id) => read.get(id)?.asset,
    document: (id) => read.get(id)?.document,
    bytes: (id) => read.get(id)?.bytes,
  });
  // The boards' export makes its top folder from the vault's name the same way.
  const top = safeFileName(name, "", new Set());
  return {
    files: contentWorkerFiles(exported, top),
    links: exported.links,
    missing: exported.missing,
  };
}
