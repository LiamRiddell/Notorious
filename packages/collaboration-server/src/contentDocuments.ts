/**
 * @module
 * The documents a content worker hosts (ADR-0436, ADR-0414 §3, #1666): one `ContentActor` per
 * content document id, the only live copy of that document, however many boards show it. A board
 * that shows a document is granted a scoped edit token for one writer; an edit or an undo names
 * its token, and the token alone says which writer it is, so a caller can never write as someone
 * else, write another document than the one it was granted, or write after its board let the
 * document go. Every committed change goes out on the document's sink to the vault worker, and a
 * writer is answered only once the vault worker keeps the batch that holds its edit (ADR-0317).
 *
 * The registry runs every edit of a document in the order it arrives, on one thread, so edits from
 * two boards on two board workers keep one order.
 *
 * ```mermaid
 * flowchart LR
 *   A["board A: token a"] --> ACT["the document's actor<br/>(one per id)"]
 *   B["board B: token b"] --> ACT
 *   ACT -->|"each change"| SINK["sink to the vault worker"]
 *   SINK -->|"kept"| ACT
 *   ACT -->|"done"| A & B
 * ```
 */
import { randomHex } from "@notorious/common";
import { ContentEditError, contentTypeOf, CrdtDocument } from "@notorious/model";
import type { GroupLink } from "@notorious/protocol/documentGroup";
import { InvalidOperationError, UnauthorizedError } from "@notorious/validation/errors";
import { ContentActor, type ContentOutcome, type ContentWriter } from "./contentActor.ts";
import { ContentSaver, type SaveChunks } from "./contentSaver.ts";
import { DecodedBytes } from "./decodedBytes.ts";

/**
 * The most content documents one worker hosts at once.
 */
export const MAX_HOSTED_DOCUMENTS = 4_096;

/**
 * The most edit tokens one worker holds at once, across every document.
 */
export const MAX_EDIT_TOKENS = 16_384;

/**
 * How many random bytes an edit token holds: 128 bits, never guessed.
 */
const TOKEN_BYTES = 16;

/**
 * An edit token that does not grant what it was used for: never granted, granted for another
 * document, or revoked when its board let the document go. Nothing is written.
 */
export class ContentTokenRefused extends UnauthorizedError {
  constructor(message: string) {
    super({ code: "content.token-refused", message, part: "content-worker" });
    this.name = "ContentTokenRefused";
  }
}

/**
 * An open the worker refused: a document already hosted, a state that does not read, or a worker
 * that hosts as many documents as it may.
 */
export class ContentOpenRefused extends InvalidOperationError {
  constructor(message: string, context: Readonly<Record<string, string | number>> = {}) {
    super({ code: "content.open", message, part: "content-worker", context });
    this.name = "ContentOpenRefused";
  }
}

/**
 * Where a document's changes go. `send` is handed each committed change and answers a promise
 * that settles once the vault worker keeps it, or undefined when nothing keeps it (a test, a
 * read-only copy). `save`, when given, is handed the chunks the actor cut, and settles true once
 * the vault worker wrote them (`contentSaver.ts`).
 */
export interface ContentPersist {
  send(update: Uint8Array): Promise<void> | undefined;
  save?: SaveChunks;
}

/**
 * What opening a document needs: its id, its type, its whole state as the vault worker read it,
 * the owning plugin's installed data version and the vault's floor for it.
 */
export interface ContentOpening {
  readonly document: string;
  readonly type: string;
  readonly state: Uint8Array;
  readonly installed: number;
  readonly floor: number;
  /**
   * Whether the floor's window is open (ADR-0408 §4): steps expand only and plans write both
   * shapes. Closed when not given.
   */
  readonly window?: boolean;
  /**
   * The version the document's chunks on disk hold, which may be behind `state` by what only its
   * crash journal holds; the state's own version when not given.
   */
  readonly saved?: Uint8Array | null;
  /**
   * This device's replica id, whose tag the document's own changes carry and whose changes alone
   * its chunks hold (ADR-0404 §4, #1750); null for a vault that signs nothing.
   */
  readonly writer?: string | null;
}

/**
 * One hosted document: its actor, where its changes go, the version last sent there, and the
 * floor as the core last told it.
 */
interface Hosted {
  readonly actor: ContentActor;
  readonly persist: ContentPersist | undefined;
  readonly saver: ContentSaver | null;
  /**
   * What the document has decoded, counted by the roots read (#1667).
   */
  readonly decoded: DecodedBytes;
  sent: Uint8Array;
  floor: number;
  window: boolean;
}

/**
 * What a token grants: one writer's edits of one document, on behalf of one board, and while it
 * edits one block of it when one is named (the block whose content it is).
 */
interface Grant {
  readonly document: string;
  readonly board: string;
  readonly block: string | null;
  readonly writer: ContentWriter;
}

/**
 * The content documents of one worker, and the edit tokens granted for them.
 */
export class ContentDocuments {
  readonly #hosted = new Map<string, Hosted>();
  readonly #grants = new Map<string, Grant>();

  /**
   * Opens a document from its state, refused by name when it is already hosted, the worker is
   * full, or the state does not read. Answers the version it opened at.
   */
  open(opening: ContentOpening, persist?: ContentPersist): Uint8Array {
    // Refused before anything is read, so a refusal leaves nothing half open.
    if (this.#hosted.has(opening.document)) {
      throw new ContentOpenRefused("the document is already open in this worker", {
        document: opening.document,
      });
    }
    if (this.#hosted.size >= MAX_HOSTED_DOCUMENTS) {
      throw new ContentOpenRefused("this content worker hosts as many documents as it may", {
        hosted: this.#hosted.size,
      });
    }
    // A state that does not read throws here, before the document is hosted.
    const writer = opening.writer ?? null;
    const document = CrdtDocument.create(writer ?? undefined);
    document.import(opening.state);
    const floor = opening.floor;
    const save = persist?.save;
    const saver = save === undefined
      ? null
      : new ContentSaver(document, opening.saved ?? document.version(), save, writer);
    // The actor reads the floor through the record, so `setFloor` reaches it without a reopen.
    const hosted: Hosted = {
      actor: new ContentActor(document, opening.type, {
        installed: opening.installed,
        floor: () => hosted.floor,
        windowOpen: () => hosted.window,
      }),
      persist,
      saver,
      decoded: new DecodedBytes(opening.state.byteLength, rootsOf(opening.type)),
      sent: document.version(),
      floor,
      window: opening.window ?? false,
    };
    this.#hosted.set(opening.document, hosted);
    // What only the crash journal held goes into a chunk a moment after the open.
    saver?.changed();
    return hosted.sent;
  }

  /**
   * What each hosted document has decoded, in bytes, by its id (#1667).
   */
  decoded(): { readonly document: string; readonly bytes: number }[] {
    return [...this.#hosted].map(([document, hosted]) => ({
      document,
      bytes: hosted.decoded.bytes,
    }));
  }

  /**
   * Counts a hosted document as read whole, as a view reading a window of it decodes its rows
   * and their cells.
   */
  viewed(document: string): void {
    this.#hosted.get(document)?.decoded.readAll();
  }

  /**
   * Whether `document` is hosted here.
   */
  has(document: string): boolean {
    return this.#hosted.has(document);
  }

  /**
   * The actor of a hosted document, for the readers that run beside it (the window queries of
   * ADR-0437), or undefined.
   */
  actorOf(document: string): ContentActor | undefined {
    return this.#hosted.get(document)?.actor;
  }

  /**
   * How many documents and tokens the worker holds.
   */
  get counts(): { readonly documents: number; readonly tokens: number } {
    return { documents: this.#hosted.size, tokens: this.#grants.size };
  }

  /**
   * Tells a hosted document the vault's floor for its plugin now (ADR-0408): a floor above the
   * installed version shuts it to every write from the next edit on; while the floor's `window`
   * is open its plans write both shapes.
   */
  setFloor(document: string, floor: number, window = false): void {
    const hosted = this.#hosted.get(document);
    if (hosted === undefined) return;
    hosted.floor = floor;
    hosted.window = window;
  }

  /**
   * Saves a hosted document's edits now, and settles once the save is confirmed or refused.
   */
  async flush(document: string): Promise<void> {
    await this.#hosted.get(document)?.saver?.flush();
  }

  /**
   * Saves a hosted document's edits now and answers whether every one is in a chunk the vault
   * worker wrote: what a group's index half waits for, so a group's content chunks are on disk
   * before its index chunk (ADR-0404 §5). A document not hosted here has nothing unsaved.
   */
  async saveNow(document: string): Promise<boolean> {
    await this.flush(document);
    return this.isSaved(document);
  }

  /**
   * Whether every edit of a hosted document is in a chunk the vault worker wrote.
   */
  isSaved(document: string): boolean {
    return this.#hosted.get(document)?.saver?.saved ?? true;
  }

  /**
   * Lets a document go: its tokens are revoked and its saves stop, and the caller ends its sink
   * (flushing first to keep what is not yet in a chunk; the crash journal holds it either way).
   * Answers whether it was hosted.
   */
  close(document: string): boolean {
    const hosted = this.#hosted.get(document);
    if (hosted === undefined) return false;
    hosted.saver?.close();
    this.#hosted.delete(document);
    for (const [token, grant] of this.#grants) {
      if (grant.document === document) this.#grants.delete(token);
    }
    return true;
  }

  /**
   * Grants `writer` edits of `document` on behalf of `board`, while it edits `block` when one is
   * named, answering the token. Refused for a document not hosted here and once the worker holds
   * as many tokens as it may.
   */
  grant(
    document: string,
    board: string,
    writer: ContentWriter,
    block: string | null = null,
  ): string {
    if (!this.#hosted.has(document)) {
      throw new ContentTokenRefused("no edit token for a document this worker does not host");
    }
    if (this.#grants.size >= MAX_EDIT_TOKENS) {
      throw new ContentTokenRefused("this content worker holds as many edit tokens as it may");
    }
    const token = randomHex(TOKEN_BYTES);
    this.#grants.set(token, {
      document,
      board,
      block,
      writer: Object.freeze({ id: writer.id, agent: writer.agent }),
    });
    return token;
  }

  /**
   * Revokes every token granted on behalf of `board`, as its board closes, or only those for
   * editing `block` on it, as that editing ends; answers how many.
   */
  revoke(board: string, block: string | null = null): number {
    let revoked = 0;
    for (const [token, grant] of this.#grants) {
      if (grant.board !== board || (block !== null && grant.block !== block)) continue;
      this.#grants.delete(token);
      revoked += 1;
    }
    return revoked;
  }

  /**
   * Applies `edits` as the `planner` plugin's plan, for the writer `token` names, to `document`;
   * answers once the change is kept. The edits are untrusted: the edit set checks every one.
   * With `link`, the plan is the content half of a command that writes several documents
   * (ADR-0404 §5), and the answer carries the document's frontiers after it.
   */
  async edit(
    token: string,
    document: string,
    planner: string | null,
    edits: unknown,
    link: GroupLink | null = null,
  ): Promise<ContentOutcome> {
    const { hosted, grant } = this.#granted(token, document);
    const outcome = hosted.actor.plan(planner, surfaceOf(grant), () => edits, link);
    if (outcome.ok) hosted.decoded.edited(edits);
    return await this.#kept(hosted, outcome);
  }

  /**
   * Runs the plugin's plan `name` on `document` for the writer `token` names: the plan reads the
   * document as it is, inside its actor, and answers the edits it makes, which the edit set checks
   * as it checks any. A plan the type does not declare is refused `bad_edit`; the input is the
   * plan's own to check. With `step`, the plan joins the writer's latest undo step of that id
   * (`ContentActor.plan`). Answers once the change is kept.
   */
  async run(
    token: string,
    document: string,
    planner: string | null,
    name: string,
    input: unknown,
    step: string | null = null,
  ): Promise<ContentOutcome> {
    const { hosted, grant } = this.#granted(token, document);
    const plans = hosted.actor.joined?.part.plans;
    const plan = plans !== undefined && Object.hasOwn(plans, name) ? plans[name] : undefined;
    if (plan === undefined) {
      const error = new ContentEditError("bad_edit", `this content has no command ${name}`);
      return { ok: false, error };
    }
    let made: unknown = [];
    const outcome = hosted.actor.plan(
      planner,
      surfaceOf(grant),
      (view) => made = plan(view, input),
      null,
      step,
    );
    if (outcome.ok) hosted.decoded.edited(made);
    return await this.#kept(hosted, outcome);
  }

  /**
   * Undoes the last plan of the writer `token` names on `document`; answers once it is kept.
   */
  async undo(token: string, document: string): Promise<ContentOutcome> {
    const { hosted, grant } = this.#granted(token, document);
    return await this.#kept(hosted, hosted.actor.undo(surfaceOf(grant)));
  }

  /**
   * Undoes the plan of the writer `token` names on `document` that was a half of `group`: the
   * command's undo, or its rollback when its index half never landed. Answers once it is kept.
   */
  async undoGroup(token: string, document: string, group: string): Promise<ContentOutcome> {
    const { hosted, grant } = this.#granted(token, document);
    return await this.#kept(hosted, hosted.actor.undoGroup(surfaceOf(grant), group));
  }

  /**
   * Makes the writer's undone half of `group` on `document` again, as its command is redone.
   */
  async redoGroup(token: string, document: string, group: string): Promise<ContentOutcome> {
    const { hosted, grant } = this.#granted(token, document);
    return await this.#kept(hosted, hosted.actor.redoGroup(surfaceOf(grant), group));
  }

  /**
   * Every change of `document` past `version`, for a vault worker that loaded it at that version.
   */
  changesSince(document: string, version: Uint8Array): Uint8Array | null {
    return this.#hosted.get(document)?.actor.document.exportSince(version) ?? null;
  }

  /**
   * The hosted document and grant a token names, or the refusal by name.
   */
  #granted(token: string, document: string): { hosted: Hosted; grant: Grant } {
    const grant = this.#grants.get(token);
    if (grant === undefined) {
      throw new ContentTokenRefused("this edit token was never granted or has been revoked");
    }
    if (grant.document !== document) {
      throw new ContentTokenRefused("this edit token was granted for another document");
    }
    const hosted = this.#hosted.get(document);
    if (hosted === undefined) {
      this.#grants.delete(token);
      throw new ContentTokenRefused("this edit token's document is no longer open");
    }
    return { hosted, grant };
  }

  /**
   * Sends what an outcome committed to the vault worker and answers once it keeps it: in its crash
   * journal, or in a chunk when the journal takes nothing (another program holds it, a full disk).
   * The save is asked for before the answer is waited for, since it may be what the answer waits on.
   */
  async #kept(hosted: Hosted, outcome: ContentOutcome): Promise<ContentOutcome> {
    if (!outcome.ok || outcome.edits === 0) return outcome;
    const document = hosted.actor.document;
    const update = document.exportSince(hosted.sent);
    hosted.sent = document.version();
    const kept = hosted.persist?.send(update);
    hosted.saver?.changed();
    await kept;
    return outcome;
  }
}

/**
 * The roots the type of a document declares, or none for a type no plugin here registers.
 */
function rootsOf(type: string): string[] {
  const joined = contentTypeOf(type);
  return joined === undefined ? [] : Object.keys(joined.part.roots);
}

/**
 * The writer a grant's edits and undos are kept under: the writer on its board, so each writer has
 * an undo stack per surface, and Ctrl+Z on one board never undoes what was typed into the same
 * content on another (#1673, ADR-0404 §5). A board id holds no space, so no two surfaces share a
 * name.
 */
function surfaceOf(grant: Grant): ContentWriter {
  return { id: `${grant.writer.id} ${grant.board}`, agent: grant.writer.agent };
}
