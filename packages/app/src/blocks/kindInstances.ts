/**
 * @module
 * The kind instances: one running instance per kind in the selection, each a kind's own
 * lifecycle (docs/architecture/block-modules.md, lifecycles). An instance mounts when the
 * selection first holds a block of its kind, hears `changed()` at most once a frame when its
 * selected blocks change, and unmounts when the selection holds none of them, they are
 * removed, or the board closes. Selecting all of a 10,000 block board mounts three instances,
 * not 10,000, and a patch that touches no selected block costs a lookup per changed block.
 * A hook that throws is caught: that instance is unmounted and named once, the board stays
 * usable, the kind mounts again on the next selection change, and after three throws it stays
 * off until the board reopens.
 *
 * A kind's rows and sections are shown without those of a plugin that is off (#1560): they are
 * read through `pluginRows.ts` and read again for every mounted kind when a plugin is turned on
 * or off, so the menu and the bar follow Labs at once, with no reload.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Unmounted
 *   Unmounted --> Mounted: selection gains the kind, mount(context)
 *   Mounted --> Mounted: selected blocks change, changed() once a frame
 *   Mounted --> Editing: editStart(session)
 *   Editing --> Mounted: editEnd(session, outcome)
 *   Mounted --> Unmounted: selection loses the kind, unmount()
 *   Editing --> Unmounted: block removed or board closed, editEnd then unmount()
 *   Mounted --> Failed: a hook throws, unmounted and named once
 *   Failed --> Mounted: next selection change, up to 3 throws
 *   Failed --> Disabled: third throw, until the board reopens
 * ```
 */
import { type BoardMessage, failure } from "../boardMessage.ts";
import { translate } from "../language.ts";
import { kindNoun } from "./shared/kindNoun.ts";
import { viewOf } from "./registry.ts";
import { BLOCK_FAILURES } from "./blockFailures.ts";
import { shownRows, shownSections } from "./pluginRows.ts";
import { PAGE_PLUGINS } from "../pagePlugins.ts";
import type {
  BlockContext,
  BlockKindView,
  CommandName,
  EditOutcome,
  EditRequest,
  EditSession,
  KindInstance,
  MenuRow,
  SceneBlock,
  ToolbarSection,
} from "./shared/contract.ts";
import type { SceneConnector } from "@notorious/canvas";

/**
 * What the instances need from the board.
 */
export interface InstanceHost {
  /**
   * The selected block ids, as the scene holds them now.
   */
  selection(): readonly string[];
  block(id: string): SceneBlock | undefined;
  /**
   * The blocks a group holds at any depth (the scene's `membersOf`), whose shared bar the group's
   * bar offers (#1794, fiveStars 59); left out where nothing reads it.
   */
  members?(id: string): readonly string[];
  run(command: CommandName, input: unknown): Promise<boolean>;
  edit(id: string, request: EditRequest): void;
  lockedBy(id: string): string | undefined;
  say(message: BoardMessage): void;
  /**
   * Calls `callback` on the next animation frame, and answers a function that cancels it.
   */
  later(callback: () => void): () => void;
}

/**
 * How many times a kind's hooks may throw before the kind stays off until the board reopens.
 */
export const MAX_FAILURES = 3;

/**
 * Nothing: no rows, no items.
 */
const NONE: readonly never[] = Object.freeze([]);

/**
 * One mounted instance and what it was last told.
 */
interface Mounted {
  readonly view: BlockKindView;
  readonly instance: KindInstance;
  /**
   * The kind's selected block ids at the last sync.
   */
  ids: readonly string[];
  /**
   * Those blocks, made the first time the instance reads them in a sync.
   */
  blocks: readonly SceneBlock[] | null;
  /**
   * The edit open on one of its blocks, if one is.
   */
  editing: EditSession | null;
  /**
   * The rows and toolbar sections it last gave, so a new array is noticed.
   */
  rows: readonly MenuRow[];
  sections: readonly ToolbarSection[];
}

/**
 * One mounted kind's toolbar sections and its selected blocks, which the toolbar composes; or the
 * connector's (#62), with the selected connectors and no blocks.
 */
export interface ToolbarOffer {
  readonly kind: string;
  readonly sections: readonly ToolbarSection[];
  readonly blocks: readonly SceneBlock[];
  readonly connectors?: readonly SceneConnector[];
  /**
   * The most the kind's bar is wide, its view's `toolbarWidth`; left out with none.
   */
  readonly widthCap?: number;
  /**
   * A group's members by kind, each with its kind's sections, whose shared sections the group's bar
   * offers beside its own (#1794); left out for anything else.
   */
  readonly members?: readonly ToolbarOffer[];
}

/**
 * Whether two lists of ids are the same, in order.
 */
function sameIds(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, index) => second[index] === id);
}

/**
 * The kind instances of one open board.
 */
export class KindInstances {
  readonly #host: InstanceHost;
  readonly #views: (kind: unknown) => BlockKindView | undefined;
  readonly #mounted = new Map<string, Mounted>();
  readonly #failures = new Map<string, number>();
  /**
   * Kinds that threw since the selection last changed, which wait for the next change.
   */
  readonly #resting = new Set<string>();
  /**
   * Selected blocks a patch changed since the last sync.
   */
  readonly #touched = new Set<string>();
  readonly #listeners = new Set<() => void>();
  /**
   * The ids a kind mounts with, while its `mount` runs, so it can read its blocks then.
   */
  readonly #mounting = new Map<string, readonly string[]>();
  #selected: ReadonlySet<string> = new Set();
  #selectionMoved = false;
  #cancel: (() => void) | null = null;
  readonly #stopHearingPlugins: () => void;
  #version = 0;
  #closed = false;

  /**
   * Instances for a board, mounting each kind's view from `views` (the registry by default).
   */
  constructor(host: InstanceHost, views: (kind: unknown) => BlockKindView | undefined = viewOf) {
    this.#host = host;
    this.#views = views;
    // A plugin turned on or off changes which rows show: every mounted kind is read again.
    this.#stopHearingPlugins = PAGE_PLUGINS.onChange(() => {
      for (const [kind, mounted] of [...this.#mounted]) this.#refresh(kind, mounted);
    });
  }

  /**
   * Goes up whenever an instance mounts, unmounts, fails or gives new rows or items, and when
   * someone takes or lets go of a selected block.
   */
  get version(): number {
    return this.#version;
  }

  /**
   * Listens for a new version, for `useSyncExternalStore`.
   */
  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * The current version, for `useSyncExternalStore`.
   */
  snapshot = (): number => this.#version;

  /**
   * The selection changed: the instances follow on the next frame.
   */
  selectionChanged(): void {
    this.#selectionMoved = true;
    this.#schedule();
  }

  /**
   * A patch arrived. Only blocks in the selection matter, so this costs a lookup per changed
   * block and nothing more when the patch touches none of them.
   */
  patched(
    patch: { readonly blocks: readonly { id: string }[]; readonly removed: readonly string[] },
  ): void {
    let met = false;
    for (const block of patch.blocks) {
      if (this.#selected.has(block.id)) {
        this.#touched.add(block.id);
        met = true;
      }
    }
    for (const id of patch.removed) if (this.#selected.has(id)) met = true;
    if (met) this.#schedule();
  }

  /**
   * Someone took or let go of `blocks`. When one of them is selected the version goes up, so
   * the toolbar and an open menu read who holds the selection again and dim or wake their
   * controls; the kinds themselves are not told, since what they offer does not change.
   */
  locksChanged(blocks: Iterable<string>): void {
    if (this.#closed) return;
    for (const id of blocks) {
      if (!this.#selected.has(id)) continue;
      this.#bump();
      return;
    }
  }

  /**
   * Brings the instances up to date now, when a sync is waiting: before a menu reads its rows.
   */
  flush(): void {
    if (this.#cancel === null) return;
    this.#cancel();
    this.#cancel = null;
    this.#sync();
  }

  #schedule(): void {
    if (this.#closed || this.#cancel !== null) return;
    this.#cancel = this.#host.later(() => {
      this.#cancel = null;
      this.#sync();
    });
  }

  /**
   * One sync: unmounts kinds the selection lost, mounts kinds it gained, and tells the kinds
   * whose selected blocks changed.
   */
  #sync(): void {
    if (this.#closed) return;
    const groups = this.#group();
    if (this.#selectionMoved) {
      this.#selectionMoved = false;
      this.#resting.clear();
    }
    const touchedKinds = new Set<string>();
    for (const id of this.#touched) {
      const kind = this.#host.block(id)?.kind;
      if (kind !== undefined) touchedKinds.add(kind);
    }
    this.#touched.clear();
    for (const [kind, mounted] of [...this.#mounted]) {
      if (!groups.has(kind)) this.#unmount(kind, mounted, "removed");
    }
    for (const [kind, ids] of groups) {
      const mounted = this.#mounted.get(kind);
      if (mounted === undefined) this.#mount(kind, ids);
      else if (touchedKinds.has(kind) || !sameIds(mounted.ids, ids)) {
        this.#change(kind, mounted, ids);
      }
    }
  }

  /**
   * The selected blocks' ids by kind, for the kinds that have a view.
   */
  #group(): Map<string, string[]> {
    const selection = this.#host.selection();
    this.#selected = new Set(selection);
    const groups = new Map<string, string[]>();
    for (const id of selection) {
      const kind = this.#host.block(id)?.kind;
      if (kind === undefined || this.#views(kind) === undefined) continue;
      const ids = groups.get(kind);
      if (ids === undefined) groups.set(kind, [id]);
      else ids.push(id);
    }
    return groups;
  }

  /**
   * Mounts a kind, unless it failed since the selection last changed or too often.
   */
  #mount(kind: string, ids: readonly string[]): void {
    // A kind that threw waits for the next selection change, or for ever after MAX_FAILURES.
    const view = this.#views(kind);
    const failures = this.#failures.get(kind) ?? 0;
    if (view === undefined || failures >= MAX_FAILURES || this.#resting.has(kind)) return;
    let instance: KindInstance;
    this.#mounting.set(kind, ids);
    try {
      instance = view.mount(this.#context(view));
    } catch (thrown) {
      this.#fail(kind, view, null, thrown);
      return;
    } finally {
      this.#mounting.delete(kind);
    }
    const mounted: Mounted = {
      view,
      instance,
      ids,
      blocks: null,
      editing: null,
      rows: NONE,
      sections: NONE,
    };
    this.#mounted.set(kind, mounted);
    this.#refresh(kind, mounted);
    this.#bump();
  }

  /**
   * Tells a mounted kind its selected blocks changed. The version goes up whatever the kind
   * answers, since the toolbar's state (a toggle on, off or mixed) reads those blocks.
   */
  #change(kind: string, mounted: Mounted, ids: readonly string[]): void {
    mounted.ids = ids;
    mounted.blocks = null;
    if (!this.#call(kind, mounted, (instance) => instance.changed())) return;
    if (!this.#refresh(kind, mounted)) this.#bump();
  }

  /**
   * Reads a kind's rows and sections again, and bumps the version when either is a new array;
   * true when it bumped.
   */
  #refresh(kind: string, mounted: Mounted): boolean {
    let rows: readonly MenuRow[] = NONE;
    let sections: readonly ToolbarSection[] = NONE;
    const read = this.#call(kind, mounted, (instance) => {
      rows = shownRows(instance.menuRows());
      sections = shownSections(instance.toolbarSections());
    });
    if (!read || (rows === mounted.rows && sections === mounted.sections)) return false;
    mounted.rows = rows;
    mounted.sections = sections;
    this.#bump();
    return true;
  }

  /**
   * Runs one hook of a mounted instance; false, with the instance failed, when it throws.
   */
  #call(kind: string, mounted: Mounted, hook: (instance: KindInstance) => void): boolean {
    try {
      hook(mounted.instance);
      return true;
    } catch (thrown) {
      this.#fail(kind, mounted.view, mounted, thrown);
      return false;
    }
  }

  /**
   * A kind's hook threw: its instance is taken down, the person is told once, the failure is
   * written to the page's log once for the kind, and the kind waits for the next selection
   * change, or stays off after MAX_FAILURES throws.
   */
  #fail(kind: string, view: BlockKindView, mounted: Mounted | null, thrown: unknown): void {
    BLOCK_FAILURES.record("hook", kind, "", thrown);
    if (mounted !== null && this.#mounted.get(kind) === mounted) {
      this.#mounted.delete(kind);
      try {
        mounted.instance.unmount();
      } catch (error) {
        // It is taken down either way, and one message says so; the second failure of the kind's
        // module goes to the page's watchdog.
        reportError(error);
      }
    }
    this.#failures.set(kind, (this.#failures.get(kind) ?? 0) + 1);
    this.#resting.add(kind);
    this.#host.say(failure(translate("failed.tools", { kind: kindNoun(view.kind) })));
    this.#bump();
  }

  /**
   * Unmounts a kind, ending its edit first so its hooks always come in pairs.
   */
  #unmount(kind: string, mounted: Mounted, reason: EditOutcome["reason"]): void {
    if (mounted.editing !== null) {
      const session = mounted.editing;
      mounted.editing = null;
      const outcome: EditOutcome = { reason, values: {}, committed: false };
      if (!this.#call(kind, mounted, (instance) => instance.editEnd(session, outcome))) return;
    }
    this.#mounted.delete(kind);
    this.#call(kind, mounted, (instance) => instance.unmount());
    this.#bump();
  }

  /**
   * The one door a kind's instance gets to the board.
   */
  #context(view: BlockKindView): BlockContext {
    const host = this.#host;
    const kind = view.kind;
    return {
      kind,
      blocks: () => {
        const mounted = this.#mounted.get(kind);
        const mounting = this.#mounting.get(kind);
        if (mounted === undefined) return mounting?.flatMap((id) => host.block(id) ?? []) ?? NONE;
        mounted.blocks ??= mounted.ids.flatMap((id) => host.block(id) ?? []);
        return mounted.blocks;
      },
      run: (command, input) => host.run(command, input),
      edit: (id, request) => host.edit(id, request),
      lockedBy: (id) => host.lockedBy(id),
      say: (message) => host.say(message),
    };
  }

  /**
   * The rows of the right-click menu the selected kinds offer: the one kind's rows, or for
   * several kinds the rows every one of them offers, each once.
   */
  menuRows(): readonly MenuRow[] {
    const lists = [...this.#mounted.values()].map((mounted) => mounted.rows);
    const [first] = lists;
    if (first === undefined) return NONE;
    if (lists.length === 1) return first;
    return first.filter((row) => lists.every((list) => list.some((other) => other.id === row.id)));
  }

  /**
   * Each mounted kind's toolbar sections with its selected blocks, in the order the kinds
   * mounted, for the toolbar to compose; the blocks are read once per sync.
   */
  toolbarOffers(): readonly ToolbarOffer[] {
    return [...this.#mounted.entries()].map(([kind, mounted]) => {
      mounted.blocks ??= mounted.ids.flatMap((id) => this.#host.block(id) ?? []);
      const cap = mounted.view.toolbarWidth;
      const members = this.#memberOffers(mounted);
      return {
        kind,
        sections: mounted.sections,
        blocks: mounted.blocks,
        ...(cap === undefined ? {} : { widthCap: cap }),
        ...(members.length === 0 ? {} : { members }),
      };
    });
  }

  /**
   * The members of one selected group, by kind, each with its kind's shown sections (#1794): none
   * for a kind that holds no members, or for more than one block of it selected.
   */
  #memberOffers(mounted: Mounted): readonly ToolbarOffer[] {
    const [only] = mounted.ids;
    if (
      mounted.view.definition.fields.members !== true || mounted.ids.length !== 1 ||
      only === undefined
    ) {
      return NONE;
    }
    const byKind = new Map<string, SceneBlock[]>();
    for (const id of this.#host.members?.(only) ?? []) {
      const block = this.#host.block(id);
      if (block === undefined) continue;
      const held = byKind.get(block.kind);
      if (held === undefined) byKind.set(block.kind, [block]);
      else held.push(block);
    }
    return [...byKind].flatMap(([kind, blocks]) => {
      const view = this.#views(kind);
      if (view === undefined) return [];
      // Each member kind's width cap, which the group's bar is held to (parity pass 8).
      const cap = view.toolbarWidth;
      return [{
        kind,
        sections: shownSections(view.toolbar),
        blocks,
        ...(cap === undefined ? {} : { widthCap: cap }),
      }];
    });
  }

  /**
   * Whether every selected block belongs to a mounted kind: false while the selection holds a
   * kind with no view, or one whose tools stopped working, so that kind's missing sections keep
   * the others' kind sections off the bar, as a mixed selection shows only what all share.
   */
  covers(): boolean {
    const selection = this.#host.selection();
    for (const id of selection) {
      const kind = this.#host.block(id)?.kind;
      if (kind === undefined || !this.#mounted.has(kind)) return false;
    }
    return true;
  }

  /**
   * The kinds mounted now, in the order they mounted.
   */
  mountedKinds(): readonly string[] {
    return [...this.#mounted.keys()];
  }

  /**
   * An edit opened on a block of a mounted kind; an edit still open on it ends first.
   */
  editStart(session: EditSession): void {
    const mounted = this.#mounted.get(session.kind);
    if (mounted === undefined) return;
    if (mounted.editing !== null) {
      const previous = mounted.editing;
      this.editEnd(previous, { reason: "switch", values: {}, committed: false });
    }
    if (this.#call(session.kind, mounted, (instance) => instance.editStart(session))) {
      mounted.editing = session;
    }
  }

  /**
   * The edit a kind was told of ended.
   */
  editEnd(session: EditSession, outcome: EditOutcome): void {
    const mounted = this.#mounted.get(session.kind);
    if (mounted === undefined || mounted.editing?.id !== session.id) return;
    mounted.editing = null;
    this.#call(session.kind, mounted, (instance) => instance.editEnd(session, outcome));
  }

  /**
   * The board closed: every instance unmounts, an open edit ending first, and nothing mounts
   * again.
   */
  close(): void {
    if (this.#closed) return;
    this.#stopHearingPlugins();
    this.#cancel?.();
    this.#cancel = null;
    for (const [kind, mounted] of [...this.#mounted]) this.#unmount(kind, mounted, "close");
    this.#closed = true;
    this.#listeners.clear();
  }

  /**
   * A new version; listeners hear of it after the current call, never in the middle of a
   * render that read rows.
   */
  #bump(): void {
    this.#version++;
    queueMicrotask(() => {
      for (const listener of this.#listeners) listener();
    });
  }
}
