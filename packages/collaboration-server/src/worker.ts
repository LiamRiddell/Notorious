/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A board worker: the collaboration server for the boards the core opens in it. Besides the
 * core's pings it takes two messages, both checked field by field:
 *
 * - `{ type: "collaboration.open", id, board, state }` opens a board from its vault state (Loro
 *   bytes), with `writer`, this device's replica id whose tag its changes carry (ADR-0404), and
 *   `relationships`, the bytes of its relationship index saved at its last close or
 *   null, when the core has them (#1270). The first MessagePort sent with it receives each batch
 *   of changes, for the vault
 *   I/O worker to append: a board worker has no file access of its own. A second port, when
 *   sent, receives the board's summary a moment after each burst of changes settles
 *   (summaryWatcher.ts), whoever made them, and the changes each batch committed, with who made
 *   them and in which thread (activityReport.ts), and the relationship index's bytes to save
 *   (relationshipsReport.ts). Answered with
 *   `{ type: "collaboration.opened", id, board, left }`, or an error reply; `left` names each
 *   plugin the board left as it was, with why (#1572), and is empty when none was. `grown` is the
 *   bytes this worker's WebAssembly memory grew while the board opened (#1667), or null when the
 *   worker could not see its memory; the core counts the board's memory by it.
 *   With `plugins`, the ids of the plugins that are on, each plugin's own steps run after the
 *   core chain (#1562); a board opened without it migrates no plugin. With `floors`, a Map of
 *   each plugin's floor in the board's vault: a block of a plugin this build runs below it takes
 *   no edit but a move, a lock, a key or a frame, refused as `update_required` (ADR-0408 §1).
 * - `{ type: "collaboration.plugins", id, plugins }`: the plugins that are on now. Each board open
 *   on the worker runs the steps of every plugin on whose data is behind, as a change of its own
 *   every client hears (pluginMigrations.ts). Answered with `{ type: "collaboration.plugins", id,
 *   left }`, `left` naming each plugin an open board left as it was, with the board and why.
 * - `{ type: "collaboration.connect" }` with a MessagePort: a client's connection, spoken in the
 *   collaboration protocol over that port.
 * - `{ type: "collaboration.link" }` with a MessagePort: a link carrying many clients'
 *   connections (`TransportLinkServer`, ADR-0032), the way the core connects. A message the
 *   board actor sends every member of a board goes over it once, for all of them.
 * - `{ type: "collaboration.reattach", id, board, state }` with a MessagePort: a new vault
 *   worker's port for a board, after the last one failed, and the board's state as that worker
 *   loaded it. Every change the board holds past that state's version is sent on it, as one
 *   batch (ADR-0317); a state that cannot be read sends every batch not yet confirmed instead. What
 *   the state holds and the board lacks comes into the board the other way (#4342).
 *
 * Started from this module, the worker plans the commands the shared packages declare. The app
 * starts its own entry instead (`apps/desktop/plugins/workers/boardWorker.ts`), which imports this
 * module and calls `composeBoardWorker` with the plugin packages' commands before the first
 * message, so a plugin's edits plan here too (ADR-0364).
 */
// First, so it sees Loro's memory made (#1667): each board's growth is read from it.
import { wasmGrowthSince, wasmHighWater } from "@notorious/model/wasmHighWater";
import { type CommandPlugin, createRegistry } from "@notorious/commands";
import { Board, CrdtDocument, freeInTurn, migrateBoard } from "@notorious/model";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  type ActivityChange,
  BOARD_ID_PATTERN,
  type ConnectionsBatch,
  errorReply,
  portTransport,
  serveWorker,
  TransportLinkServer,
} from "@notorious/protocol";
import type { Persist } from "./actorOptions.ts";
import { activityMessage } from "./activityReport.ts";
import { connectionsMessage } from "./connectionsReport.ts";
import { relationshipsMessage } from "./relationshipsReport.ts";
import { CollaborationServer } from "./server.ts";
import { BoardSink } from "./sink.ts";
import { hasAll } from "./lackedChanges.ts";
import { SummaryWatcher } from "./summaryWatcher.ts";
import { leftReports, migrateDocumentPlugins, readPluginNames } from "./pluginMigrations.ts";
import { markOutdated, readKindFloors, useKindFloors, useKindPlugins } from "./kindGate.ts";

let server = new CollaborationServer();

/**
 * Whether the worker has heard a message, after which it is composed for good.
 */
let heard = false;

/**
 * Composes this board worker with the commands of the plugin packages the app lists (ADR-0364):
 * every edit and selection command they declare plans here as the shared packages' do. Called
 * once by the app's board worker entry, before the first message; refused once a message came.
 */
export function composeBoardWorker(plugins: readonly CommandPlugin[]): void {
  if (heard) {
    throw new InvalidOperationError({
      code: "board.open",
      message: "a board worker is composed before its first message",
    });
  }
  server = new CollaborationServer({ registry: createRegistry(plugins) });
}

/**
 * The port each open board's changes go out on, to the vault worker.
 */
const sinks = new Map<string, BoardSink>();

/**
 * Each open board, freed once it closes (#1533).
 */
const openBoards = new Map<string, Board>();

/**
 * The links the core connects its clients over, kept so they live as long as the worker.
 */
const links = new Set<TransportLinkServer>();

/**
 * The most links one board worker serves.
 */
const MAX_LINKS = 16;

/**
 * Each open board's summary watcher and the port its summaries go out on, to the core.
 */
const watchers = new Map<string, { watcher: SummaryWatcher; port: MessagePort }>();

/**
 * True for a plain object with exactly these keys.
 */
function exactly(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function readId(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * What an open message asks for, once every field reads.
 */
interface OpenRequest {
  readonly id: number;
  readonly board: string;
  readonly state: Uint8Array;
  readonly saved: Uint8Array | null;
  readonly plugins: ReadonlySet<string>;
  /**
   * This device's replica id, whose tag the board's own changes carry (ADR-0404 section 4), or
   * null when the core named none.
   */
  readonly writer: string | null;
  /**
   * The floor of each plugin in the board's vault (ADR-0408 §1), or null when the core sent none.
   */
  readonly floors: ReadonlyMap<string, number> | null;
}

/**
 * Reads an open message field by field before anything is opened, so a bad message leaves no
 * half-open board; a refusal names the field that was wrong and answers null.
 */
function readOpen(
  data: Record<string, unknown>,
  ports: readonly MessagePort[],
): OpenRequest | null {
  const id = readId(data["id"]);
  const board = data["board"];
  // Each field is read before any is used, and the first that is wrong is refused by name.
  const state = data["state"];
  const saved = data["relationships"] ?? null;
  const plugins = data["plugins"] === undefined
    ? new Set<string>()
    : readPluginNames(data["plugins"]);
  const refuse = (message: string) => {
    self.postMessage(errorReply(id, "invalid_message", message));
    return null;
  };
  if (id === null) return refuse("collab.open: id must be a whole number");
  if (typeof board !== "string" || !BOARD_ID_PATTERN.test(board)) {
    return refuse("collab.open: board must be a board id");
  }
  if (!(state instanceof Uint8Array)) return refuse("collab.open: state must be bytes");
  if (saved !== null && !(saved instanceof Uint8Array)) {
    return refuse("collab.open: relationships must be bytes or null");
  }
  if (server.board(board) !== undefined) return refuse(`board ${board} is already open`);
  if (ports.length > 2) return refuse("collab.open: at most two ports");
  if (plugins === null) return refuse("collab.open: plugins must be plugin ids");
  const writer = data["writer"] ?? null;
  if (writer !== null && (typeof writer !== "string" || !BOARD_ID_PATTERN.test(writer))) {
    return refuse("collab.open: writer must be a replica id");
  }
  const floors = data["floors"] === undefined ? null : readKindFloors(data["floors"]);
  if (data["floors"] !== undefined && floors === null) {
    return refuse("collab.open: floors must be a Map of plugin ids to data versions");
  }
  return { id, board, state, saved, plugins, writer, floors };
}

function open(data: Record<string, unknown>, ports: readonly MessagePort[]): void {
  const request = readOpen(data, ports);
  if (request === null) return;
  const memoryBefore = wasmHighWater();
  const { id, board, state, saved, plugins, writer, floors } = request;
  const document = CrdtDocument.create(writer ?? undefined);
  document.import(state);
  migrateBoard(document);
  // Each plugin that is on brings its data forward after the core chain (#1562, ADR-0358).
  const deferred = readPluginNames(data["deferred"] ?? []) ?? new Set<string>();
  const migrated = migrateDocumentPlugins(board, document, plugins, { deferred });
  // The kinds of the plugins that are off take only a move, a lock, a key, a frame or a deletion.
  if (data["plugins"] !== undefined) useKindPlugins(plugins);
  // A plugin whose data the board holds newer than this build runs takes no edit of its blocks
  // until the device updates (ADR-0408 §2).
  markOutdated(migrated.left.filter((left) => left.reason === "newer").map((left) => left.plugin));
  const opened = Board.open(document);
  // A plugin this build runs below the vault's floor takes no edit of its blocks until the device
  // updates (ADR-0408 §1).
  if (floors !== null) useKindFloors(opened, floors);
  const persist = persistence(board, document, opened, ports);
  // The changes each batch committed go to the core on the summaries' port, for its activity
  // stream (docs/architecture/core.md, step 10).
  const summaries = ports[1];
  const activity = summaries === undefined
    ? undefined
    : (changes: readonly ActivityChange[]) =>
      summaries.postMessage(activityMessage(board, changes));
  // What the batches did to connectors goes the same way (#531, ADR-0201).
  const connections = summaries === undefined
    ? undefined
    : (batch: ConnectionsBatch) => summaries.postMessage(connectionsMessage(batch));
  // The relationship index's file goes the same way, for the core to write (#1270).
  const relationships = summaries === undefined ? undefined : {
    saved,
    save: (file: Uint8Array) => summaries.postMessage(relationshipsMessage(board, file)),
  };
  server.openBoard(board, opened, persist, activity, connections, relationships);
  openBoards.set(board, opened);
  watchers.get(board)?.watcher.opened();
  // A plugin left as it was is told to the core, for the person (#1572).
  self.postMessage({
    type: "collaboration.opened",
    id,
    board,
    left: leftReports(board, migrated.left),
    grown: wasmGrowthSince(memoryBefore),
  });
}

/**
 * Where an opened board's batches go: to the vault worker on the first port, kept until it
 * confirms them, and to the summary watcher on the second. Undefined with neither port.
 */
function persistence(
  board: string,
  document: CrdtDocument,
  opened: Board,
  ports: readonly MessagePort[],
): Persist | undefined {
  const port = ports[0];
  // A fresh vault worker is sent every change past the version it loaded (ADR-0317).
  const sink = port === undefined ? undefined : new BoardSink(
    port,
    (version) => document.exportSince(version),
    (update, taken) => server.board(board)?.takeIn(update, taken),
  );
  if (sink !== undefined) sinks.set(board, sink);
  const watcher = watch(board, opened, ports[1]);
  if (sink === undefined && watcher === undefined) return undefined;
  // A writer is told its edit is done once the vault worker keeps the batch that holds it.
  return (update) => {
    const kept = sink?.send(update);
    watcher?.changed();
    return kept;
  };
}

/**
 * Starts the summary watcher of a board whose summaries go out on `port`, or none without one.
 */
function watch(
  board: string,
  opened: Board,
  port: MessagePort | undefined,
): SummaryWatcher | undefined {
  if (port === undefined) return undefined;
  const watcher = new SummaryWatcher({
    board,
    blocks: () => opened.blocks().values(),
    send: (message) => port.postMessage(message),
  });
  watchers.set(board, { watcher, port });
  return watcher;
}

/**
 * Closes a board: its last batch goes to the vault, followed by the end marker the vault
 * worker waits for before it saves and lets the board go.
 */
function close(data: Record<string, unknown>): void {
  const id = readId(data["id"]);
  const board = data["board"];
  if (id === null || typeof board !== "string" || !BOARD_ID_PATTERN.test(board)) {
    self.postMessage(errorReply(id, "invalid_message", "collab.close: id and board are needed"));
    return;
  }
  server.closeBoard(board);
  sinks.get(board)?.end();
  sinks.delete(board);
  // Its document and the block maps it kept are freed in a task of their own, a board at a time,
  // never all at once in the runtime's late batch (#1533).
  const closed = openBoards.get(board);
  openBoards.delete(board);
  if (closed !== undefined) freeInTurn(closed);
  const watched = watchers.get(board);
  watched?.watcher.close();
  watched?.port.close();
  watchers.delete(board);
  self.postMessage({ type: "collaboration.closed", id, board });
}

/**
 * Gives a board a new vault worker's port, and sends it every change it lacks: those past the
 * version of the state it loaded. What that state holds and the board lacks, the board takes in: the
 * journal the last vault worker could not read, or what it read and could not hand over before it
 * failed (#4342).
 */
function reattach(data: Record<string, unknown>, ports: readonly MessagePort[]): void {
  const id = readId(data["id"]);
  const board = data["board"];
  const state = data["state"];
  const port = ports[0];
  const sink = typeof board === "string" ? sinks.get(board) : undefined;
  const opened = typeof board === "string" ? openBoards.get(board) : undefined;
  if (
    id === null || port === undefined || ports.length !== 1 || sink === undefined ||
    opened === undefined || !(state instanceof Uint8Array)
  ) {
    self.postMessage(
      errorReply(
        id,
        "invalid_message",
        "collab.reattach: an open board, its state and one port are needed",
      ),
    );
    return;
  }
  // The version is read from the state's header, never by importing a whole board.
  sink.attach(port, CrdtDocument.versionOf(state));
  if (!hasAll(opened, state)) sink.takeIn(state);
  self.postMessage({ type: "collaboration.reattached", id, board });
}

/**
 * The plugins that are on now: every open board runs the steps of those whose data is behind.
 */
function usePlugins(data: Record<string, unknown>): void {
  const id = readId(data["id"]);
  const plugins = readPluginNames(data["plugins"]);
  const deferred = readPluginNames(data["deferred"] ?? []);
  if (id === null || plugins === null || deferred === null) {
    self.postMessage(errorReply(id, "invalid_message", "collab.plugins: plugin ids are needed"));
    return;
  }
  // A plugin updated since this device's last session runs no step until the next (ADR-0408).
  const left = server.migratePlugins(plugins, { deferred });
  self.postMessage({ type: "collaboration.plugins", id, left });
}

/**
 * Whether `data` has the keys of an open message: the board and its state, then optionally its
 * relationships, the plugins on, the deferred plugins (#1717) and this device's writer (#1750).
 */
function isOpening(data: unknown): data is Record<string, unknown> {
  const base = ["type", "id", "board", "state"];
  const full = [...base, "relationships", "plugins"];
  if (exactly(data, base) || exactly(data, [...base, "relationships"])) return true;
  // With the plugins, any of the deferred plugins, the writer and the floors, each at most once.
  const extras = ["deferred", "writer", "floors"];
  const subsets = extras.reduce<string[][]>(
    (sets, extra) => [...sets, ...sets.map((set) => [...set, extra])],
    [[]],
  );
  return subsets.some((extra) => exactly(data, [...full, ...extra]));
}

serveWorker("board", self, (data, ports) => {
  heard = true;
  // Each message is matched by its exact keys and type; anything else is the channel's to refuse.
  if (
    exactly(data, ["type", "id", "board", "state"]) && data["type"] === "collaboration.reattach"
  ) {
    reattach(data, ports);
    return true;
  }
  if (exactly(data, ["type", "id", "board"]) && data["type"] === "collaboration.close") {
    close(data);
    return true;
  }
  const plugins = exactly(data, ["type", "id", "plugins"]) ||
    exactly(data, ["type", "id", "plugins", "deferred"]);
  if (plugins && data["type"] === "collaboration.plugins") {
    usePlugins(data);
    return true;
  }
  const opening = isOpening(data);
  if (opening && data["type"] === "collaboration.open") {
    open(data, ports);
    return true;
  }
  if (exactly(data, ["type"]) && data["type"] === "collaboration.connect") {
    const port = ports[0];
    if (port === undefined || ports.length !== 1) {
      self.postMessage(errorReply(null, "invalid_message", "collab.connect needs one port"));
      return true;
    }
    server.connect(portTransport(port));
    return true;
  }
  if (exactly(data, ["type"]) && data["type"] === "collaboration.link") {
    const port = ports[0];
    if (port === undefined || ports.length !== 1) {
      self.postMessage(errorReply(null, "invalid_message", "collab.link needs one port"));
      return true;
    }
    // The core holds one link to a worker; the bound keeps a faulty core from growing the set.
    if (links.size >= MAX_LINKS) {
      port.close();
      self.postMessage(errorReply(null, "invalid_message", "collab.link: too many links"));
      return true;
    }
    links.add(new TransportLinkServer(port, (transport) => server.connect(transport)));
    return true;
  }
  return false;
});
