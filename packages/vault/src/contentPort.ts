/**
 * @module
 * A loaded content document's port, on the vault worker's side (ADR-0436): what the content
 * worker sends on it, read before anything is done. A batch of changes (Loro update bytes) goes
 * to the crash journal and is told kept (`{ kept: n }`) once it and every batch before it are in
 * the journal (`portKeeper.ts`); `{ save: { chunks, through, number } }` hands the chunks the
 * content actor cut, appended as this replica's next chunks and answered
 * `{ saved: through, chunked: number }` (`saved` left out when the save held no batch of this
 * port), with the document's snapshot when one is cut with them (`FIRST_SNAPSHOT_BYTES`,
 * ADR-0441); the end marker lets the document go once every append is on disk. Anything else on the
 * port is passed over. A port counts for the load it was made for: once the document is loaded again
 * (its content worker failed), what still arrives on the old port is kept, and never empties the
 * journal or lets the document go, since both are the new load's.
 */
import { BOARD_END } from "@notorious/protocol";
import { bytes, check, list, number, object, optional } from "@notorious/validation";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import type { ContentFiles, ContentLoad } from "./contentFiles.ts";
import type { VaultService } from "./vaultService.ts";
import type { VaultAssets } from "./vaultAssets.ts";
import { MAX_CHUNK_PAYLOAD, MAX_SNAPSHOT_BYTES } from "./files.ts";
import { isFileSystemError } from "./fileFailures.ts";
import { type Keeper, keeper } from "./portKeeper.ts";

/**
 * The most chunks one save hands over.
 */
export const MAX_SAVE_CHUNKS = 64;

/**
 * How many bytes of chunks one save must hold for the content actor to cut a snapshot of its live
 * copy with them (ADR-0441): a burst, such as an import of a table, that a compaction would
 * otherwise read as a whole history of a million operations. A snapshot costs the actor about a
 * second at a million cells, so it is cut for a burst alone, never for ordinary typing.
 */
export const FIRST_SNAPSHOT_BYTES = 8 * 1024 * 1024;

const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A save the content actor cut: its chunks, how many of the port's batches they hold, and its
 * number among the port's saves.
 */
const SAVE = object({
  save: object({
    chunks: list(bytes({ min: 1, max: MAX_CHUNK_PAYLOAD }), { min: 1, max: MAX_SAVE_CHUNKS }),
    through: COUNT,
    number: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
    snapshot: optional(bytes({ min: 1, max: MAX_SNAPSHOT_BYTES })),
  }),
});

/**
 * The port's books: the load it was made for, how many batches it carried, its keeper, and its
 * appends in order.
 */
interface PortBooks {
  readonly load: ContentLoad | null;
  handed: number;
  readonly keep: Keeper;
  chain: Promise<void>;
}

/**
 * Loads a content document for its content actor and connects the port its changes arrive on;
 * answers its whole state and the version its chunks alone hold.
 */
export async function loadContent(
  files: ContentFiles,
  document: string,
  ports: readonly MessagePort[],
): Promise<{ document: string; state: Uint8Array; saved: Uint8Array }> {
  const port = ports[0];
  if (port === undefined || ports.length !== 1) {
    throw new ArgumentError({
      message: "loading a content document needs one port",
      context: { argument: "ports", ports: ports.length },
    });
  }
  const loaded = await files.load(document);
  connectContent(files, document, port);
  return { document, state: loaded.state, saved: loaded.saved };
}

/**
 * Connects a loaded content document's port.
 */
export function connectContent(files: ContentFiles, document: string, port: MessagePort): void {
  const load = files.loadOf(document);
  const books: PortBooks = { load, handed: 0, keep: keeper(port), chain: Promise.resolve() };
  port.onmessage = (event: MessageEvent) => {
    const data: unknown = event.data;
    if (data instanceof Uint8Array) {
      if (!files.append(document, data)) return;
      books.handed += 1;
      books.keep.taken(files.whenKept(document));
      return;
    }
    if (data === BOARD_END) {
      port.onmessage = null;
      // The document is let go once its appends are on disk, unless it was loaded again meanwhile;
      // the port closes either way.
      void books.chain.then(() =>
        files.loadOf(document) === books.load ? files.unload(document) : undefined
      ).catch((error: unknown) => logFailure(error, "vault-worker")).finally(() => port.close());
      return;
    }
    const save = check(SAVE, data, "save");
    if (save.ok) saved(files, document, port, books, save.value.save);
  };
}

/**
 * Appends a save's chunks after every append before it, and answers it saved. A disk that
 * refuses the write is the vault's health to show; the content actor cuts the save again.
 */
function saved(
  files: ContentFiles,
  document: string,
  port: MessagePort,
  books: PortBooks,
  save: {
    readonly chunks: readonly Uint8Array[];
    readonly through: number;
    readonly number: number;
    readonly snapshot?: Uint8Array;
  },
): void {
  const through = Math.min(save.through, books.handed);
  books.chain = books.chain.then(async () => {
    try {
      await files.write(document, save.chunks, through, save.snapshot, books.load);
    } catch (error) {
      if (!isFileSystemError(error)) logFailure(error, "vault-worker");
      return;
    }
    books.keep.saved(through);
    port.postMessage(
      through > 0 ? { saved: through, chunked: save.number } : { chunked: save.number },
    );
  });
}

/**
 * Who makes a content document, for its asset's entry: its name, the device's word for the
 * writer, and the project it is made in.
 */
export interface ContentMaker {
  readonly name: string;
  readonly addedBy: string;
  readonly project: string | null;
}

/**
 * A request about a content document the vault worker takes: to load one for its content actor,
 * read one that nothing keeps (#2079), name documents' saved versions (#2079), make one, or copy
 * one.
 */
export type ContentRequest =
  | { readonly type: "vault.content.load"; readonly document: string }
  | { readonly type: "vault.content.read"; readonly document: string }
  | { readonly type: "vault.content.versions"; readonly documents: readonly string[] }
  | ({
    readonly type: "vault.content.create";
    readonly contentType: string;
    readonly version: number;
  } & ContentMaker)
  | ({ readonly type: "vault.content.copy"; readonly source: string } & ContentMaker)
  | { readonly type: "vault.content.carry"; readonly source: string }
  | ({
    readonly type: "vault.content.accept";
    readonly contentType: string;
    readonly version: number;
    readonly json: string;
  } & ContentMaker);

/**
 * Refuses, by name, a content document the asset registry has in the trash: a block that points at
 * it shows Trashed and nothing is read (ADR-0404 §2). A document the registry does not name, as
 * one a device made before it was registered, loads as before.
 */
async function refuseTrashed(vault: VaultService, document: string): Promise<void> {
  const entry = await (await vault.assets()).get(document);
  if (entry?.trashed !== true) return;
  throw new NotFoundError({
    code: "vault.content-trashed",
    message: "the content document a block points at is in the trash",
    context: { what: "content" },
  });
}

/**
 * Loads, reads, names, makes or copies content documents (ADR-0436, #1668, #1674, #2079).
 */
export async function contentRequest(
  vault: VaultService,
  message: ContentRequest,
  ports: readonly MessagePort[],
): Promise<unknown> {
  if (message.type === "vault.content.load") {
    await refuseTrashed(vault, message.document);
    return await loadContent(vault.contents, message.document, ports);
  }
  if (message.type === "vault.content.read") {
    return { state: await vault.contents.read(message.document) };
  }
  if (message.type === "vault.content.versions") {
    const names = await vault.contents.versionNames(message.documents);
    return { versions: [...names].map(([document, version]) => ({ document, version })) };
  }
  if (message.type === "vault.content.carry") return await vault.contents.carry(message.source);
  const assets = await vault.assets();
  if (message.type === "vault.content.accept") {
    return await acceptContent(vault.contents, assets, message);
  }
  if (message.type === "vault.content.copy") {
    return await copyContent(vault.contents, assets, message.source, message);
  }
  return await createContent(vault.contents, assets, message.contentType, message.version, message);
}

/**
 * Makes a new content document that is a copy by value of the document `source` and registers it as
 * a document asset (#1674), as `createContent` does: the copy first, then its registry entry, so
 * the registry never names a document that is not on disk. The copy's type is its source's own.
 * Answers the copy's id, which is its asset's, and its type.
 */
export async function copyContent(
  files: ContentFiles,
  assets: VaultAssets,
  source: string,
  maker: ContentMaker,
): Promise<{ readonly document: string; readonly type: string }> {
  const { document, type, bytes } = await files.copy(source);
  await assets.add({
    id: document,
    kind: "document",
    type,
    blob: null,
    bytes,
    name: maker.name,
    addedBy: maker.addedBy,
    added: Date.now(),
    project: maker.project,
  });
  return { document, type };
}

/**
 * Makes a new content document from a plain value another vault carried (#1674) and registers it
 * as a document asset, as `copyContent` does. The value is from outside and is read as the type's
 * own before anything is written. Answers the new document's id and its type.
 */
async function acceptContent(
  files: ContentFiles,
  assets: VaultAssets,
  message: ContentMaker & {
    readonly contentType: string;
    readonly version: number;
    readonly json: string;
  },
): Promise<{ readonly document: string; readonly type: string }> {
  const { document, type, bytes } = await files.copyFromValue(
    message.contentType,
    message.version,
    message.json,
  );
  await assets.add({
    id: document,
    kind: "document",
    type,
    blob: null,
    bytes,
    name: message.name,
    addedBy: message.addedBy,
    added: Date.now(),
    project: message.project,
  });
  return { document, type };
}

/**
 * Makes a new content document of `type` at data version `version` and registers it as a
 * document asset (#1668): the document first, then its registry entry, so the registry never names
 * a document that is not on disk. Answers the document's id, which is its asset's id, the one a
 * block's pointer names.
 */
export async function createContent(
  files: ContentFiles,
  assets: VaultAssets,
  type: string,
  version: number,
  maker: ContentMaker,
): Promise<{ readonly document: string }> {
  const { document, bytes } = await files.create(type, version);
  await assets.add({
    id: document,
    kind: "document",
    type,
    blob: null,
    bytes,
    name: maker.name,
    addedBy: maker.addedBy,
    added: Date.now(),
    project: maker.project,
  });
  return { document };
}

/**
 * The most documents one `vault.content.versions` names.
 */
export const MAX_CONTENT_VERSIONS = 1_000;
