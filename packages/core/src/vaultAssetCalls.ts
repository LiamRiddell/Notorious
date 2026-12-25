/**
 * @module
 * The core's calls to the vault worker's asset registry (ADR-0435), each answer read through
 * its protocol schema before the rest of the core sees it, so a worker that answered the wrong
 * shape is refused by name.
 */
import {
  ASSET_ID,
  ASSET_PAGE,
  ASSET_QUERY,
  ASSET_TOTALS,
  ASSET_VIEW,
  type AssetFileAnswer,
  type AssetPage,
  type AssetQuery,
  type AssetTotalsAnswer,
  type AssetView,
  MAX_ASSET_BATCH,
} from "@notorious/protocol/assets";
import { PICTURE_NAMES } from "@notorious/protocol";
import { ArgumentError } from "@notorious/validation/errors";
import {
  boolean,
  bytes,
  check,
  list,
  nullable,
  object,
  ownField,
  text,
} from "@notorious/validation";
import { decodeBase64Sliced, encodeBase64Sliced } from "./base64Slices.ts";
import { rememberStored } from "./storedAssets.ts";
import { readVaultAnswer, type VaultThread } from "./vaultThread.ts";
import type { AttachedVault } from "./attachedVault.ts";
import type { SearchService } from "./searchService.ts";

/**
 * A file the worker read back, before it is turned into base64.
 */
const STORED_FILE = object({
  bytes: bytes({ max: 1024 * 1024 * 1024 }),
  type: text({ max: 72 }),
  picture: boolean(),
});

/**
 * A message to the vault worker's asset registry, to its rail layout setting (ADR-0465) or about a
 * content document that crosses vaults (#1674), or the request for the tree's settings again (#2290).
 */
export type AssetMessage = Readonly<Record<string, unknown>> & {
  readonly type:
    | `vault.assets.${string}`
    | `vault.rail.${string}`
    | `vault.content.${string}`
    | `vault.recipe.${string}`
    | "vault.settings";
};

/**
 * One asset and the blocks that point at it, as `vault.asset.read` answers.
 */
export interface AssetWithPlaces {
  readonly asset: AssetView | null;
  readonly blocks: readonly { readonly board: string; readonly block: string }[];
}

/**
 * One asset, or null when the vault holds none by that id.
 */
export async function readAsset(
  vault: Pick<VaultThread, "assetRequest">,
  asset: string,
): Promise<AssetView | null> {
  const value = await vault.assetRequest({ type: "vault.assets.get", asset });
  return readVaultAnswer(nullable(ASSET_VIEW), value, "asset");
}

/**
 * A file asset's bytes and its type sniffed again by the vault worker.
 */
export async function readFileAsset(
  vault: Pick<VaultThread, "assetRequest">,
  asset: string,
): Promise<{ readonly bytes: Uint8Array; readonly type: string }> {
  const value = await vault.assetRequest({ type: "vault.assets.file", asset });
  const file = readVaultAnswer(STORED_FILE, value, "file");
  return { bytes: file.bytes, type: file.type };
}

/**
 * Which of the pictures named in `assets` the vault has no file for now (#4352). The names are
 * those a block's `image` holds.
 */
export async function missingPictures(
  vault: Pick<VaultThread, "assetRequest">,
  assets: readonly string[],
): Promise<readonly string[]> {
  const value = await vault.assetRequest({ type: "vault.assets.missing", assets });
  return readVaultAnswer(PICTURE_NAMES, value, "missing pictures");
}

/**
 * A page of the storage view's finder.
 */
export async function findAssets(
  vault: Pick<VaultThread, "assetRequest">,
  query: AssetQuery,
): Promise<AssetPage> {
  const value = await vault.assetRequest({ type: "vault.assets.find", query });
  return readVaultAnswer(ASSET_PAGE, value, "assets");
}

/**
 * The vault's sizes by group.
 */
export async function assetTotals(vault: VaultThread): Promise<AssetTotalsAnswer> {
  const value = await vault.assetRequest({ type: "vault.assets.totals" });
  return readVaultAnswer(ASSET_TOTALS, value, "storage");
}

/**
 * Renames one asset and answers it as it now reads.
 */
export async function renameAsset(
  vault: VaultThread,
  asset: string,
  name: string,
): Promise<AssetView> {
  const value = await vault.assetRequest({ type: "vault.assets.rename", asset, name });
  return readVaultAnswer(ASSET_VIEW, value, "asset");
}

/**
 * Moves assets to the trash or back, all or none, and answers them as they now read.
 */
export async function trashAssets(
  vault: VaultThread,
  assets: readonly string[],
  trashed: boolean,
): Promise<readonly AssetView[]> {
  const value = await vault.assetRequest({ type: "vault.assets.trash", assets, trashed });
  return readVaultAnswer(list(ASSET_VIEW, { max: 100 }), value, "assets");
}

/**
 * A command's input read as the finder's query, refused by name when it is not one.
 */
export function assetQueryOf(input: unknown): AssetQuery {
  const read = check(ASSET_QUERY, input);
  if (!read.ok) {
    throw new ArgumentError({
      message: `input: ${read.problem.message}`,
      context: { argument: "input" },
    });
  }
  return read.value;
}

/**
 * A command's `assets` read as 1 to 100 asset ids, refused by name otherwise.
 */
export function assetIdsOf(input: unknown): readonly string[] {
  const read = check(list(ASSET_ID, { min: 1, max: MAX_ASSET_BATCH }), ownField(input, "assets"));
  if (!read.ok) {
    throw new ArgumentError({
      message: `assets: ${read.problem.message}`,
      context: { argument: "assets" },
    });
  }
  return read.value;
}

/**
 * What an asset command answers.
 */
export type AssetAnswer =
  | AssetWithPlaces
  | AssetFileAnswer
  | AssetPage
  | AssetTotalsAnswer
  | { readonly asset: AssetView }
  | { readonly assets: readonly AssetView[] };

/**
 * True for one of the asset registry's commands (`vault.asset.*`).
 */
export function isAssetCommand(name: string): boolean {
  return name.startsWith("vault.asset.");
}

/**
 * The text field `key` of a command's input, which its schema has checked.
 */
function textOf(input: unknown, key: string): string {
  const value = ownField(input, key);
  return typeof value === "string" ? value : "";
}

/**
 * Runs one asset command against `vault` (ADR-0435). `vault.asset.read` adds the blocks that
 * point at the asset, from the search worker's derived table, on this vault's boards only, with
 * no board opened.
 */
export async function runAssetCommand(
  name: string,
  input: unknown,
  vault: AttachedVault,
  search: SearchService,
): Promise<AssetAnswer> {
  switch (name) {
    // A read adds the blocks that point at the asset, checked to this vault's boards.
    case "vault.asset.read": {
      const asset = await readAsset(vault.thread, textOf(input, "asset"));
      if (asset === null) return { asset: null, blocks: [] };
      const boards = new Set(vault.boardList().map((board) => board.id));
      return { asset, blocks: await search.placesOf(asset.id, boards) };
    }
    // A store reads the file from base64 and the worker checks it before anything is written.
    case "vault.asset.store": {
      const value = await vault.thread.assetRequest({
        type: "vault.assets.store",
        bytes: await decodeBase64Sliced(textOf(input, "data")),
        name: textOf(input, "name"),
        addedBy: "person",
        project: null,
        added: Date.now(),
      });
      const stored = readVaultAnswer(ASSET_VIEW, value, "asset");
      rememberStored(vault.thread, { asset: stored.id });
      return { asset: stored };
    }
    case "vault.asset.file": {
      const value = await vault.thread.assetRequest({
        type: "vault.assets.file",
        asset: textOf(input, "asset"),
      });
      const file = readVaultAnswer(STORED_FILE, value, "file");
      return { data: await encodeBase64Sliced(file.bytes), type: file.type, picture: file.picture };
    }
    case "vault.asset.find":
      return await findAssets(vault.thread, assetQueryOf(input));
    case "vault.asset.storage":
      return await assetTotals(vault.thread);
    // The writes answer the assets as they now read.
    case "vault.asset.rename":
      return {
        asset: await renameAsset(vault.thread, textOf(input, "asset"), textOf(input, "name")),
      };
    case "vault.asset.trash":
    case "vault.asset.restore":
      return {
        assets: await trashAssets(vault.thread, assetIdsOf(input), name === "vault.asset.trash"),
      };
    default:
      throw new ArgumentError({
        message: `${name} is no asset command`,
        context: { argument: "name" },
      });
  }
}
