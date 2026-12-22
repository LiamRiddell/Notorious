/**
 * @module
 * Typing a connector's label where it sits on its line (#67, ADR-0176). The drawn label becomes
 * its own editor (the scene's `editLabel`), so what is typed shows on the board at once and no
 * separate box opens. The edit ends with Enter, Escape, a press away, another edit, or closing,
 * and then sends one `board.connector.label` with the text as it stands: empty text removes the
 * label, or adds nothing for a new one, and text unchanged sends nothing. Shift+Enter adds a line
 * break. Text past MAX_LABEL_TEXT characters is cut where the typing stopped, with a message. A
 * label whose line or whose label someone else removed meanwhile is not sent, and the message
 * offers the text back to copy. The text sent is kept until the board takes it (keptSend.ts,
 * #1325): a board that cannot be reached gets it again every RETRY_MS, with "Not saved yet" and
 * Copy text, and a refusal (a lock, a line gone) says the board's words with Copy text. Opening
 * the same label while its text still waits opens it with that text. A board that closes mid-send
 * keeps sending, and undo waits for the label (`settled`). The editor is the connectors plugin's
 * (ADR-0397); which label opens, the caret and a label's drag are the board's own
 * (`editing/lineLabels.ts` in the app), and the board makes one of these for each open board
 * through `PagePlugin.lines.labelEdits`, opening nothing while the plugin is off.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Editing: double click a label or a line, Enter or Add text on a selected line
 *   Editing --> Idle: Enter, Escape, a press away, another edit (one board.connector.label)
 *   Editing --> Idle: the line or the label removed by someone else (the text offered back)
 *   Idle --> Idle: the board unreachable (sent again) or refusing (the text offered back)
 * ```
 */
import { failure } from "@notorious/app/plugin";
import { MAX_LABEL_TEXT } from "@notorious/model/blocks";
import {
  type CommandCall,
  KeptSend,
  KeptSends,
  type KeptSendWords,
  type LabelEditHost,
  type LabelEditor,
  type LabelEdits,
  type LabelLeave,
  pressLeaves,
  translate as translateCore,
} from "@notorious/app/plugin";
import { translate } from "./connectorsWords.ts";

/**
 * The message that says a label past the limit was cut.
 */
export function labelCut(): string {
  return translate("edit.labelCut", { max: MAX_LABEL_TEXT });
}

/**
 * The message for a label whose line someone else removed while it was typed.
 */
export function lineGone(): string {
  return translate("edit.lineGone");
}

/**
 * The message for a label someone else removed from its line while it was typed.
 */
export function labelGone(): string {
  return translate("edit.labelGone");
}

/**
 * What a label's kept send says (#1325): not saved yet, saved, and refused for a reason.
 */
export function labelWords(): KeptSendWords {
  return {
    waiting: translate("edit.labelNotSavedYet"),
    saved: translate("edit.labelSaved"),
    refused: (reason) => translate("edit.labelRefused", { reason }),
    copy: translateCore("edit.copyText"),
  };
}

/**
 * The key a label's kept send goes by: its line and its label.
 */
function labelKey(connector: string, label: string): string {
  return JSON.stringify([connector, label]);
}

/**
 * One label edit open on the board.
 */
interface Open {
  readonly connector: string;
  readonly label: string;
  readonly position: number;
  /**
   * The text the label opened with on the board, or null when it opened with text an earlier
   * change still held: that change may yet land, so whatever the edit ends with is sent.
   */
  readonly opened: string | null;
  readonly isNew: boolean;
  readonly editor: LabelEditor;
  readonly stop: () => void;
}

/**
 * The one label edit of a board, at most one open at a time.
 */
export class LabelEditController implements LabelEdits {
  readonly #host: LabelEditHost;
  readonly #kept = new KeptSends();
  #open: Open | null = null;

  constructor(host: LabelEditHost) {
    this.#host = host;
  }

  /**
   * Whether a label is being typed.
   */
  get editing(): boolean {
    return this.#open !== null;
  }

  /**
   * Opens label `label` of connector `connector` for typing where it sits, or a new label at
   * `position` when it is null, with the caret nearest `at`. False when the line is not drawn.
   */
  enter(
    connector: string,
    label: string | null,
    position: number,
    at: { readonly x: number; readonly y: number } | null = null,
  ): boolean {
    this.leave("switch");
    this.#host.leaveBlockEdit();
    const known = label === null
      ? undefined
      : this.#host.labels(connector)?.find((each) => each.id === label);
    const id = known?.id ?? this.#host.newLabelId();
    const editor = this.#host.open(connector, known?.id ?? null, position);
    if (editor === null) return false;
    // Text the board has not taken yet is the person's latest: the edit goes on from it.
    const kept = this.#kept.take(labelKey(connector, id));
    if (kept !== null) editor.textContent = kept;
    const stop = this.#listen(editor);
    this.#open = {
      connector,
      label: id,
      position,
      opened: kept === null ? known?.text ?? "" : null,
      isNew: known === undefined,
      editor,
      stop,
    };
    editor.focus({ preventScroll: true });
    this.#host.caret(editor, at);
    return true;
  }

  /**
   * Ends the open edit, sending its text unless the line is gone.
   */
  leave(reason: LabelLeave): void {
    const open = this.#open;
    if (open === null) return;
    this.#open = null;
    open.stop();
    const text = open.editor.textContent ?? "";
    this.#host.close();
    if (reason !== "switch" && reason !== "close") this.#host.focusBoard();
    this.#send(open, text);
  }

  /**
   * A change arrived, so the board can be reached: kept labels waiting for it go now, and an
   * edit whose line or label someone else removed ends, its text offered back.
   */
  patched(): void {
    this.#kept.retryNow();
    const open = this.#open;
    if (open === null || this.#gone(open) === null) return;
    this.leave("removed");
  }

  /**
   * Resolves once every label an edit ended with is taken, refused or taken back.
   */
  async settled(): Promise<void> {
    await this.#kept.settled();
  }

  /**
   * What of an edit's label is no longer on the board: its line, the label itself (an existing
   * one someone removed), or null when both are there.
   */
  #gone(open: Open): "line" | "label" | null {
    const labels = this.#host.labels(open.connector);
    if (labels === undefined) return "line";
    if (!open.isNew && !labels.some((each) => each.id === open.label)) return "label";
    return null;
  }

  /**
   * Sends the text an edit ended with as one `board.connector.label`, kept until the board takes
   * it, or nothing when it is unchanged or a new label left empty. A line or label gone is not
   * sent: the text is offered back.
   */
  #send(open: Open, text: string): void {
    const cut = cutLabel(text);
    const gone = this.#gone(open);
    if (gone !== null) {
      if (cut.trim() !== "") {
        this.#host.say(failure(gone === "line" ? lineGone() : labelGone()), {
          label: translateCore("edit.copyText"),
          run: () => this.#host.copy(cut),
        });
      }
      return;
    }
    const empty = cut.trim() === "";
    if (cut === open.opened || (open.isNew && empty)) return;
    const input = {
      id: open.connector,
      label: open.label,
      text: empty ? "" : cut,
      ...(open.isNew ? { position: open.position } : {}),
    };
    const calls: CommandCall[] = [{ command: "board.connector.label", input }];
    const send = new KeptSend(this.#host, calls, input.text, labelWords());
    this.#kept.keep(labelKey(open.connector, open.label), send);
  }

  /**
   * Listens to the editor's keys and typing; answers the stop.
   */
  #listen(editor: LabelEditor): () => void {
    const keys = (event: Event) => this.#key(event);
    const typed = () => this.#typed(editor);
    const blurred = () => {
      // Focus moving out of the editor is a press away, unless the edit already ended.
      if (this.#open?.editor === editor) this.leave("press-away");
    };
    // A press anywhere but the editor ends the edit, as a click away ends every edit; the
    // buttons that only move the view leave it open.
    const pressed = (event: Event) => {
      const target = event.target;
      const inside = typeof Node !== "undefined" && target instanceof Node &&
        editor.contains(target);
      if (!inside && pressLeaves(event) && this.#open?.editor === editor) {
        this.leave("press-away");
      }
    };
    editor.addEventListener("keydown", keys);
    editor.addEventListener("input", typed);
    editor.addEventListener("blur", blurred);
    globalThis.document?.addEventListener("pointerdown", pressed, true);
    return () => {
      editor.removeEventListener("keydown", keys);
      editor.removeEventListener("input", typed);
      editor.removeEventListener("blur", blurred);
      globalThis.document?.removeEventListener("pointerdown", pressed, true);
    };
  }

  /**
   * Enter and Escape end the edit, keeping the text; Shift+Enter adds a line, as the browser
   * does; every key stays with the editor, never the board's shortcuts.
   */
  #key(event: Event): void {
    const key = Reflect.get(event, "key");
    const shift = Reflect.get(event, "shiftKey") === true;
    event.stopPropagation();
    if (key === "Enter" && !shift) {
      event.preventDefault();
      this.leave("enter");
    } else if (key === "Escape") {
      event.preventDefault();
      this.leave("escape");
    }
  }

  /**
   * Text typed past the limit is cut where it stands, with a message.
   */
  #typed(editor: LabelEditor): void {
    const text = editor.textContent ?? "";
    if (text.length <= MAX_LABEL_TEXT) return;
    editor.textContent = cutLabel(text);
    this.#host.caret(editor, null);
    this.#host.say(labelCut());
  }
}

/**
 * Label text cut to MAX_LABEL_TEXT characters, never between the two halves of a character.
 */
export function cutLabel(text: string): string {
  if (text.length <= MAX_LABEL_TEXT) return text;
  const cut = text.slice(0, MAX_LABEL_TEXT);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
