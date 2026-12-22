/**
 * @module
 * The feedback store (ADR-0562): a folder of small files that concurrent writers never corrupt.
 * An item is one file written once (`items/<id>.json`); every change of status is a new file
 * (`events/<id>/<time>-<kind>-<random>.json`), and an item's status is folded from its events, so
 * nothing is ever rewritten. A claim is the one event with a fixed name per generation
 * (`claim-<generation>.json`) published only if absent, so two agents racing for an item cannot
 * both win. A file that cannot be read (a hand edit, a disk fault) is skipped and logged, never
 * fatal. The overlay's comment text is data from the owner: the store keeps it and never acts on it.
 *
 * ```mermaid
 * flowchart LR
 *   Overlay -->|capture| Server
 *   Server -->|items/id.json| Store[(.feedback)]
 *   Agent[deno task feedback] -->|events/id/*.json| Store
 *   Store -->|fold events| View[status per item]
 *   View --> Overlay
 *   View --> Agent
 * ```
 */
import { join } from "@std/path";
import { check, checkJson } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  ArgumentError,
  ConflictError,
  type ErrorPart,
  LimitExceededError,
  NotFoundError,
} from "@notorious/validation/errors";
import {
  captureSchema,
  eventSchema,
  FEEDBACK_EVENT_KINDS,
  FEEDBACK_LIMITS,
  FEEDBACK_SCHEMA_VERSION,
  type FeedbackEvent,
  type FeedbackEventKind,
  type FeedbackHistoryEntry,
  feedbackId,
  type FeedbackItem,
  type FeedbackStatus,
  type FeedbackView,
  isThreadLine,
  itemSchema,
  ownerTextSchema,
} from "./schema.ts";
import { chooseCompaction } from "./compact.ts";
import { jsonNames, publishFile, publishNew } from "./files.ts";
import { type ImageDetails, ImageStore } from "./imageStore.ts";
import type { FeedbackImage } from "./images.ts";

/**
 * The part a store failure is logged under.
 */
const LOG_PART: ErrorPart = "process";

/**
 * Where the clock and randomness come from, so a test can fix them.
 */
export interface StoreSources {
  readonly now?: () => Date;
  readonly random?: () => string;
}

/**
 * The status after one event, or null when the event does not apply to a status.
 */
export function nextStatus(status: FeedbackStatus, kind: FeedbackEventKind): FeedbackStatus | null {
  // Notes, progress lines, replies and steps are part of the thread and never change the status.
  if (isThreadLine(kind)) return status;
  if (kind === "claimed") return status === "open" || status === "reopened" ? "claimed" : null;
  if (kind === "fixed") return status === "claimed" ? "fixed" : null;
  if (kind === "reopened") {
    return status === "fixed" || status === "dismissed" || status === "claimed" ? "reopened" : null;
  }
  return status === "dismissed" ? null : "dismissed";
}

/**
 * Orders events by the time they were written, then by file name, so every reader folds the same
 * events in the same order.
 */
function byTime(
  first: { readonly event: FeedbackEvent; readonly name: string },
  second: { readonly event: FeedbackEvent; readonly name: string },
): number {
  if (first.event.at !== second.event.at) return first.event.at < second.event.at ? -1 : 1;
  // Within one millisecond an item is claimed, then fixed, then reopened or dismissed.
  const order = FEEDBACK_EVENT_KINDS.indexOf(first.event.kind) -
    FEEDBACK_EVENT_KINDS.indexOf(second.event.kind);
  if (order !== 0) return order;
  return first.name < second.name ? -1 : first.name > second.name ? 1 : 0;
}

/**
 * Folds an item and its events into what is shown. An event that does not apply to the status it
 * meets (a fix of an item nobody claimed, a claim of a generation already over) is ignored, so two
 * racing writers leave every reader with the same answer.
 */
export function foldItem(
  item: FeedbackItem,
  events: readonly { readonly event: FeedbackEvent; readonly name: string }[],
  position: number,
): FeedbackView {
  // Start open at generation 0 and apply each event that fits the status it meets.
  let status: FeedbackStatus = "open";
  let generation = 0;
  let claimedBy: string | undefined;
  let note: string | undefined;
  const history: FeedbackHistoryEntry[] = [];
  for (const { event } of [...events].sort(byTime)) {
    if (event.kind === "claimed" && event.generation !== generation) continue;
    const next = nextStatus(status, event.kind);
    if (next === null) continue;
    history.push({ kind: event.kind, by: event.by, text: event.note, at: event.at });
    if (isThreadLine(event.kind)) continue;
    status = next;
    if (next === "reopened") generation += 1;
    if (next === "claimed") claimedBy = event.by;
    if (next === "reopened" || next === "dismissed" || next === "fixed") note = event.note;
    if (next === "reopened") claimedBy = undefined;
  }
  return {
    id: item.id,
    number: position,
    status,
    generation,
    ...(claimedBy === undefined ? {} : { claimedBy }),
    ...(note === undefined || note === "" ? {} : { note }),
    receivedAt: item.receivedAt,
    kind: item.kind ?? "comment",
    text: item.capture?.comment ?? item.text ?? "",
    ...(item.capture === undefined ? {} : { capture: item.capture }),
    // Only the last lines are shown, so no thread can grow past what a page reads; the count of every
    // event grows without limit and lets a reader see that something changed.
    history: history.slice(-FEEDBACK_LIMITS.history),
    eventCount: events.length,
  };
}

/**
 * The feedback store in `root`, which is the folder `.feedback` at the repository's root.
 */
export class FeedbackStore {
  readonly root: string;
  readonly images: ImageStore;
  readonly #now: () => Date;
  readonly #random: () => string;
  #lastIdTime = 0;
  #lastEventTime = 0;

  constructor(root: string, sources: StoreSources = {}) {
    this.root = root;
    this.#now = sources.now ?? (() => new Date());
    this.images = new ImageStore(root, this.#now);
    this.#random = sources.random ??
      (() =>
        [...crypto.getRandomValues(new Uint8Array(3))].map((byte) =>
          byte.toString(16).padStart(2, "0")
        ).join(""));
  }

  /**
   * A new item id. Ids sort in the order items were added, which is how `list` numbers them, so
   * the time in an id never repeats and never goes back within this store: two items added in the
   * same millisecond (a fast machine, a coarse clock) would otherwise sort by their random ending.
   */
  #newId(at: Date): string {
    const time = Math.max(at.getTime(), this.#lastIdTime + 1);
    this.#lastIdTime = time;
    return `fb-${time.toString(36).padStart(8, "0")}-${this.#random()}`;
  }

  /**
   * The time of the next event this store writes, as an ISO instant. Events are folded in the
   * order of their times, and two of one kind in the same millisecond would tie and then sort by
   * their random file names, so a thread's notes could come back in any order, or a note written
   * after a fix before it. The time therefore never repeats and never goes back within this
   * store, as an item's id does, which costs a millisecond at most for each event of a burst.
   */
  #eventTime(): string {
    const time = Math.max(this.#now().getTime(), this.#lastEventTime + 1);
    this.#lastEventTime = time;
    return new Date(time).toISOString();
  }

  /**
   * Makes the folders the store writes into.
   */
  async open(): Promise<void> {
    await Deno.mkdir(join(this.root, "items"), { recursive: true });
    await Deno.mkdir(join(this.root, "events"), { recursive: true });
  }

  /**
   * Adds a comment. `capture` is read through its schema again here, so the store never keeps a
   * value that fails it, whoever calls. Answers the item's id.
   */
  async add(capture: unknown): Promise<FeedbackItem> {
    const read = check(captureSchema, capture, "capture");
    if (!read.ok) {
      throw new ArgumentError({ message: `${read.problem.path}: ${read.problem.message}` });
    }
    const names = await jsonNames(join(this.root, "items"));
    if (names.length >= FEEDBACK_LIMITS.items) {
      throw new LimitExceededError({ message: "the store holds as many items as it may" });
    }
    const at = this.#now();
    const id = this.#newId(at);
    const item: FeedbackItem = {
      id,
      receivedAt: at.toISOString(),
      version: FEEDBACK_SCHEMA_VERSION,
      kind: "comment",
      capture: read.value,
    };
    await this.open();
    await publishNew(join(this.root, "items", `${id}.json`), JSON.stringify(item));
    return item;
  }

  /**
   * Adds a free message from the owner to the agent, not tied to any element.
   */
  async addMessage(text: unknown): Promise<FeedbackItem> {
    const read = check(ownerTextSchema, { text }, "message");
    if (!read.ok) {
      throw new ArgumentError({ message: `${read.problem.path}: ${read.problem.message}` });
    }
    const names = await jsonNames(join(this.root, "items"));
    if (names.length >= FEEDBACK_LIMITS.items) {
      throw new LimitExceededError({ message: "the store holds as many items as it may" });
    }
    const at = this.#now();
    const id = this.#newId(at);
    const item: FeedbackItem = {
      id,
      receivedAt: at.toISOString(),
      version: FEEDBACK_SCHEMA_VERSION,
      kind: "message",
      text: read.value.text,
    };
    await this.open();
    await publishNew(join(this.root, "items", `${id}.json`), JSON.stringify(item));
    return item;
  }

  /**
   * Adds a line to an item's thread: an agent's note (`noted`), a short progress line (`progress`)
   * or the owner's reply (`replied`). It changes no status. Two writers adding at once both land.
   */
  async addToThread(
    id: string,
    kind: "noted" | "progress" | "replied" | "step" | "said",
    by: string,
    text: string,
  ): Promise<FeedbackView> {
    const view = await this.get(id);
    if (kind === "progress" && text.length > FEEDBACK_LIMITS.progress) {
      throw new ArgumentError({
        message: `a progress line is at most ${FEEDBACK_LIMITS.progress} characters`,
      });
    }
    if (text.trim() === "") throw new ArgumentError({ message: "the words are empty" });
    if (view.eventCount >= FEEDBACK_LIMITS.events && (await this.#compact(view.id)) === 0) {
      throw new LimitExceededError({ message: "the thread holds as many lines as it may" });
    }
    await this.#write(view, kind, by, text);
    return await this.get(id);
  }

  /**
   * Keeps a picture in an item's thread: the item must exist, and the bytes must be a picture.
   */
  async addImage(id: string, bytes: Uint8Array, details: ImageDetails): Promise<FeedbackImage> {
    const view = await this.get(id);
    return await this.images.add(view.id, bytes, details);
  }

  /**
   * Every item with its status, oldest first, numbered from 1 in that order. A file that cannot be
   * read is logged and left out.
   */
  async list(): Promise<FeedbackView[]> {
    const names = await jsonNames(join(this.root, "items"));
    const views: FeedbackView[] = [];
    for (const name of names) {
      const item = await this.#readItem(name);
      if (item === null) continue;
      const view = foldItem(item, await this.#readEvents(item.id), views.length + 1);
      const images = await this.images.list(item.id);
      views.push(images.length === 0 ? view : { ...view, images });
    }
    return views;
  }

  /**
   * One item with its status. It reads only that item, its events and its pictures, never the
   * other items, so a store of many items answers in one read of the thread. Its number is its
   * place among the item files, which is the number `list` gives unless an earlier file cannot be
   * read.
   */
  async get(id: string): Promise<FeedbackView> {
    const read = check(feedbackId, id, "id");
    if (!read.ok) throw new ArgumentError({ message: "the id is not an item id" });
    const names = await jsonNames(join(this.root, "items"));
    const place = names.indexOf(`${read.value}.json`);
    const item = place < 0 ? null : await this.#readItem(names[place] ?? "");
    if (item === null) throw new NotFoundError({ message: "no item has this id" });
    const view = foldItem(item, await this.#readEvents(item.id), place + 1);
    const images = await this.images.list(item.id);
    return images.length === 0 ? view : { ...view, images };
  }

  /**
   * Claims an item for `who`. Of two claimers racing, exactly one succeeds and the other gets a
   * `ConflictError` that names the first.
   */
  async claim(id: string, who: string): Promise<FeedbackView> {
    const view = await this.get(id);
    if (view.status !== "open" && view.status !== "reopened") {
      const by = view.claimedBy === undefined ? "" : ` by ${JSON.stringify(view.claimedBy)}`;
      throw new ConflictError({
        message: `the item is ${view.status}${by}, so it cannot be claimed`,
      });
    }
    await this.#write(view, "claimed", who, "", `claim-${view.generation}.json`);
    return await this.get(id);
  }

  /**
   * Marks a claimed item fixed, with a short note for the owner.
   */
  async fix(id: string, note: string): Promise<FeedbackView> {
    const view = await this.get(id);
    if (view.status !== "claimed") {
      throw new ConflictError({
        message: `the item is ${view.status}; only a claimed item is fixed`,
      });
    }
    await this.#write(view, "fixed", view.claimedBy ?? "agent", note);
    return await this.get(id);
  }

  /**
   * Reopens a fixed, dismissed or claimed item, so an agent takes it up again.
   */
  async reopen(id: string, by: string, note = ""): Promise<FeedbackView> {
    const view = await this.get(id);
    if (nextStatus(view.status, "reopened") === null) {
      throw new ConflictError({ message: `the item is ${view.status}, so it cannot be reopened` });
    }
    await this.#write(view, "reopened", by, note);
    return await this.get(id);
  }

  /**
   * Dismisses an item that is not dismissed already.
   */
  async dismiss(id: string, by: string, note = ""): Promise<FeedbackView> {
    const view = await this.get(id);
    if (nextStatus(view.status, "dismissed") === null) {
      throw new ConflictError({ message: "the item is dismissed already" });
    }
    await this.#write(view, "dismissed", by, note);
    return await this.get(id);
  }

  async #write(
    view: FeedbackView,
    kind: FeedbackEventKind,
    by: string,
    note: string,
    fixedName?: string,
  ): Promise<void> {
    const at = this.#eventTime();
    const event = check(eventSchema, {
      id: view.id,
      kind,
      by,
      note,
      at,
      generation: view.generation,
    });
    if (!event.ok) {
      throw new ArgumentError({ message: `${event.problem.path}: ${event.problem.message}` });
    }
    const folder = join(this.root, "events", view.id);
    await Deno.mkdir(folder, { recursive: true });
    const name = fixedName ?? `${at.replaceAll(/[-:.]/g, "")}-${kind}-${this.#random()}.json`;
    const path = join(folder, name);
    const content = JSON.stringify(event.value);
    if (fixedName === undefined) await publishFile(path, content);
    else await publishNew(path, content);
  }

  /**
   * Deletes the working lines of old runs from a full thread (see `chooseCompaction`). Answers how
   * many files it deleted; a file already gone counts as deleted.
   */
  async #compact(id: string): Promise<number> {
    const events = (await this.#readEvents(id)).sort(byTime);
    const names = chooseCompaction(events, FEEDBACK_LIMITS.events);
    for (const name of names) {
      try {
        await Deno.remove(join(this.root, "events", id, name));
      } catch (error) {
        loggedFallback(error, null, LOG_PART, Deno.errors.NotFound);
      }
    }
    return names.length;
  }

  async #readItem(name: string): Promise<FeedbackItem | null> {
    const path = join(this.root, "items", name);
    try {
      const read = checkJson(itemSchema, await Deno.readTextFile(path), name);
      // A comment holds its capture and a message its text; a file with the wrong one is no item.
      const whole = read.ok &&
        (read.value.kind === "message"
          ? read.value.text !== undefined
          : read.value.capture !== undefined);
      if (read.ok && whole && `${read.value.id}.json` === name) return read.value;
      return loggedFallback(
        new ArgumentError({ message: "an item file is not an item" }),
        null,
        LOG_PART,
      );
    } catch (error) {
      return loggedFallback(error, null, LOG_PART, Deno.errors.NotFound);
    }
  }

  async #readEvents(id: string): Promise<{ event: FeedbackEvent; name: string }[]> {
    const folder = join(this.root, "events", id);
    const events: { event: FeedbackEvent; name: string }[] = [];
    for (const name of await jsonNames(folder)) {
      try {
        const read = checkJson(eventSchema, await Deno.readTextFile(join(folder, name)), name);
        if (read.ok && read.value.id === id) events.push({ event: read.value, name });
        else {loggedFallback(
            new ArgumentError({ message: "an event file is not an event" }),
            null,
            LOG_PART,
          );}
      } catch (error) {
        loggedFallback(error, null, LOG_PART, Deno.errors.NotFound);
      }
    }
    return events;
  }
}
