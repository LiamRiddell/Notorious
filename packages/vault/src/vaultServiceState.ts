/**
 * @module
 *
 * The vault service's fields and its constructor, with no behavior of its own.
 */
import { type VaultTree } from "@notorious/model";
import { RecipeStore } from "./recipeStore.ts";
import { join } from "@std/path";
import { SwitchingBlobNamer } from "./blobs.ts";
import { type TreeChange } from "./boards.ts";
import { CompactionQueue } from "./compaction.ts";
import { DocumentStore, type SkippedFile } from "./document.ts";
import { SchemaLook } from "./schemaLook.ts";
import { ConvertibleStorage } from "./convertibleStorage.ts";
import { Conversion } from "./encryptExisting.ts";
import { type OpenVault, type VaultManifest } from "./vault.ts";
import { type OpenStorage, type StorageReach } from "@notorious/storage";
import { BoardJournal } from "./journal.ts";
import { ContentFiles } from "./contentFiles.ts";
import { THREAD_JOURNAL_FOLDER, ThreadJournal } from "./threadJournal.ts";
import { type HeldChunks, heldChunksIn } from "./heldFile.ts";
import { VaultThreadMessages } from "./threadMessages.ts";
import { VaultThreads } from "./threads.ts";
import { VaultAssets } from "./vaultAssets.ts";
import type { LoadedBoard } from "./vaultServiceTypes.ts";

/**
 * The vault service's fields and its constructor, with no behavior of its own.
 */
export abstract class VaultServiceState {
  protected abstract saveTree(created: string | null, board?: string | null): Promise<TreeChange>;

  /**
   * The vault's manifest: swapped for the encrypted one when turning the vault encrypted ends.
   */
  manifest: VaultManifest;

  readonly storage: OpenStorage;

  readonly recipes: RecipeStore;

  /**
   * The storage of a plain vault, which can start sealing while open (#1484).
   */
  protected readonly convertible: ConvertibleStorage | null;

  /**
   * The conversion under way, from `beginEncryption` until the vault is encrypted.
   */
  protected conversion: Conversion | null = null;

  /**
   * True when the vault was found half encrypted and waits for its key (`beginEncryption`).
   */
  readonly resumable: boolean;

  /**
   * True when a newer Notorious wrote the vault: it is open read-only (ADR-0408).
   */
  readonly newer: boolean;

  protected readonly replica: string;

  protected readonly treeStore: DocumentStore;

  protected readonly tree: VaultTree;

  /**
   * The looks at the other devices' files of the vault tree (ADR-0308).
   */
  readonly treeLook: SchemaLook;

  /**
   * The vault's thread index, opened on first use (threads.ts).
   */
  protected readonly threads: VaultThreads;

  /**
   * Each thread's messages, opened on first use (threadMessages.ts).
   */
  protected readonly messages: VaultThreadMessages;

  /**
   * The asset registry, opened on first use (vaultAssets.ts).
   */
  protected assetsOpening: Promise<VaultAssets> | null = null;

  /**
   * How blobs are named: keyed by the vault's key in an encrypted vault (ADR-0404 §3).
   */
  protected namer = new SwitchingBlobNamer();

  /**
   * The boards whose last save failed, and why.
   */
  protected readonly failing = new Map<string, string>();

  protected readonly boards = new Map<string, LoadedBoard>();

  /**
   * The looks at the other devices' files under way, shared by a save and a health check.
   */
  protected readonly watching = new Map<string, Promise<void>>();

  /**
   * Boards shut for a newer schema and readable again, until the core lets them go (ADR-0304).
   */
  protected readonly reopen = new Set<string>();

  protected reach: StorageReach = "ok";

  /**
   * How many times the vault was closed, so a board still opening then is told from one opened
   * after a close that failed.
   */
  protected closes = 0;

  /**
   * Boards being loaded, so loads asked for at once share one.
   */
  protected readonly loading = new Map<string, Promise<LoadedBoard>>();

  /**
   * The boards' crash journal, when the core gave the worker one.
   */
  protected readonly journal: BoardJournal | null;

  /**
   * The threads' crash journal, in its own folder inside the boards' (#829), if one was given.
   */
  protected readonly threadJournal: ThreadJournal | null;

  /**
   * Batches each board has taken in, so a save clears the journal only if none came in meanwhile.
   */
  protected readonly received = new Map<string, number>();

  /**
   * Per board, whether the last batch taken in is kept where a crash cannot lose it (ADR-0317).
   */
  protected readonly kept = new Map<string, Promise<boolean>>();

  /**
   * Boards being let go take no new batch once `unload` starts, so none is lost to a drop (#1121).
   */
  protected readonly unloading = new Set<string>();

  /**
   * Batches from the board worker that could not be taken in (damaged, cut short or too
   * large), one entry per board and problem, kept for the vault's health while it is open.
   */
  protected readonly refused = new Map<string, SkippedFile>();

  /**
   * Damaged blobs a picture put replaced with a good copy, set aside under their new names, kept
   * for the vault's health while it is open (#1119).
   */
  protected readonly replaced = new Map<string, SkippedFile>();

  protected readonly savedListeners = new Set<(board: string, through: number) => void>();

  protected readonly takenInListeners = new Set<(board: string, update: Uint8Array) => void>();

  /**
   * The ports whose board worker still lacks something of a crash journal it was handed (#4342).
   */
  protected readonly lackingPorts = new Set<MessagePort>();

  /**
   * The compactions queued so far, each in a compaction worker of its own (compaction.ts).
   */
  readonly compaction: CompactionQueue = new CompactionQueue();

  /**
   * This device's chunks held back from sync (ADR-0444).
   */
  readonly held: HeldChunks;

  /**
   * The content documents this vault worker has loaded, each kept as where it writes next and
   * never as a copy of the document (ADR-0436).
   */
  readonly contents: ContentFiles;

  protected constructor(
    opened: OpenVault,
    replica: string,
    tree: { store: DocumentStore; tree: VaultTree },
    journal: string | null,
  ) {
    const { manifest, storage } = opened;
    this.manifest = manifest;
    this.convertible = opened.convertible;
    this.resumable = opened.converting;
    this.newer = opened.newer;
    this.storage = storage;
    this.replica = replica;
    this.treeStore = tree.store;
    this.tree = tree.tree;
    this.recipes = new RecipeStore(storage, tree.tree, () => this.saveTree(null));
    this.treeLook = new SchemaLook(storage, replica, true);
    this.journal = journal === null ? null : new BoardJournal(journal);
    this.threadJournal = journal === null
      ? null
      : new ThreadJournal(join(journal, THREAD_JOURNAL_FOLDER));
    this.threads = new VaultThreads(storage, replica, this.threadJournal);
    this.messages = new VaultThreadMessages(storage, replica, this.threadJournal);
    this.contents = new ContentFiles(storage, replica, this.journal, this.compaction);
    this.held = heldChunksIn(replica, journal);
  }
}
