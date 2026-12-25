/**
 * @module
 * The vault worker's asset registry messages from the core (ADR-0435), read field by field before
 * anything acts on them, kept apart from `vaultMessages.ts` so the registry's requests sit in one
 * place. Every request is answered with `{ type: "vault.reply", id, value }`, or an error reply
 * naming what was wrong.
 *
 * | Message | Fields | Answer |
 * | --- | --- | --- |
 * | `vault.assets.get` | `asset` | the asset as read, or null |
 * | `vault.assets.find` | `query` (sort, group, trashed, addedBefore, after, limit) | a page of assets and the id to ask after next |
 * | `vault.assets.totals` | nothing | the sizes by group, the trash and the bytes on disk |
 * | `vault.assets.rename` | `asset`, `name` | the asset as it now reads |
 * | `vault.assets.trash` | `assets` (1 to 100), `trashed` | the assets as they now read |
 * | `vault.assets.store` | `bytes` (a file of any type, at most 100 MB), `name`, `addedBy`, `project`, `added` | the asset it is, once stored, or a refusal by name |
 * | `vault.assets.file` | `asset` | the file's `bytes`, its `type` sniffed again and whether it is a `picture` the page may draw |
 * | `vault.assets.missing` | `assets` (pictures' names, as blocks hold them) | those whose file the vault doesn't have now |
 */
import {
  boolean,
  bytes,
  check,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  ownField,
  text,
  variant,
} from "@notorious/validation";
import { errorReply, PICTURE_NAMES, TREE_ENTRY_PATTERN } from "@notorious/protocol";
import { ASSET_ID, ASSET_QUERY, MAX_ASSET_BATCH, MAX_ASSET_NAME } from "@notorious/protocol/assets";
import { missingPictures } from "./vaultFiles.ts";
import type { VaultService } from "./vaultService.ts";

/**
 * The largest file one store carries: 100 MB, as a row's file may be.
 */
const MAX_STORED_FILE = 100 * 1024 * 1024;

const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A name a person gives an asset: 1 to 255 characters; hidden characters are cleaned when the
 * label is written.
 */
const ASSET_NAME = text({ min: 1, max: MAX_ASSET_NAME * 4, description: "The asset's name" });

/**
 * The asset messages the worker takes.
 */
const ASSET_MESSAGE = variant("type", [
  object({ type: literal("vault.assets.get"), id: REQUEST_ID, asset: ASSET_ID }),
  object({ type: literal("vault.assets.find"), id: REQUEST_ID, query: ASSET_QUERY }),
  object({ type: literal("vault.assets.totals"), id: REQUEST_ID }),
  object({
    type: literal("vault.assets.rename"),
    id: REQUEST_ID,
    asset: ASSET_ID,
    name: ASSET_NAME,
  }),
  object({
    type: literal("vault.assets.store"),
    id: REQUEST_ID,
    bytes: bytes({ max: MAX_STORED_FILE }),
    name: text({ max: 1_024 }),
    addedBy: text({ max: 480 }),
    project: nullable(text({ max: 32, pattern: TREE_ENTRY_PATTERN })),
    added: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  }),
  object({ type: literal("vault.assets.file"), id: REQUEST_ID, asset: ASSET_ID }),
  object({ type: literal("vault.assets.missing"), id: REQUEST_ID, assets: PICTURE_NAMES }),
  object({
    type: literal("vault.assets.trash"),
    id: REQUEST_ID,
    assets: list(ASSET_ID, { min: 1, max: MAX_ASSET_BATCH }),
    trashed: boolean(),
  }),
]);

/**
 * An asset message, read.
 */
type AssetMessage = Infer<typeof ASSET_MESSAGE>;

/**
 * The asset message types.
 */
export const ASSET_MESSAGE_TYPES = [
  "vault.assets.get",
  "vault.assets.find",
  "vault.assets.totals",
  "vault.assets.rename",
  "vault.assets.trash",
  "vault.assets.store",
  "vault.assets.file",
  "vault.assets.missing",
] as const;

const ASSET_MESSAGE_TYPE = oneOf(ASSET_MESSAGE_TYPES);

/**
 * Runs one asset request against the open vault.
 */
async function runAssetMessage(vault: VaultService, message: AssetMessage): Promise<unknown> {
  const assets = await vault.assets();
  switch (message.type) {
    case "vault.assets.get":
      return await assets.get(message.asset);
    case "vault.assets.find":
      return await assets.find(message.query);
    case "vault.assets.totals":
      return await assets.totals();
    case "vault.assets.rename":
      return await assets.rename(message.asset, message.name);
    case "vault.assets.trash":
      return await assets.setTrashed(message.assets, message.trashed);
    case "vault.assets.store":
      return await assets.storeFile(message.bytes, message);
    case "vault.assets.file":
      return await assets.readFile(message.asset);
    case "vault.assets.missing":
      return await missingPictures(vault, message.assets);
  }
}

/**
 * Offers a message to the registry: answers false when it is not an asset message, so the
 * vault's other handlers take it; otherwise runs it and posts the answer.
 */
export function handleAssetMessage(
  vault: () => VaultService,
  data: unknown,
  post: (
    reply: { type: "vault.reply"; id: number; value: unknown } | ReturnType<typeof errorReply>,
  ) => void,
): boolean {
  const type = check(ASSET_MESSAGE_TYPE, ownField(data, "type"));
  if (!type.ok) return false;
  const request = check(REQUEST_ID, ownField(data, "id"));
  if (!request.ok) {
    post(errorReply(null, "invalid_message", `${type.value}: id must be a whole number`));
    return true;
  }
  const id = request.value;
  const message = check(ASSET_MESSAGE, data, type.value);
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(id, "invalid_message", `${path}: ${problem}`));
    return true;
  }
  // Starting the work inside the promise turns a throw before the first await (no vault open)
  // into a reply, like any other failure.
  Promise.resolve().then(() => runAssetMessage(vault(), message.value)).then(
    (value) => post({ type: "vault.reply", id, value }),
    (error: unknown) =>
      post(errorReply(id, "handler_failed", error instanceof Error ? error.message : "failed")),
  );
  return true;
}
