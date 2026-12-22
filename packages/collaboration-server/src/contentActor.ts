/**
 * @module
 * The content actor (ADR-0406 §3, ADR-0408 §2, #1662): the one writer of a content document in its
 * process. A plan runs against the document's `PlanDocument` and answers `ContentEdit`s; the actor
 * refuses, by name and with the document untouched, a plan of a plugin that does not own the
 * document's type, a document whose plugin here is older than the vault's floor for it
 * (`update_required`, for a person, a key, a batch, an undo and an agent alike), a document past
 * the plugin's installed data version, and every edit the edit set's checks refuse. It works out
 * each plan's inverse before applying it and keeps an undo stack per writer, each entry with the
 * data version it was planned at, so an undo across a migration step is refused by name. A plan
 * that is the content half of a command that writes several documents names the command's group
 * and the versions it was made against in its commit (ADR-0404 §5); its undo entry keeps the
 * group, so the command's undo, or its rollback when the index half never lands, finds it.
 *
 * ```mermaid
 * flowchart TB
 *   PLAN["plan(planner, writer, plan)"] --> OWNER{"planner owns the type?"}
 *   OWNER -->|"no"| REFUSED["refused: not_owner"]
 *   OWNER -->|"yes"| FLOOR{"installed below the floor?"}
 *   FLOOR -->|"yes"| UPDATE["refused: update_required"]
 *   FLOOR -->|"no"| CHECK["checkContentEdits, applyContentEdits"]
 *   CHECK --> UNDO["undo entry: inverse, version"]
 * ```
 */
import {
  applyContentEdits,
  type ContentEdit,
  ContentEditError,
  ContentPlanRefusal,
  contentTypeOf,
  contentVersion,
  type CrdtDocument,
  type JoinedContentType,
  type PlanDocument,
  planDocumentOf,
  runContentSteps,
  type SliceClock,
  type StepRun,
  type VersionWitness,
} from "@notorious/model";
import type { GroupLink } from "@notorious/protocol/documentGroup";
import { logFailure } from "@notorious/validation/errorReports";
import { fitted } from "./commitMessage.ts";

/**
 * Who writes through the actor: a person's or an agent's session, by its id.
 */
export interface ContentWriter {
  readonly id: string;
  readonly agent: boolean;
}

/**
 * What the actor is told of this device: the owning plugin's installed data version and the
 * vault's floor for it (ADR-0408 §1), 0 while no floor is known.
 */
export interface ContentActorOptions {
  readonly installed: number;
  readonly floor?: () => number;
  /**
   * Whether the floor's window is open (ADR-0408 §4): steps expand only and plans write both
   * shapes until every admitted device has acknowledged the floor.
   */
  readonly windowOpen?: () => boolean;
  /**
   * The device ledger that says which version keys to believe (ADR-0404 §4).
   */
  readonly witness?: VersionWitness;
  /**
   * How a step yields between its slices; the real clock unless a test gives its own.
   */
  readonly clock?: SliceClock;
}

/**
 * What a write answered: done, with the commit's message, or refused with the error that says why.
 */
export type ContentOutcome =
  | {
    readonly ok: true;
    readonly edits: number;
    /**
     * The document's version after a grouped plan, as its frontiers, for the index half's deps.
     */
    readonly frontiers?: readonly string[];
  }
  | { readonly ok: false; readonly error: ContentEditError };

/**
 * One undo entry: the edits that undo a plan, and the data version it was planned at.
 */
interface UndoEntry {
  readonly inverse: readonly ContentEdit[];
  readonly version: number;
  /**
   * The group of the command the plan was a half of, or null.
   */
  readonly group: string | null;
}

/**
 * The most undo entries one writer keeps.
 */
export const MAX_CONTENT_UNDO = 200;

/**
 * The most edits one merged undo step holds; past it the next plan of the step starts a new one.
 */
export const MAX_MERGED_EDITS = 10_000;

/**
 * The words of the update refusal, the same for a person and an agent (ADR-0408 §2, §6).
 */
export function updateRequiredMessage(plugin: string): string {
  return `update Notorious to work with the ${plugin} plugin's content; it is kept as it is`;
}

/**
 * A refusal outcome.
 */
function refused(reason: ContentEditError["reason"], message: string): ContentOutcome {
  return { ok: false, error: new ContentEditError(reason, message) };
}

/**
 * The commit message of a grouped plan: its note, its group and what it was made against, the
 * note cut short before the link is.
 */
function linkedMessage(note: string, link: GroupLink): string {
  return fitted((kept) => JSON.stringify({ note: kept, group: link.group, deps: link.deps }), note);
}

/**
 * The actor of one content document.
 */
export class ContentActor {
  readonly document: CrdtDocument;
  readonly type: string;
  readonly #options: ContentActorOptions;
  readonly #undo = new Map<string, UndoEntry[]>();
  /**
   * Each writer's undone group halves, which a redo of their command makes again.
   */
  readonly #redo = new Map<string, UndoEntry[]>();
  /**
   * Set while a step runs in the background: the document stays at its old version, read-only.
   */
  #migrating = false;

  constructor(document: CrdtDocument, type: string, options: ContentActorOptions) {
    this.document = document;
    this.type = type;
    this.#options = options;
  }

  /**
   * The joined type the document is of, or undefined for a type no composed plugin registers.
   */
  get joined(): JoinedContentType | undefined {
    return contentTypeOf(this.type);
  }

  /**
   * Why nothing may write the document now, or null: no plugin registers its type, its plugin is
   * below the vault's floor, or the document is past the installed data version.
   */
  #shut(): ContentOutcome | null {
    const joined = this.joined;
    if (joined === undefined) {
      return refused("not_owner", `no plugin here registers ${this.type.slice(0, 32)} documents`);
    }
    if (this.#migrating) {
      return refused(
        "migrating",
        `this ${this.type} is being brought up to date; it is read-only meanwhile`,
      );
    }
    const floor = this.#options.floor?.() ?? 0;
    if (floor > this.#options.installed) {
      return refused("update_required", updateRequiredMessage(joined.owner));
    }
    if (this.#version() > this.#options.installed) {
      return refused("newer_document", `this ${this.type} was made in a newer version`);
    }
    return null;
  }

  /**
   * Whether this device may read the document's content (ADR-0408 §2, §6): not while its plugin
   * here is below the vault's floor or the document is past the installed data version. Its views
   * are then refused as `update_required` and its block stays the placeholder, for a person and
   * an agent alike; no read rewrites the document.
   */
  get readable(): boolean {
    const floor = this.#options.floor?.() ?? 0;
    return floor <= this.#options.installed && this.#version() <= this.#options.installed;
  }

  /**
   * The document opened for a view that edits it, or the refusal: a plugin below the floor opens
   * nothing for editing, and its block stays the read-only placeholder (ADR-0408 §2).
   */
  openForEditing(): { readonly ok: true; readonly view: PlanDocument } | ContentOutcome {
    const shut = this.#shut();
    const joined = this.joined;
    if (shut !== null || joined === undefined) return shut ?? refused("not_owner", "no type");
    return { ok: true, view: planDocumentOf(this.document, joined.part, this.#bothShapes()) };
  }

  /**
   * Runs `plan` for `writer` as the `planner` plugin's command: refused unless that plugin owns the
   * document's type; its edits applied whole, committed as one change, and its inverse kept.
   */
  plan(
    planner: string | null,
    writer: ContentWriter,
    plan: (document: PlanDocument) => unknown,
    link: GroupLink | null = null,
    step: string | null = null,
  ): ContentOutcome {
    const shut = this.#shut();
    const joined = this.joined;
    if (shut !== null || joined === undefined) return shut ?? refused("not_owner", "no type");
    if (planner !== joined.owner) {
      return refused("not_owner", `the ${planner ?? "core"} plugin does not own ${this.type}`);
    }
    const view = planDocumentOf(this.document, joined.part, this.#bothShapes());
    const outcome = this.#apply(writer, () => plan(view), link, (entry) => {
      this.#redo.delete(writer.id);
      // A step the person named is the entry's group, so a group undo finds it; the commit does
      // not name it, since no index change is its other half.
      const named = step !== null && link === null;
      this.#remember(this.#undo, writer, named ? { ...entry, group: step } : entry, named);
    });
    if (!outcome.ok || link === null) return outcome;
    return { ...outcome, frontiers: this.document.frontiers() };
  }

  /**
   * Applies what `edits` gives for `writer` and commits it, naming `link`'s group when given, and
   * hands its inverse to `keep` as an entry, unless none (a plain undo's own edits).
   */
  #apply(
    writer: ContentWriter,
    edits: () => unknown,
    link: GroupLink | null,
    keep: ((entry: UndoEntry) => void) | null,
  ): ContentOutcome {
    const joined = this.joined;
    if (joined === undefined) return refused("not_owner", "no type");
    const version = this.#version();
    let inverse: readonly ContentEdit[];
    try {
      inverse = applyContentEdits(this.document, joined.part, edits());
    } catch (error) {
      if (error instanceof ContentEditError) return { ok: false, error };
      if (error instanceof ContentPlanRefusal) {
        return { ok: false, error: new ContentEditError("bad_edit", error.message) };
      }
      return this.#failed(error, "plan");
    }
    if (inverse.length === 0) return { ok: true, edits: 0 };
    const note = `content.edit:${this.type}:${writer.agent ? "agent" : "person"}`;
    this.document.commit(link === null ? note : linkedMessage(note, link));
    keep?.({ inverse, version, group: link?.group ?? null });
    return { ok: true, edits: inverse.length };
  }

  /**
   * A plugin's plan or step that threw something other than a refusal: logged with what it threw
   * (ADR-0321), the document left as it was, and answered as a refusal by name, so a broken plugin
   * never stops the actor.
   */
  #failed(error: unknown, what: "plan" | "step"): ContentOutcome {
    logFailure(error, "board-worker");
    const owner = this.joined?.owner ?? "a";
    return refused("plan_failed", `the ${owner} plugin's ${what} for ${this.type} failed`);
  }

  /**
   * Keeps an entry on `writer`'s stack of `stacks`, the oldest dropped past `MAX_CONTENT_UNDO`.
   */
  #remember(
    stacks: Map<string, UndoEntry[]>,
    writer: ContentWriter,
    entry: UndoEntry,
    merge = false,
  ): void {
    const stack = stacks.get(writer.id) ?? [];
    const top = stack.at(-1);
    // A person's typing in one step is one entry: the newest inverse goes first, then the older.
    if (
      merge && top !== undefined && top.group === entry.group && top.version === entry.version &&
      top.inverse.length + entry.inverse.length <= MAX_MERGED_EDITS
    ) {
      stack[stack.length - 1] = { ...top, inverse: [...entry.inverse, ...top.inverse] };
      stacks.set(writer.id, stack);
      return;
    }
    stack.push(entry);
    if (stack.length > MAX_CONTENT_UNDO) stack.shift();
    stacks.set(writer.id, stack);
  }

  /**
   * Undoes `writer`'s last plan. Refused, and the entry dropped, when a migration step has run
   * since it was planned ("Can't undo across an update"), and refused as any write is while the
   * document is shut.
   */
  undo(writer: ContentWriter): ContentOutcome {
    const shut = this.#shut();
    if (shut !== null) return shut;
    return this.#step(writer, this.#undo.get(writer.id)?.pop(), null);
  }

  /**
   * Undoes `writer`'s plan that was a half of `group`, wherever it stands on the writer's stack:
   * the command's undo, or its rollback when the index half never landed (ADR-0404 §5). It can
   * be made again with `redoGroup`. Nothing to undo when no entry is
   * of that group (already undone, or dropped past the limit).
   */
  undoGroup(writer: ContentWriter, group: string): ContentOutcome {
    return this.#stepGroup(writer, group, this.#undo, this.#redo);
  }

  /**
   * Makes `writer`'s undone half of `group` again: the command's redo (ADR-0404 §5).
   */
  redoGroup(writer: ContentWriter, group: string): ContentOutcome {
    return this.#stepGroup(writer, group, this.#redo, this.#undo);
  }

  /**
   * Takes `writer`'s entry of `group` off its stack of `from` and applies it, keeping its inverse
   * on its stack of `onto`.
   */
  #stepGroup(
    writer: ContentWriter,
    group: string,
    from: Map<string, UndoEntry[]>,
    onto: Map<string, UndoEntry[]>,
  ): ContentOutcome {
    const shut = this.#shut();
    if (shut !== null) return shut;
    const stack = from.get(writer.id) ?? [];
    const at = stack.findLastIndex((entry) => entry.group === group);
    const entry = at < 0 ? undefined : stack.splice(at, 1)[0];
    const keep = (kept: UndoEntry) => this.#remember(onto, writer, kept);
    return this.#step(writer, entry, keep);
  }

  /**
   * Applies an entry taken off a stack, refused when a step has run since it was planned; a
   * group's entry keeps its inverse through `keep` (its own commit names no group, so history
   * keeps the command's item to the command itself).
   */
  #step(
    writer: ContentWriter,
    entry: UndoEntry | undefined,
    keep: ((entry: UndoEntry) => void) | null,
  ): ContentOutcome {
    if (entry === undefined) return { ok: true, edits: 0 };
    if (entry.version !== this.#version()) {
      return refused("across_update", "can't undo across an update of this content");
    }
    return this.#apply(
      writer,
      () => entry.inverse,
      null,
      keep === null ? null : (kept) => keep({ ...kept, group: entry.group }),
    );
  }

  /**
   * How many undo entries `writer` has.
   */
  undoDepth(writer: ContentWriter): number {
    return this.#undo.get(writer.id)?.length ?? 0;
  }

  /**
   * The document's data version, as the ledger's witness believes its keys.
   */
  #version(): number {
    return contentVersion(this.document, this.#options.witness, this.joined?.owner);
  }

  /**
   * Whether plans write both shapes now: the floor's window is open.
   */
  #bothShapes(): boolean {
    return this.#options.windowOpen?.() === true;
  }

  /**
   * Whether a step is running in the background now.
   */
  get migrating(): boolean {
    return this.#migrating;
  }

  /**
   * Runs the type's steps from the document's data version up to the installed one in the
   * background (`runContentSteps`): each plans on a fork, applies in slices of about 8 ms and is
   * taken in as one commit writing its version key, a restore point. Meanwhile the document stays
   * at its old version and every write and open for editing is refused as `migrating`. While the
   * floor's window is open only the expand parts run; after it, the contracts.
   */
  async migrate(): Promise<StepRun> {
    const joined = this.joined;
    const version = this.#version();
    if (joined === undefined || this.#migrating) return { version, slices: 0, error: null };
    this.#migrating = true;
    try {
      return await runContentSteps(
        this.document,
        joined.part,
        this.#options.installed,
        this.#bothShapes(),
        this.#options.clock,
      );
    } finally {
      this.#migrating = false;
    }
  }
}
