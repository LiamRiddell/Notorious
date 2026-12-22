/**
 * @module
 * What the core tells the page while the built-in agent's run works (agent chat step 8, ADR-0538,
 * docs/features/agent-chat.md section 14.3). The stream worker's reports (the model's words, a step
 * beginning, a step ending) arrive here already read and cleaned (`readTurnReport`); this turns them
 * into the events of the topic `run/<id>`, numbered, in order and at a pace the page can follow.
 *
 * The words come in as small pieces, as many as the model sends; they are gathered and sent as one
 * event every `TEXT_BATCH_MS`, or at once when a step begins or the run ends, so the page is not
 * sent an event per token and a step never overtakes the words before it. A step the model began
 * and the run did not end (a call held for an approval when the person pressed Stop) is closed when
 * the run ends, before the end event, so the page never has a step open at the end of a turn.
 *
 * ```mermaid
 * flowchart LR
 *   REPORT["Turn report: words, step.start, step.end"] --> GATHER["Gather words"]
 *   GATHER -->|"every 50 ms, or before a step and the end"| TEXT["run.text"]
 *   REPORT -->|"a new call id, at most 200"| START["run.step.start"]
 *   TOOL["The call's tool and arguments"] -->|"once, while the step is open"| TOUCH["run.step.touch"]
 *   REPORT -->|"an open call id"| END["run.step.end"]
 *   FINISH["The turn ended"] --> CLOSE["run.step.end closed, for each open step"]
 *   CLOSE --> RUNEND["run.end"]
 * ```
 */
import { MAX_AGENT_ANSWER } from "@notorious/protocol";
import {
  MAX_RUN_STEPS,
  MAX_RUN_TEXT,
  RUN_ID_PATTERN,
  RUN_NOTES,
  RUN_PROGRESS_VERSION,
} from "@notorious/protocol/runProgress";
import type { ApprovalStatus } from "./runApprovals.ts";
import type { StepDetail } from "./stepDetail.ts";
import type { TurnReport } from "./turnSourcePort.ts";

/**
 * How long gathered words wait before they are sent as one event, in milliseconds: about three
 * frames, so a page that draws once a frame is sent a few events a second, not one per token.
 */
export const TEXT_BATCH_MS = 50;

/**
 * One event of a run's topic, before it is numbered into a subscription: its name and its data.
 */
export interface RunEventOut {
  readonly name:
    | "run.text"
    | "run.step.start"
    | "run.step.touch"
    | "run.step.end"
    | "run.approval"
    | "run.note"
    | "run.end";
  readonly data: Readonly<Record<string, unknown>>;
}

/**
 * An agent run's progress event as the core holds it before the page bridge routes it to the topic
 * `run/<run>`; `AppEvent` includes it.
 */
export interface RunProgressEvent {
  readonly type: "run.event";
  readonly run: string;
  /**
   * The window that asked for the run: only its page is sent the run's events.
   */
  readonly window: string;
  readonly event: RunEventOut;
}

/**
 * Where a run's events go.
 */
export type RunEmit = (event: RunEventOut) => void;

/**
 * The turn's end, as `run.end` says it.
 */
type Ending = Extract<TurnReport, { kind: "ended" }>;

/**
 * The run id a command's input names, as a field to spread into a question: none when the input
 * names none or one that is not an id (a run that is not followed is still run).
 */
export function runOf(value: unknown): { readonly run?: string } {
  return typeof value === "string" && RUN_ID_PATTERN.test(value) ? { run: value } : {};
}

/**
 * Cuts `words` into pieces of at most `limit` characters, never between the two halves of one
 * character.
 */
export function pieces(words: string, limit: number = MAX_RUN_TEXT): readonly string[] {
  const out: string[] = [];
  let start = 0;
  while (start < words.length) {
    let end = Math.min(words.length, start + limit);
    const last = words.charCodeAt(end - 1);
    // A high surrogate at the cut belongs with the low one after it.
    if (end < words.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    out.push(words.slice(start, end));
    start = end;
  }
  return out;
}

/**
 * One run's progress: the events it tells the page, in order, from the turn's reports.
 */
export class RunProgress {
  readonly #run: string;
  readonly #emit: RunEmit;
  readonly #open = new Set<string>();
  readonly #seen = new Set<string>();
  readonly #touched = new Set<string>();
  #gathered = "";
  #sent = 0;
  #at = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #ended = false;

  constructor(run: string, emit: RunEmit) {
    this.#run = run;
    this.#emit = emit;
  }

  /**
   * Whether the run's end was told; nothing is told after it.
   */
  get ended(): boolean {
    return this.#ended;
  }

  /**
   * Tells the page what the model did: the event of a turn report. Anything but its words, a step
   * and a note is not the page's to hear.
   */
  hear(event: Extract<TurnReport, { kind: "event" }>["event"]): void {
    if (this.#ended) return;
    if (event.type === "text") this.#words(event.text);
    else if (event.type === "step.start") this.#stepStart(event);
    else if (event.type === "step.end") this.#stepEnd(event);
    else if (event.type === "waiting") this.#note("waiting");
    else if (event.type === "notice") this.#note(event.notice);
  }

  /**
   * Tells the page what an open step is about, once: the tool, the blocks it names and a label. A
   * step that is not open (never begun, ended, or told already) is not told.
   */
  touch(callId: string, detail: StepDetail): void {
    if (this.#ended || !this.#open.has(callId) || this.#touched.has(callId)) return;
    this.#touched.add(callId);
    this.#flush();
    this.#out("run.step.touch", { step: callId, ...detail });
  }

  /**
   * Whether the page was told the step `callId` began and it has not ended: the only ids a card may
   * list.
   */
  knows(callId: string): boolean {
    return this.#open.has(callId);
  }

  /**
   * Tells the page the state of the run's approval card (ADR-0541): the request, where it is and
   * the call ids held for the person. Told whole each time, and not after the run's end.
   */
  approval(request: string, status: ApprovalStatus, steps: readonly string[]): void {
    if (this.#ended) return;
    this.#flush();
    this.#out("run.approval", { request, status, steps: [...steps] });
  }

  /**
   * Ends the run: the words still gathered are sent, every step still open is closed, and the end is
   * told once. Called again it does nothing, so every path out of a run may call it.
   */
  finish(ending: Pick<Ending, "outcome" | "code">): void {
    if (this.#ended) return;
    this.#flush();
    for (const step of this.#open) {
      this.#out("run.step.end", {
        step,
        outcome: "closed",
        sentence: "",
      });
    }
    this.#open.clear();
    this.#ended = true;
    this.#out("run.end", { outcome: ending.outcome, code: ending.code });
  }

  /**
   * Gathers the model's words, as far as the answer's limit, and sends them at once when a whole
   * event's worth is waiting.
   */
  #words(text: string): void {
    const room = MAX_AGENT_ANSWER - this.#sent - this.#gathered.length;
    if (room <= 0 || text === "") return;
    this.#gathered += text.length > room ? text.slice(0, room) : text;
    if (this.#gathered.length >= MAX_RUN_TEXT) this.#flush();
    else this.#timer ??= setTimeout(() => this.#flush(), TEXT_BATCH_MS);
  }

  /**
   * Sends the gathered words, in events of at most `MAX_RUN_TEXT` characters.
   */
  #flush(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    const words = this.#gathered;
    this.#gathered = "";
    this.#sent += words.length;
    for (const piece of pieces(words)) this.#out("run.text", { text: piece });
  }

  /**
   * A step began. A call id seen before (the model repeating one) and a step past the limit are not
   * told, and the words before it are sent first.
   */
  #stepStart(event: { readonly callId: string; readonly name: string; readonly count: number }) {
    if (event.callId === "" || this.#seen.has(event.callId) || this.#seen.size >= MAX_RUN_STEPS) {
      return;
    }
    this.#flush();
    this.#seen.add(event.callId);
    this.#open.add(event.callId);
    this.#out("run.step.start", { step: event.callId, name: event.name, count: event.count });
  }

  /**
   * A step ended. One that is not open (never begun, or ended already) is not told.
   */
  #stepEnd(
    event: { readonly callId: string; readonly outcome: string; readonly sentence: string },
  ): void {
    if (!this.#open.delete(event.callId)) return;
    this.#flush();
    this.#out("run.step.end", {
      step: event.callId,
      outcome: event.outcome,
      sentence: event.sentence,
    });
  }

  /**
   * A calm note about the model, when it is one the page knows.
   */
  #note(note: string): void {
    if (RUN_NOTES.some((known) => known === note)) this.#out("run.note", { note });
  }

  /**
   * Numbers one event and hands it on.
   */
  #out(name: RunEventOut["name"], data: Readonly<Record<string, unknown>>): void {
    this.#at += 1;
    this.#emit({
      name,
      data: { run: this.#run, version: RUN_PROGRESS_VERSION, at: this.#at, ...data },
    });
  }
}
