/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A content worker (ADR-0436, ADR-0414 §3, #1666): the content actors of the content documents
 * the core places on it, one per document id, never in a board worker, so a query or a step on a
 * dataset never stalls a board's keystrokes. It has no file, network or native access: each
 * document's changes go out on the port the core hands it with the open, to the vault worker,
 * as a board's do (`sink.ts`), and its search entries go to the core as the notice
 * `content.searchEntries` (`contentSearchFeed.ts`, #1675). The messages are in `contentMessages.ts`, each read through its
 * schema; anything else is the channel's to refuse.
 *
 * Started from this module, the worker knows only the content types joined in its process. The
 * app starts its own entry (`apps/desktop/workers/contentWorker.ts`), which joins the plugin
 * packages' model parts first, so every plugin's content type is known before a document opens.
 */
// First, so it sees Loro's memory made (#1667): the worker's high water is read from it.
import { wasmHighWater } from "@notorious/model/wasmHighWater";
import { type ContentWindowMessage, CrdtDocument } from "@notorious/model";
import { errorReply, readMessageId, serveWorker } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { toNotoriousError } from "@notorious/validation/errors";
import { BoardSink } from "./sink.ts";
import type { ContentOutcome } from "./contentActor.ts";
import { ContentDocuments, ContentTokenRefused } from "./contentDocuments.ts";
import { ContentQueries } from "./contentQueries.ts";
import { ContentSearchFeed, needsOpenFeed } from "./contentSearchFeed.ts";
import {
  type ContentMessage,
  type EditAnswer,
  isContentMessage,
  readContentMessage,
} from "./contentMessages.ts";

const documents = new ContentDocuments();

/**
 * How long closing a document waits for its last save to be confirmed.
 */
const FLUSH_WAIT_MS = 5_000;

/**
 * Settles after `ms` milliseconds, its timer never keeping the worker alive.
 */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => Deno.unrefTimer(setTimeout(resolve, ms)));
}

/**
 * Each hosted document's search entries, posted to the core as it opens and after its edits.
 */
const searchFeed = new ContentSearchFeed((notice) => self.postMessage(notice));

/**
 * Tells search a hosted document changed, when its actor is here.
 */
function fedChanged(document: string): void {
  const actor = documents.actorOf(document);
  if (actor !== undefined) searchFeed.changed(document, actor);
}

/**
 * The port each hosted document's changes go out on, to the vault worker.
 */
const sinks = new Map<string, BoardSink>();

/**
 * The windows each hosted document's views read (ADR-0437), one set per document.
 */
const queries = new Map<string, ContentQueries>();

/**
 * Each live window subscription's close, by its id.
 */
const windows = new Map<number, () => void>();

/**
 * The most window subscriptions one worker holds: a screen's views and their prefetches, many
 * times over.
 */
const MAX_WINDOW_SUBSCRIPTIONS = 4_096;

/**
 * An outcome as it crosses back to the core.
 */
function answerOf(outcome: ContentOutcome): EditAnswer {
  if (outcome.ok) {
    const { edits, frontiers } = outcome;
    return frontiers === undefined ? { ok: true, edits } : { ok: true, edits, frontiers };
  }
  return { ok: false, reason: outcome.error.reason, message: outcome.error.message };
}

/**
 * Runs an edit or an undo and answers it: a token that grants nothing is answered as the refusal
 * `token`, anything else unexpected as an error reply, and the worker keeps running.
 */
function answerEdit(id: number, document: string, run: () => Promise<ContentOutcome>): void {
  run().then(
    (outcome) => {
      // A kept change is read for search a pause later; a refusal changed nothing.
      if (outcome.ok && outcome.edits > 0) fedChanged(document);
      self.postMessage({ type: "content.edited", id, ...answerOf(outcome) });
    },
    (error: unknown) => {
      if (error instanceof ContentTokenRefused) {
        self.postMessage({
          type: "content.edited",
          id,
          ok: false,
          reason: "token",
          message: error.message,
        });
        return;
      }
      const typed = toNotoriousError(error, "content-worker");
      self.postMessage(errorReply(id, "handler_failed", typed.message, typed));
    },
  );
}

/**
 * Hosts a document, its changes going out on `port` when one is handed over.
 */
function open(
  message: Extract<ContentMessage, { type: "content.open" }>,
  port?: MessagePort,
): void {
  // The document as the vault worker read it, under this device's writer when the core named one.
  const opening = {
    document: message.document,
    type: message.contentType,
    state: message.state,
    installed: message.installed,
    floor: message.floor,
    window: message.window ?? false,
    saved: message.saved,
    writer: message.writer,
  };
  const sink = port === undefined
    ? undefined
    : new BoardSink(port, (version) =>
      documents.changesSince(message.document, version) ?? new Uint8Array());
  const persist = sink === undefined ? undefined : {
    send: (update: Uint8Array) => sink.send(update),
    save: (chunks: readonly Uint8Array[], snapshot?: Uint8Array) => sink.save(chunks, snapshot),
  };
  const version = documents.open(opening, persist);
  if (sink !== undefined) sinks.set(message.document, sink);
  const actor = documents.actorOf(message.document);
  if (actor !== undefined && !queries.has(message.document)) {
    queries.set(message.document, new ContentQueries(actor));
  }
  // Search hears what only this worker holds: a document as saved is already indexed by the
  // walk at attach (#2079), and reading all of it here decoded every bucket of a table, 11 MB of
  // WebAssembly memory that never goes back (#1667). The actor's own changes feed it after.
  if (actor !== undefined && needsOpenFeed(message.saved, version)) {
    void searchFeed.now(message.document, actor);
  }
  self.postMessage({ type: "content.opened", id: message.id, document: message.document, version });
}

/**
 * Lets a document go: its tokens are revoked, its last change is already on its way, and the end
 * marker follows it to the vault worker.
 */
async function close(message: Extract<ContentMessage, { type: "content.close" }>): Promise<void> {
  // What is not yet in a chunk is saved first, for at most FLUSH_WAIT_MS: a vault worker that does
  // not answer never holds the close, and what it has not written stays in its crash journal,
  // which the next load reads.
  await Promise.race([documents.flush(message.document), pause(FLUSH_WAIT_MS)]);
  const closed = documents.close(message.document);
  searchFeed.forget(message.document);
  queries.get(message.document)?.dispose();
  queries.delete(message.document);
  sinks.get(message.document)?.end();
  sinks.delete(message.document);
  self.postMessage({ type: "content.closed", id: message.id, document: message.document, closed });
}

/**
 * Gives a hosted document a new vault worker's port, sending it every change past `state`.
 */
function reattach(
  message: Extract<ContentMessage, { type: "content.reattach" }>,
  port: MessagePort,
): void {
  const sink = sinks.get(message.document);
  if (sink === undefined) {
    self.postMessage(
      errorReply(message.id, "invalid_message", "content.reattach: no such document"),
    );
    return;
  }
  sink.attach(port, CrdtDocument.versionOf(message.state));
  self.postMessage({ type: "content.reattached", id: message.id, document: message.document });
}

/**
 * Subscribes a block view to a window of a hosted document; every message for it is posted as the
 * notice `content.window` with the subscription's number, never a request id, so the core's
 * channel never takes it for a reply. A document not hosted here, or a worker past its
 * subscriptions, answers `unreadable`, and a number already live is closed first.
 */
function subscribeWindow(
  message: Extract<ContentMessage, { type: "content.window.subscribe" }>,
): void {
  const post = (window: ContentWindowMessage) => {
    if (window.kind === "refused" || window.kind === "closed") windows.delete(message.subscription);
    self.postMessage({
      type: "content.window",
      subscription: message.subscription,
      message: window,
    });
  };
  windows.get(message.subscription)?.();
  windows.delete(message.subscription);
  const hosted = queries.get(message.document);
  if (hosted === undefined || windows.size >= MAX_WINDOW_SUBSCRIPTIONS) {
    post({ kind: "refused", reason: "unreadable" });
    return;
  }
  // A window reads the rows and their cells: the document counts them as decoded (#1667).
  documents.viewed(message.document);
  const viewer = {
    board: message.board,
    block: message.block,
    depth: message.depth,
    self: message.self,
  };
  windows.set(message.subscription, hosted.subscribe(viewer, message.request, post));
}

/**
 * Runs an edit, an undo, or a group's undo or redo, and answers it once its change is kept.
 */
function write(
  message: Extract<
    ContentMessage,
    {
      type:
        | "content.edit"
        | "content.run"
        | "content.undo"
        | "content.undo.group"
        | "content.redo.group";
    }
  >,
): void {
  const { id, token, document } = message;
  // Each kind of write is one call on the registry, answered once its change is kept.
  switch (message.type) {
    case "content.edit": {
      const { planner, edits, link } = message;
      return answerEdit(
        id,
        document,
        () => documents.edit(token, document, planner, edits, link ?? null),
      );
    }
    case "content.run":
      return answerEdit(
        id,
        document,
        () =>
          documents.run(
            token,
            document,
            message.planner,
            message.plan,
            message.input,
            message.step ?? null,
          ),
      );
    case "content.undo":
      return answerEdit(id, document, () => documents.undo(token, document));
    case "content.undo.group":
      return answerEdit(id, document, () => documents.undoGroup(token, document, message.group));
    case "content.redo.group":
      return answerEdit(id, document, () => documents.redoGroup(token, document, message.group));
  }
}

/**
 * Saves a document now and answers whether every edit is in a written chunk (ADR-0404 §5).
 */
function save(message: Extract<ContentMessage, { type: "content.save" }>): void {
  documents.saveNow(message.document).then(
    (saved) => self.postMessage({ type: "content.saved", id: message.id, saved }),
    (error: unknown) => {
      const typed = toNotoriousError(error, "content-worker");
      self.postMessage(errorReply(message.id, "handler_failed", typed.message, typed));
    },
  );
}

/**
 * What each hosted document decoded and the worker's WebAssembly high water (#1667).
 */
function memoryAnswer(id: number) {
  return { type: "content.memory", id, documents: documents.decoded(), highWater: wasmHighWater() };
}

/**
 * Carries out one message that read; a refusal is answered by name.
 */
function handle(message: ContentMessage, ports: readonly MessagePort[]): void {
  // Each type answers by its own reply; the edits answer once their change is kept.
  switch (message.type) {
    case "content.open":
      return open(message, ports[0]);
    case "content.close":
      void close(message).catch((error: unknown) => {
        const typed = toNotoriousError(error, "content-worker");
        self.postMessage(errorReply(message.id, "handler_failed", typed.message, typed));
      });
      return;
    case "content.grant": {
      const writer = { id: message.writer, agent: message.agent };
      const token = documents.grant(message.document, message.board, writer, message.block);
      self.postMessage({ type: "content.granted", id: message.id, token });
      return;
    }
    case "content.revoke": {
      const revoked = documents.revoke(message.board, message.block);
      // A board that closed reads no more windows: each of its views hears `closed`.
      for (const hosted of queries.values()) hosted.closeBlock(message.board);
      self.postMessage({ type: "content.revoked", id: message.id, revoked });
      return;
    }
    case "content.edit":
    case "content.run":
    case "content.undo":
    case "content.undo.group":
    case "content.redo.group":
      return write(message);
    case "content.save":
      return save(message);
    case "content.floor":
      documents.setFloor(message.document, message.floor, message.window ?? false);
      // A floor above this device's plugin ends the document's open windows (ADR-0408 §2).
      queries.get(message.document)?.recheck();
      self.postMessage({ type: "content.floored", id: message.id });
      return;
    case "content.reattach": {
      // A reattach needs exactly the new vault worker's port.
      const port = ports[0];
      if (port === undefined || ports.length !== 1) {
        self.postMessage(
          errorReply(message.id, "invalid_message", "content.reattach needs one port"),
        );
        return;
      }
      return reattach(message, port);
    }
    case "content.window.subscribe":
      return subscribeWindow(message);
    case "content.memory":
      self.postMessage(memoryAnswer(message.id));
      return;
    case "content.window.close":
      windows.get(message.subscription)?.();
      windows.delete(message.subscription);
      return;
  }
}

serveWorker("content", self, (data, ports) => {
  if (!isContentMessage(data)) return false;
  const read = readContentMessage(data);
  if (!read.ok && ownField(data, "type") === "content.window.subscribe") {
    // A window message that does not read has no request to answer; its subscription, when it
    // names one, hears the refusal.
    const subscription = ownField(data, "subscription");
    if (typeof subscription === "number" && Number.isSafeInteger(subscription)) {
      self.postMessage({
        type: "content.window",
        subscription,
        message: { kind: "refused", reason: "bad_request" },
      });
    }
    return true;
  }
  if (!read.ok) {
    self.postMessage(errorReply(readMessageId(data), "invalid_message", read.message));
    return true;
  }
  if (ports.length > 1) {
    self.postMessage(
      errorReply(
        readMessageId(data),
        "invalid_message",
        "a content message takes one port at most",
      ),
    );
    return true;
  }
  handle(read.value, ports);
  return true;
});
