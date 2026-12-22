/**
 * @module
 * The asset registry's commands (#1664, ADR-0435), each an MCP tool: read one asset, find assets
 * for the storage view, read the vault's sizes by group, and rename, trash and restore. They are
 * vault commands without `anyScope`, so an agent is offered them only when its scope is the whole
 * vault: a board-scoped agent can reach no asset through them, and none of them writes an
 * asset's `project`, so no agent moves an asset into its scope.
 */
import type { VaultCommand } from "./registry.ts";
import { boolean, list, nullable, number, object, oneOf, text } from "./schema.ts";
// The protocol's shapes, not the model's: the model's main entry loads Loro, which the page
// cannot run, and the page imports these commands.
import {
  ASSET_GROUP_NAMES,
  ASSET_ID,
  ASSET_SORTS,
  MAX_ASSET_BATCH,
  MAX_ASSET_NAME,
  MAX_ASSET_PAGE,
} from "@notorious/protocol/assets";
import { ROW_FILE_DATA, ROW_FILE_GIVEN_NAME } from "@notorious/protocol";

/**
 * Some assets, by id: 1 to 100.
 */
const ASSETS = list(ASSET_ID, { min: 1, max: MAX_ASSET_BATCH });

/**
 * Builds an asset command.
 */
function asset<Input>(
  name: string,
  title: string,
  description: string,
  effect: "read" | "write",
  input: VaultCommand<Input>["input"],
): VaultCommand<Input> {
  return { kind: "vault", name, title, description, effect, input };
}

/**
 * The asset registry's commands.
 */
export const ASSET_COMMANDS: readonly VaultCommand[] = [
  asset(
    "vault.asset.read",
    "Read a file's details",
    "Answers one asset of the vault: whether it is a file or a document, its type sniffed from " +
      "its bytes, its group, its size in bytes, its name, who added it and when, its project " +
      "and whether it is in the trash, with `blocks`, every block on the vault's boards that " +
      "points at it (board and block id) as this device has read them, with no board opened. " +
      "Answers a null asset for an id the vault does not hold.",
    "read",
    object({ asset: ASSET_ID }),
  ),
  asset(
    "vault.asset.find",
    "Find files",
    "Answers a page of the vault's assets for the storage view, oldest first or largest " +
      "first, live or in the trash, of one group (image, video, audio, pdf, text, data, " +
      "archive, document or other) or every group, and added before a time when one is given. " +
      "`after` is the `next` of the page before. Nothing is removed because time passed.",
    "read",
    object({
      sort: oneOf(ASSET_SORTS),
      group: nullable(oneOf(ASSET_GROUP_NAMES)),
      trashed: boolean(),
      addedBefore: nullable(
        number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true, description: "A time" }),
      ),
      after: nullable(ASSET_ID),
      limit: number({ min: 1, max: MAX_ASSET_PAGE, whole: true }),
    }),
  ),
  asset(
    "vault.asset.storage",
    "Read the vault's storage",
    "Answers the vault's sizes: how many live assets of each group it holds and their bytes, " +
      "every live asset, what is in the trash, and the bytes its files take on disk with each " +
      "file counted once however many assets share it.",
    "read",
    object({}),
  ),
  {
    ...asset(
      "vault.asset.store",
      "Store a file",
      "Stores a file of any type in the vault as an asset and answers it (#1665). `data` is its " +
        "bytes in base64, at most 100 MB, and `name` the name it had. Its type is read from its " +
        "bytes, never its name: a file that is also another kind of file, a PDF that does not " +
        "start where a PDF starts, a video whose parts do not add up, JSON past 64 levels or " +
        "10 MB and an SVG with a script are refused by name and nothing is stored. The same " +
        "bytes stored again answer the asset they already are. Nothing on any board changes, " +
        "and it works whatever plugins are on.",
      "write",
      object({ data: ROW_FILE_DATA, name: ROW_FILE_GIVEN_NAME }),
    ),
  },
  asset(
    "vault.asset.file",
    "Read a file",
    "Answers a file asset's bytes in base64 with its type, read again from its bytes, and " +
      "whether it is a picture a page may draw. A file still on its way to this vault is " +
      "refused saying so.",
    "read",
    object({ asset: ASSET_ID }),
  ),
  asset(
    "vault.asset.rename",
    "Rename a file",
    "Gives an asset a new name, kept in a new sealed label file so no copy of the registry's " +
      "history holds a name. Nothing on any board changes.",
    "write",
    object({
      asset: ASSET_ID,
      name: text({ min: 1, max: MAX_ASSET_NAME, description: "The new name" }),
    }),
  ),
  asset(
    "vault.asset.trash",
    "Move files to the trash",
    "Moves 1 to 100 assets to the trash, all or none. A block that shows one shows it as in " +
      "the trash; its bytes stay until a person erases it.",
    "write",
    object({ assets: ASSETS }),
  ),
  asset(
    "vault.asset.restore",
    "Restore files from the trash",
    "Takes 1 to 100 assets out of the trash, all or none.",
    "write",
    object({ assets: ASSETS }),
  ),
];
