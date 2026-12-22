/**
 * @module
 * What the window holds of the chat (agent chat step 4): its shape (`chatShape.ts`), the docked
 * column's width, the draft in the composer, and the transition that is running. One store per
 * window, read by the layer, the title bar's button, the shape commands and the keys, so each asks
 * the same machine and sees the same answer. A transition requested while another runs ends the
 * running one at its end state in the same turn, then starts the new one (section 3.1); the layer
 * says how a running transition is ended by handing in `onHurry`.
 *
 * The store knows no DOM and draws nothing. It keeps what the window has in memory only: the shape
 * per screen kind and the docked width are kept across restarts in a later step, which needs the
 * core's device state to name them.
 *
 * ```mermaid
 * flowchart LR
 *   KEYS["Keys, button, pills"] -->|"runChatCommand"| STORE["ChatStore.apply"]
 *   COMMANDS["app.chat.*"] --> KEYS
 *   STORE -->|"hurry"| RUNNING["The running transition ends"]
 *   STORE -->|"reduceShape"| MACHINE["chatShape.ts"]
 *   STORE -->|"snapshot, change"| LAYER["ChatLayer"]
 * ```
 */
import { SIZE } from "@notorious/ui";
import type { ContextChipData } from "./chatContext.ts";
import { type CoreRoute, LiveStore } from "./chatLive.ts";
import { liveText } from "./chatStream.ts";
import {
  beginTurn,
  type ChatSession,
  EMPTY_SESSION,
  endTurn,
  requestStop,
  type SendRefusal,
  type SummaryState,
  type TurnOutcome,
  withSummary,
} from "./chatSession.ts";
import {
  type ChangeSaid,
  type ContextChange,
  type ContextState,
  INITIAL_CONTEXT,
} from "./chatContextState.ts";
import {
  type ChatScreen,
  type ChatShape,
  INITIAL_SHAPE_STATE,
  reduceShape,
  type ShapeEvent,
  type ShapeFocus,
  type ShapeOutcome,
  type ShapeState,
} from "./chatShape.ts";

/**
 * The narrowest the docked column is dragged to: the comments panel's width.
 */
export const DOCK_WIDTH_MIN: number = SIZE["comments-panel-width"];

/**
 * The widest the docked column is dragged to: the board's widest side panel.
 */
export const DOCK_WIDTH_MAX: number = SIZE["inspector-width-max"];

/**
 * The docked column's width before a person drags it: the inspector's.
 */
export const DOCK_WIDTH_DEFAULT: number = SIZE["inspector-width"];

/**
 * The longest draft the store keeps, in characters, so a pasted wall of text cannot fill memory;
 * the composer's own limit (step 5) is shorter.
 */
export const MAX_DRAFT_LENGTH = 20_000;

/**
 * A shape change: which request number it was, and between which shapes, so the layer runs the
 * transition for exactly the change it was handed once.
 */
export interface ShapeChange {
  readonly id: number;
  readonly from: ChatShape;
  readonly to: ChatShape;
}

/**
 * A request to move the keyboard: which request number it was and where the keyboard goes, so the
 * layer moves it once per request, whether or not the shape changed with it.
 */
export interface FocusRequest {
  readonly id: number;
  readonly to: Exclude<ShapeFocus, "none">;
}

/**
 * Whether the agent's changing calls wait for the person (ask before edits, ADR-0541): the device's
 * default, on until the person turns it off, and the chat's own, which Allow for this chat sets.
 * The agent asks only while both are on.
 */
export interface AskState {
  readonly device: boolean;
  readonly chatOff: boolean;
}

/**
 * What the layer, the button and the keys read.
 */
export interface ChatSnapshot {
  /**
   * Whether the agent asks before it edits.
   */
  readonly ask: AskState;
  readonly shape: ShapeState;
  /**
   * The docked column's width in pixels, always within `DOCK_WIDTH_MIN` and `DOCK_WIDTH_MAX`.
   */
  readonly width: number;
  /**
   * What the person has typed and not sent.
   */
  readonly draft: string;
  /**
   * The conversation: its lines and the turn that is running (`chatSession.ts`).
   */
  readonly session: ChatSession;
  /**
   * Why the last send was refused, said in the composer's note until the next change of the draft
   * or the next send, or null.
   */
  readonly note: SendRefusal | null;
  /**
   * What the person chose about the context: following, removed chips and pinned items.
   */
  readonly context: ContextState;
  /**
   * The latest change to the context for the live region, or null before any.
   */
  readonly contextSaid: { readonly id: number; readonly said: ChangeSaid } | null;
  /**
   * The latest shape change, or null before any.
   */
  readonly change: ShapeChange | null;
  /**
   * The latest request to move the keyboard, or null before any.
   */
  readonly focus: FocusRequest | null;
}

/**
 * Ask before edits as a window starts: on for the device and for the chat.
 */
const INITIAL_ASK: AskState = Object.freeze({ device: true, chatOff: false });

/**
 * A new chat's id: the core keeps Allow for this chat under it, and it holds no word of the chat.
 */
export function newChatId(): string {
  return crypto.randomUUID();
}

/**
 * The width kept within the column's range; a number that is not finite is the default.
 */
export function clampedWidth(width: number): number {
  if (!Number.isFinite(width)) return DOCK_WIDTH_DEFAULT;
  return Math.min(DOCK_WIDTH_MAX, Math.max(DOCK_WIDTH_MIN, Math.round(width)));
}

/**
 * The chat's state for one window.
 */
export class ChatStore {
  #snapshot: ChatSnapshot = Object.freeze({
    ask: INITIAL_ASK,
    shape: INITIAL_SHAPE_STATE,
    width: DOCK_WIDTH_DEFAULT,
    draft: "",
    session: EMPTY_SESSION,
    note: null,
    context: INITIAL_CONTEXT,
    contextSaid: null,
    change: null,
    focus: null,
  });
  readonly #listeners = new Set<() => void>();
  /**
   * The reply being written while a turn runs: its own small store, so the words that arrive do not
   * make the transcript draw again (ADR-0538).
   */
  readonly live: LiveStore = new LiveStore();
  #hurry: (() => void) | null = null;
  #changes = 0;
  #requests = 0;
  #said = 0;
  #generation = 0;
  #returnFocus: HTMLElement | null = null;
  #core: (() => CoreRoute | null) | null = null;
  #chat: string = newChatId();

  /**
   * The id this window's chat is known by to the core, which a run carries so Allow for this chat
   * holds for its later turns. A chat forgotten (`reset`) is a new one.
   */
  get chat(): string {
    return this.#chat;
  }

  /**
   * Whether the agent's changing calls wait for the person now.
   */
  askNow(): boolean {
    const { ask } = this.#snapshot;
    return ask.device && !ask.chatOff;
  }

  /**
   * Turns asking on or off for this chat (`chat`) or as the device's default. Turning the chat's on
   * is the way back from Allow for this chat; it takes effect from the next turn.
   */
  setAsk(scope: "chat" | "device", on: boolean): void {
    const { ask } = this.#snapshot;
    const next: AskState = scope === "chat" ? { ...ask, chatOff: !on } : { ...ask, device: on };
    if (next.device !== ask.device || next.chatOff !== ask.chatOff) {
      this.#publish({ ...this.#snapshot, ask: next });
    }
  }

  /**
   * Sets where the turn summary on line `line` stands (undoing, undone, ...). A line that holds no
   * summary changes nothing.
   */
  setSummary(line: number, summary: SummaryState): void {
    const session = withSummary(this.#snapshot.session, line, summary);
    if (session !== this.#snapshot.session) this.#publish({ ...this.#snapshot, session });
  }

  /**
   * The state now. The same object until something changes, so a store hook compares by identity.
   */
  readonly snapshot = (): ChatSnapshot => this.#snapshot;

  /**
   * Calls `listener` after every change; answers the function that stops it.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /**
   * Says how the layer ends the transition that is running, at its end state and at once; null
   * when it has none. Answers the function that takes it back, which only removes this one.
   */
  onHurry(hurry: () => void): () => void {
    this.#hurry = hurry;
    return () => {
      if (this.#hurry === hurry) this.#hurry = null;
    };
  }

  /**
   * Where a send reaches the core when the board on screen gives no way to (a story or a test
   * standing in for the core); null puts the board's own back. The window never sets it.
   */
  get core(): (() => CoreRoute | null) | null {
    return this.#core;
  }

  /**
   * Sets where a send reaches the core, or null for the board's own.
   */
  useCore(core: (() => CoreRoute | null) | null): void {
    this.#core = core;
  }

  /**
   * How many times the chat was forgotten (`reset`), so a timer that waited on a turn of an earlier
   * chat can tell it is not the turn it waited for: turn numbers start again from 1.
   */
  get generation(): number {
    return this.#generation;
  }

  /**
   * Where the keyboard was when the chat took it, which collapsing gives it back to.
   */
  get returnFocus(): HTMLElement | null {
    return this.#returnFocus;
  }

  /**
   * Remembers where the keyboard is now, unless it is in the chat already.
   */
  rememberFocus(element: HTMLElement | null): void {
    this.#returnFocus = element;
  }

  /**
   * Applies `event` to the machine. A change in shape first ends the running transition, so the
   * new one starts from where the old one was going. Answers what the request came to.
   */
  apply(event: ShapeEvent): ShapeOutcome {
    const outcome = reduceShape(this.#snapshot.shape, event);
    if (outcome.changed) this.#hurry?.();
    const before = this.#snapshot;
    const next: ChatSnapshot = {
      ...before,
      shape: outcome.state,
      change: outcome.changed
        ? { id: ++this.#changes, from: before.shape.shape, to: outcome.state.shape }
        : before.change,
      focus: outcome.focus === "none" ? before.focus : { id: ++this.#requests, to: outcome.focus },
    };
    if (
      next.shape !== before.shape || next.change !== before.change || next.focus !== before.focus
    ) {
      this.#publish(next);
    }
    return outcome;
  }

  /**
   * Tells the machine which kind of screen is on show.
   */
  setScreen(screen: ChatScreen): ShapeOutcome {
    return this.apply({ kind: "screen", screen });
  }

  /**
   * Tells the machine whether the window is narrower than `bp-narrow`.
   */
  setNarrow(narrow: boolean): ShapeOutcome {
    return this.apply({ kind: "narrow", narrow });
  }

  /**
   * Tells the machine whether the board hides its chrome.
   */
  setHidden(hidden: boolean): ShapeOutcome {
    return this.apply({ kind: "hidden", hidden });
  }

  /**
   * Sets the docked column's width, kept within its range. Answers the width kept.
   */
  setWidth(width: number): number {
    const kept = clampedWidth(width);
    if (kept !== this.#snapshot.width) this.#publish({ ...this.#snapshot, width: kept });
    return kept;
  }

  /**
   * Gives the column its default width again.
   */
  resetWidth(): number {
    return this.setWidth(DOCK_WIDTH_DEFAULT);
  }

  /**
   * Keeps the draft, cut to `MAX_DRAFT_LENGTH` characters.
   */
  setDraft(draft: string): void {
    const kept = draft.length > MAX_DRAFT_LENGTH ? draft.slice(0, MAX_DRAFT_LENGTH) : draft;
    // A note is about the draft it was said for, so a change of the draft takes it away.
    if (kept !== this.#snapshot.draft) {
      this.#publish({ ...this.#snapshot, draft: kept, note: null });
    }
  }

  /**
   * Says why the last send was refused, or takes the note away with null.
   */
  setNote(note: SendRefusal | null): void {
    if (note !== this.#snapshot.note) this.#publish({ ...this.#snapshot, note });
  }

  /**
   * Begins a turn with `text`, which the person sent with `chips` as context to `model`: the
   * person's line is added, the draft is cleared and the turn runs. Answers the turn's number, or
   * `busy` while another turn runs, which changes nothing: the draft is kept.
   */
  beginTurn(text: string, chips: readonly ContextChipData[], model: string): number | "busy" {
    const begun = beginTurn(this.#snapshot.session, text, chips, model);
    if (begun === "busy") return "busy";
    this.#publish({ ...this.#snapshot, session: begun.session, draft: "", note: null });
    return begun.turn;
  }

  /**
   * Puts back a conversation read from the vault (ADR-0670): its lines, under the chat id it had so
   * the next turn joins it. Only an empty chat takes one, so a person who has begun typing and
   * sending is never overwritten; answers whether it was taken.
   */
  restore(chat: string, session: ChatSession): boolean {
    const now = this.#snapshot.session;
    if (now.lines.length > 0 || now.turn !== null) return false;
    this.#chat = chat;
    this.#publish({ ...this.#snapshot, session });
    return true;
  }

  /**
   * Whether New chat is available: the chat has something said and no turn is running.
   */
  canStartAgain(): boolean {
    const { session } = this.#snapshot;
    return session.lines.length > 0 && session.turn === null;
  }

  /**
   * Starts the conversation again (New chat, ADR-0670): the transcript is emptied, the chat takes a
   * new id (so Allow for this chat ends, and the core's memory of the old one can be let go of) and
   * the keyboard goes to the composer. The draft and what the person chose about the context stay.
   * Answers the id of the chat left behind, or null when New chat is not available (nothing said, or
   * a turn running), which changes nothing.
   */
  startAgain(): string | null {
    if (!this.canStartAgain()) return null;
    const left = this.#chat;
    // A turn number is used again from 1, so a timer that waited on an earlier turn must not find it.
    this.#generation += 1;
    this.live.set(null);
    this.#chat = newChatId();
    const before = this.#snapshot;
    this.#publish({
      ...before,
      session: EMPTY_SESSION,
      note: null,
      ask: { ...before.ask, chatOff: false },
      focus: { id: ++this.#requests, to: "composer" },
    });
    return left;
  }

  /**
   * Marks the running turn as stopping. Answers whether Stop was taken.
   */
  requestStop(): boolean {
    const stopped = requestStop(this.#snapshot.session);
    if (stopped.taken) this.#publish({ ...this.#snapshot, session: stopped.session });
    return stopped.taken;
  }

  /**
   * Ends turn `id` with `outcome`; the answer of a turn that is not the running one changes
   * nothing.
   */
  endTurn(id: number, outcome: TurnOutcome): void {
    // The steps the run told of go with the reply's line, and the words with a stopped or failed
    // turn's notice; the streamed words are replaced by the reply when there is one.
    const live = this.live.snapshot();
    const steps = outcome.steps ?? live?.steps;
    const streamed = outcome.streamed ?? (live === null ? undefined : liveText(live));
    const approval = outcome.approval ?? live?.approval ?? undefined;
    const session = endTurn(this.#snapshot.session, id, {
      ...outcome,
      ...(steps === undefined ? {} : { steps }),
      ...(streamed === undefined ? {} : { streamed }),
      ...(approval === undefined ? {} : { approval }),
    });
    if (session === this.#snapshot.session) return;
    this.live.set(null);
    this.#publish({ ...this.#snapshot, session });
  }

  /**
   * Makes one change to the context, which `make` computes from the state now. A refusal leaves the
   * state as it was and is answered for the caller to name; a change is published once.
   */
  changeContext(make: (state: ContextState) => ContextChange): ContextChange {
    const before = this.#snapshot;
    const result = make(before.context);
    if (result.ok) {
      this.#publish({
        ...before,
        context: result.state,
        contextSaid: { id: ++this.#said, said: result.said },
      });
    }
    return result;
  }

  /**
   * Forgets everything, as a window does when the plugin is turned off: nothing is drawn, the
   * draft and the width go, and the running transition is ended.
   */
  reset(): void {
    this.#generation += 1;
    this.#hurry?.();
    this.live.set(null);
    this.#core = null;
    this.#returnFocus = null;
    this.#chat = newChatId();
    this.#publish({
      ask: INITIAL_ASK,
      shape: INITIAL_SHAPE_STATE,
      width: DOCK_WIDTH_DEFAULT,
      draft: "",
      session: EMPTY_SESSION,
      note: null,
      context: INITIAL_CONTEXT,
      contextSaid: null,
      change: null,
      focus: null,
    });
  }

  /**
   * Keeps `next` and tells the listeners.
   */
  #publish(next: ChatSnapshot): void {
    this.#snapshot = Object.freeze(next);
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * The window's chat.
 */
export const chatStore: ChatStore = new ChatStore();
