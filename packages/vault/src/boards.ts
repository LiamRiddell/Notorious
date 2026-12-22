/**
 * @module
 * Boards and the vault tree on disk: the model's schemas over the vault's document folders.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  Board,
  migrateBoard,
  migrateTree,
  TREE_SCHEMA,
  type TreeEntry,
  TreeError,
  VaultTree,
  writeLineShape,
} from "@notorious/model";
import { boardFolder, DocumentStore, TREE_FOLDER } from "./document.ts";
import { settleTrimmedChunks } from "./trimmedRebase.ts";
import { newId } from "./ids.ts";
import { VaultError } from "./vault.ts";
import { hasFile, type VaultStorage } from "@notorious/storage";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";
import { isReadOnlyStorage } from "./readOnlyStorage.ts";
import { settledTogether } from "./settledTogether.ts";

/**
 * The tree's entries and, after a create, the entry made.
 */
export interface TreeChange {
  readonly entries: TreeEntry[];
  readonly created: string | null;
  /**
   * For a new board, the id of its document.
   */
  readonly board: string | null;
}

/**
 * One entry to put back into the tree: its key among the entries restored together (its old
 * tree id), its parent's key there or null for the first, and what it was.
 */
export interface RestoreEntry {
  readonly key: string;
  readonly kind: "project" | "board";
  readonly name: string;
  readonly parent: string | null;
  readonly documentId: string | null;
  /**
   * Its icon and color, when it had its own; removals kept before icons existed have none.
   */
  readonly icon?: string | null;
  readonly tone?: string | null;
  /**
   * Starred when it was removed; removals kept before stars existed have none.
   */
  readonly starred?: boolean;
}

/**
 * Creates a new board document and saves its first change. Returns its id and store.
 */
export async function createBoard(
  storage: VaultStorage,
  replica: string,
  now: Date = new Date(),
): Promise<{ id: string; store: DocumentStore; board: Board }> {
  const id = newId(now.getTime());
  const folder = boardFolder(id);
  await DocumentStore.create(storage, folder, "board");
  const store = await DocumentStore.open(storage, folder, replica);
  // A board made for a person draws curved lines unless told otherwise; one made before says
  // nothing and keeps its elbowed ones (ADR-0504). It is set before the board's first change, so
  // it is part of it.
  writeLineShape({ document: store.document }, "curved");
  const board = Board.create(store.document);
  await store.save();
  return { id, store, board };
}

/**
 * Opens a board, bringing its schema up to date. A migration is saved as this replica's
 * next chunk, like any other edit, except in a vault this build only reads, where it stays in
 * memory (ADR-0408).
 */
export async function openBoard(
  storage: VaultStorage,
  id: string,
  replica: string,
): Promise<{ store: DocumentStore; board: Board; migrated: number[] }> {
  // A device away past the retention gets its edits back before the board is read (ADR-0491).
  const store = await settleTrimmedChunks(
    await DocumentStore.open(storage, boardFolder(id), replica),
  );
  const migrated = migrateBoard(store.document);
  if (migrated.length > 0 && store.refusal === null) await store.save();
  return { store, board: Board.open(store.document), migrated };
}

/**
 * Opens the vault tree, creating its folder on first use, and brings its schema up to date
 * (ADR-0182). A migration is saved as this replica's next chunk, like any other edit. A tree made
 * by a newer Notorious opens shut to writes, so the vault opens read-only and the app asks for an
 * update (ADR-0408), and one whose schema is not a number is refused as `bad_manifest`. A vault
 * this build only reads never has its tree made or migrated on disk.
 */
export async function openTree(
  storage: VaultStorage,
  replica: string,
): Promise<{ store: DocumentStore; tree: VaultTree }> {
  if (!isReadOnlyStorage(storage) && !(await hasFile(storage, `${TREE_FOLDER}/doc.json`))) {
    await DocumentStore.create(storage, TREE_FOLDER, "tree");
  }
  const store = await DocumentStore.open(storage, TREE_FOLDER, replica);
  let schema: number;
  try {
    schema = migrateTree(store.document);
  } catch (error) {
    if (!(error instanceof TreeError)) throw error;
    if (error.problem !== "newer_schema") throw new VaultError("bad_manifest", error.message);
    store.refuseNewer(error.message);
    return { store, tree: new VaultTree(store.document) };
  }
  // A save that fails (a folder that is read-only, a full disk) keeps the migration for the
  // tree's next save, so the vault still opens. Any other failure is logged.
  if (schema < TREE_SCHEMA && store.refusal === null) {
    await store.save().catch((error) =>
      loggedFallback(error, null, "vault-worker", ...FILE_SYSTEM_ERRORS)
    );
  }
  return { store, tree: new VaultTree(store.document) };
}

/**
 * Makes the vault tree of a new vault: its `doc.json` and its first chunk, the migration that
 * brings an empty tree to the current schema, written side by side, and answers the tree as
 * `openTree` would (ADR-0502). A failure of either is thrown after both have settled, never kept
 * for a later save as `openTree` does, because a vault that is not whole is not made.
 */
export async function createTree(
  storage: VaultStorage,
  replica: string,
): Promise<{ store: DocumentStore; tree: VaultTree }> {
  const { store, written } = await DocumentStore.startNew(storage, TREE_FOLDER, "tree", replica);
  const schema = migrateTree(store.document);
  const chunk = schema < TREE_SCHEMA ? store.save() : Promise.resolve(null);
  await settledTogether([written, chunk]);
  return { store, tree: new VaultTree(store.document) };
}
