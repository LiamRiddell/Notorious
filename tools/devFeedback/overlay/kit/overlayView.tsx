/**
 * @module
 * The overlay's surfaces drawn with the kit (ADR-0618): the docked inbox and thread, the floating
 * thread beside a pin, the comment box of a pick, the calm note and the floating handle. The
 * controller in `ui.ts` owns the state and the network; it pushes a state into a `ViewStore` and
 * hands these views the actions to call. The views draw and never reach the network.
 */
import { type CSSProperties, type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FeedbackView } from "../../schema.ts";
import { DOCK_WIDTH } from "../dock.ts";
import type { DesignActions } from "../design.ts";
import type { DesignMark, DesignViewState } from "../designState.ts";
import { Inbox, type InboxActions } from "./inboxView.tsx";
import type { InboxFilter } from "./inboxModel.ts";
import { Nui } from "./kitInstance.ts";
import { AboutWords, IconAction, usePresence } from "./primitives.tsx";
import { Composer, type ThreadActions, ThreadView } from "./threadView.tsx";
import { DesignMarker } from "./designMarkView.tsx";
import { DesignPanel } from "./designPanelView.tsx";
import { GroupList } from "./groupView.tsx";

/**
 * Where the floating thread sits and what it points at.
 */
export interface PopoverState {
  readonly id: string;
  readonly left: number;
  readonly top: number;
  readonly side: "end" | "start" | "below" | "above" | "inside";
  readonly caret: number;
  readonly missing: boolean;
  /**
   * The threads that share the pin this card sits beside, newest first; null when the pin stands alone.
   * The card of a group's newest thread lists them instead of showing one.
   */
  readonly members: readonly string[] | null;
}

/**
 * The comment box a pick opens.
 */
export interface BoxState {
  /**
   * Changes for each comment, so a new pick starts a new field.
   */
  readonly id: number;
  /**
   * What was picked, in words a person reads.
   */
  readonly about: string;
  /**
   * The exact path of what was picked, the hover title and the line under the words.
   */
  readonly detail: string;
  readonly left: number;
  readonly top: number;
  readonly text: string;
}

/**
 * A calm note: what happened, and whether a reload is offered.
 */
export interface NoteState {
  readonly text: string;
  readonly reload: boolean;
}

/**
 * Everything the views draw.
 */
export interface OverlayViewState {
  /**
   * True once the list was read; until then the dock draws nothing, so a reload shows no empty flash.
   */
  readonly listed: boolean;
  readonly dockOpen: boolean;
  readonly dockWidth: number;
  /**
   * The edge the panel is on: the end, or the start when design mode floats it away from the element.
   */
  readonly dockSide: "end" | "start";
  readonly views: readonly FeedbackView[];
  readonly filter: InboxFilter;
  readonly openId: string | null;
  readonly picking: boolean;
  /**
   * True while the next pick opens the design view (ADR-0639).
   */
  readonly designing: boolean;
  readonly online: boolean;
  readonly waiting: number;
  readonly note: NoteState | null;
  readonly handleVisible: boolean;
  /**
   * How long a surface stays drawn for its exit, in milliseconds; 0 under reduced motion.
   */
  readonly exitMs: number;
  readonly composerText: string;
  readonly composerFocus: number;
  readonly popoverFocus: number;
  readonly popover: PopoverState | null;
  readonly box: BoxState | null;
  /**
   * The design view of the panel, or null while design mode is closed.
   */
  readonly design: DesignViewState | null;
  /**
   * The ring and name tag of the picked element, or null while there is none.
   */
  readonly designMark: DesignMark | null;
  /**
   * What the open dock leaves of the window; the comment box and the name tag stay inside it.
   */
  readonly area: { readonly width: number; readonly height: number; readonly left?: number };
}

/**
 * What the views call.
 */
export interface OverlayActions extends InboxActions, ThreadActions {
  readonly toggleDock: () => void;
  readonly reload: () => void;
  readonly dismissNote: () => void;
  readonly sendBox: (text: string) => Promise<boolean>;
  readonly draftBox: (text: string) => void;
  readonly cancelBox: () => void;
  readonly designView: DesignActions;
}

/**
 * The state of the views, read by React as an external store, so a push from the controller draws
 * once and no part draws when nothing it reads changed.
 */
export class ViewStore {
  #state: OverlayViewState;
  readonly #listeners = new Set<() => void>();

  constructor(state: OverlayViewState) {
    this.#state = state;
  }

  get state(): OverlayViewState {
    return this.#state;
  }

  /**
   * Replaces some of the state and tells every reader.
   */
  set(change: Partial<OverlayViewState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  readonly subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly snapshot = (): OverlayViewState => this.#state;
}

/**
 * The calm note: a kit notice, with a Reload when a fix is waiting.
 */
function NoteView(
  props: { readonly note: NoteState; readonly actions: OverlayActions },
): ReactNode {
  const { note, actions } = props;
  return (
    <div className="note-slot">
      <Nui.Notice
        tone={note.reload ? "info" : "warning"}
        icon
        {...(note.reload ? { action: "Reload now", onAction: actions.reload } : {})}
      >
        {note.text}
      </Nui.Notice>
    </div>
  );
}

/**
 * The dock's width as the custom property the sheet reads.
 */
function dockStyle(width: number): CSSProperties & { readonly "--dock-width": string } {
  return { "--dock-width": `${width}px` };
}

/**
 * The card's place and where its caret points, as the sheet reads them.
 */
function popoverStyle(
  shown: PopoverState,
): CSSProperties & { readonly "--caret": string } {
  return { left: `${shown.left}px`, top: `${shown.top}px`, "--caret": `${shown.caret}px` };
}

/**
 * The docked panel: the inbox, or the open thread, at the window's end edge.
 */
function Dock(
  props: { readonly state: OverlayViewState; readonly actions: OverlayActions },
): ReactNode {
  const { state, actions } = props;
  const presence = usePresence(state.dockOpen, state.exitMs);
  if (!presence.mounted || !state.listed) return null;
  const open = state.openId === null
    ? undefined
    : state.views.find((view) => view.id === state.openId);
  return (
    <aside
      className="dock"
      data-closing={presence.closing ? "true" : "false"}
      data-side={state.dockSide}
      aria-label="Feedback"
      style={dockStyle(state.dockWidth)}
    >
      <div
        className="resizer"
        data-resizer=""
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the feedback panel"
        aria-valuemin={DOCK_WIDTH.min}
        aria-valuemax={DOCK_WIDTH.max}
        aria-valuenow={state.dockWidth}
        tabIndex={0}
      />
      {state.note === null ? null : <NoteView note={state.note} actions={actions} />}
      <div className="surface" key={state.design === null ? open?.id ?? "inbox" : "design"}>
        {state.design !== null
          ? <DesignPanel state={state.design} actions={actions.designView} />
          : open === undefined
          ? (
            <Inbox
              views={state.views}
              filter={state.filter}
              picking={state.picking}
              designing={state.designing}
              online={state.online}
              waiting={state.waiting}
              initialText={state.composerText}
              focusToken={state.composerFocus}
              inbox={actions}
              thread={actions}
            />
          )
          : (
            <ThreadView
              view={open}
              mode="dock"
              actions={actions}
              initialText={state.composerText}
              focusToken={state.composerFocus}
            />
          )}
      </div>
    </aside>
  );
}

/**
 * What a floating card shows: the list of a group's threads, or one thread. A group's pin opens the
 * list of its threads; pressing a row there opens that thread in the same card, with a way back.
 */
function CardBody(
  props: {
    readonly shown: PopoverState;
    readonly state: OverlayViewState;
    readonly actions: OverlayActions;
  },
): ReactNode {
  const { shown, state, actions } = props;
  const [chosen, setChosen] = useState<string | null>(null);
  const listed = shown.members !== null && shown.members[0] === shown.id;
  const id = listed ? chosen : shown.id;
  const view = id === null ? undefined : state.views.find((item) => item.id === id);
  if (listed && view === undefined && shown.members !== null) {
    return (
      <GroupList
        views={state.views}
        members={shown.members}
        focusToken={state.popoverFocus}
        onOpen={setChosen}
      />
    );
  }
  if (view === undefined) return null;
  return (
    <>
      {listed
        ? (
          <div className="group-back">
            <Nui.Button variant="ghost" size="sm" icon="arrow-left" onClick={() => setChosen(null)}>
              Back to the threads
            </Nui.Button>
          </div>
        )
        : null}
      <ThreadView
        key={view.id}
        view={view}
        mode="card"
        actions={actions}
        initialText=""
        focusToken={state.popoverFocus}
        missing={shown.missing}
      />
    </>
  );
}

/**
 * The floating card beside a pin. It keeps its last content while it leaves.
 */
function Popover(
  props: { readonly state: OverlayViewState; readonly actions: OverlayActions },
): ReactNode {
  const { state, actions } = props;
  const presence = usePresence(state.popover !== null, state.exitMs);
  const last = useRef<PopoverState | null>(null);
  if (state.popover !== null) last.current = state.popover;
  const shown = state.popover ?? last.current;
  if (!presence.mounted || shown === null) return null;
  if (!state.views.some((item) => item.id === shown.id)) return null;
  return (
    <section
      className="popover"
      role="dialog"
      aria-label={shown.members !== null && shown.members[0] === shown.id ? "Threads" : "Thread"}
      data-side={shown.side}
      data-closing={presence.closing ? "true" : "false"}
      style={popoverStyle(shown)}
    >
      <CardBody key={shown.id} shown={shown} state={state} actions={actions} />
    </section>
  );
}

/**
 * The comment box a pick opens beside the element.
 */
function CommentBox(
  props: { readonly state: OverlayViewState; readonly actions: OverlayActions },
): ReactNode {
  const { actions } = props;
  const presence = usePresence(props.state.box !== null, props.state.exitMs);
  const last = useRef<OverlayViewState["box"]>(null);
  if (props.state.box !== null) last.current = props.state.box;
  // The box keeps its last words while it leaves.
  const box = props.state.box ?? last.current;
  if (!presence.mounted || box === null) return null;
  return (
    <section
      className="box"
      data-closing={presence.closing ? "true" : "false"}
      role="dialog"
      aria-label="Comment on this element"
      style={{ left: `${box.left}px`, top: `${box.top}px` }}
      key={box.id}
    >
      <AboutWords className="about" label={box.about} detail={box.detail} />
      <Composer
        label="Send"
        placeholder="What should change here?"
        initialText={box.text}
        focusToken={box.id}
        rows={3}
        hint="Enter sends, Shift+Enter adds a line, Esc cancels"
        lastWords={() => null}
        onSend={actions.sendBox}
        onDraft={actions.draftBox}
        onLeave={actions.cancelBox}
        extra={
          <IconAction icon="x" label="Cancel" kbd="Esc" onPress={actions.cancelBox} side="top" />
        }
      />
    </section>
  );
}

/**
 * The floating handle, drawn only where the page has no title bar slot to put the inbox button in.
 */
function Handle(
  props: { readonly state: OverlayViewState; readonly actions: OverlayActions },
): ReactNode {
  const { state, actions } = props;
  if (!state.handleVisible) return null;
  return (
    <div className="handle">
      <Nui.Button
        variant="outline"
        icon="messages-square"
        kbd="Alt Shift P"
        open={state.picking}
        onClick={actions.toggleDock}
      >
        {state.picking ? "Picking, Esc to stop" : "Feedback"}
      </Nui.Button>
      {state.waiting > 0
        ? <Nui.Badge tone="info" size="sm">{String(state.waiting)}</Nui.Badge>
        : null}
    </div>
  );
}

/**
 * Every surface the views draw.
 */
function OverlayViews(
  props: { readonly store: ViewStore; readonly actions: OverlayActions },
): ReactNode {
  const state = useSyncExternalStore(props.store.subscribe, props.store.snapshot);
  return (
    <>
      <Dock state={state} actions={props.actions} />
      <Popover state={state} actions={props.actions} />
      <CommentBox state={state} actions={props.actions} />
      <DesignMarker mark={state.designMark} area={state.area} exitMs={state.exitMs} />
      {state.dockOpen || state.note === null ? null : (
        <div className="note-float">
          <NoteView note={state.note} actions={props.actions} />
        </div>
      )}
      <Handle state={state} actions={props.actions} />
    </>
  );
}

/**
 * Draws the views into `container` and answers a function that takes them away.
 */
export function mountViews(
  container: HTMLElement,
  store: ViewStore,
  actions: OverlayActions,
): () => void {
  const root: Root = createRoot(container);
  root.render(<OverlayViews store={store} actions={actions} />);
  return () => root.unmount();
}
