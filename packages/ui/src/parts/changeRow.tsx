/**
 * @module
 * One thing that changed, as a row of a list (#4328): its name, who changed it, what they did and
 * when, with one Undo. It is the kit's `ListRow` with those facts all inside the row's own button,
 * so a screen reader reads one row, and with the reasons and states a change has:
 *
 * - Undo that cannot be used now stays in the keyboard's order and is described by the reason,
 *   which is also written on the row, so nobody has to hover to learn it (ADR-0578).
 * - A change that was put back says so in words beside an icon and has no Undo. When Undo had the
 *   keyboard as it left, the row takes it.
 * - A name, a writer's name or what they did, cut by the row, is said whole by the app's tooltip,
 *   for the pointer and the keyboard. When is never cut.
 *
 * The part knows nothing of boards or of history: every word, already translated, and every handler
 * is a prop. Arrow keys between rows belong to the list the rows are in.
 *
 * ```mermaid
 * flowchart LR
 *   REST["Undo"] -->|"busy"| BUSY["Undo, at work"] -->|"putBack"| BACK["Put back"]
 *   BUSY -->|"Undo had the keyboard"| ROW["The row's button has it"]
 *   REST -->|"unavailable"| WHY["Undo dimmed, the reason on the row"]
 * ```
 */
import {
  type FocusEvent,
  type ReactElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import type { ListRowProps, NuiTone } from "../kit/index.d.ts";
import { KIT } from "../kitLoaded.ts";

/**
 * Who changed something: a person, or an agent drawn with an icon in place of an initial.
 */
export interface ChangeWriter {
  readonly name: string;
  readonly tone?: NuiTone | undefined;
  /**
   * A kit icon name (`bot` for an agent).
   */
  readonly icon?: string | undefined;
}

/**
 * The one action of a change row or a writer line.
 */
export interface ChangeUndo {
  readonly label: string;
  readonly onClick: () => void;
  /**
   * The undo is under way: the button turns its spinner and takes no press.
   */
  readonly busy?: boolean | undefined;
  /**
   * Why it cannot be used now, in words. A blank reason is no reason, and leaves it usable.
   */
  readonly unavailable?: string | undefined;
}

/**
 * What a change row is given.
 */
export interface ChangeRowProps {
  /**
   * What changed, the row's name ("Book flights").
   */
  readonly name: string;
  readonly writer: ChangeWriter;
  /**
   * What was done ("Changed").
   */
  readonly did: string;
  /**
   * When, as it is read ("02:14").
   */
  readonly time: string;
  /**
   * The words for a change that was put back ("Put back"). While given, the row has no Undo.
   */
  readonly putBack?: string | undefined;
  readonly undo?: ChangeUndo | undefined;
  readonly selected?: boolean | undefined;
  /**
   * The row was chosen.
   */
  readonly onClick: () => void;
}

/**
 * The most characters a row's tooltip is given, the length the app's tooltip says whole.
 */
const LONGEST_ROW_TIP = 1_000;

/**
 * Why the row may cut a name, for the story checks.
 */
export const CUT_REASON = "the row's tooltip says it whole under the pointer or with the keyboard";

/**
 * Words of the row as they are drawn, and whether their box cuts them.
 */
export interface DrawnWords {
  readonly text: string;
  readonly cut: boolean;
}

/**
 * `text` when it holds a word, or nothing.
 */
export function wordsIn(text: string | undefined): string | undefined {
  return text === undefined || text.trim() === "" ? undefined : text;
}

/**
 * What the row's tooltip says: each of `words` its box cuts, whole, up to `LONGEST_ROW_TIP`
 * characters in all, or nothing when they are all there to read.
 */
export function cutWordsTip(words: readonly DrawnWords[]): string | undefined {
  const tip = words.filter(({ cut }) => cut).map(({ text }) => text).join(", ");
  if (tip.length <= LONGEST_ROW_TIP) return wordsIn(tip);
  // Never half of a character written as two units.
  return `${tip.slice(0, LONGEST_ROW_TIP - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/**
 * Whether an element's box cuts the words in it, at its side or under its last line.
 */
function isCut(element: HTMLElement | null): boolean {
  return element !== null &&
    (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight);
}

/**
 * Gives `target` a tooltip that says the words the page cuts, or takes it away. Called once the
 * words are painted, when measuring lays nothing out again, and as the pointer or the keyboard
 * arrives, since the panel may have changed its width; that is before the app's one tooltip,
 * which listens on the document, reads the tip.
 */
export function tipCutWords(
  target: HTMLElement | null,
  words: readonly (readonly [HTMLElement | null, string])[],
): void {
  const tip = cutWordsTip(words.map(([element, text]) => ({ text, cut: isCut(element) })));
  if (tip === undefined) target?.removeAttribute("data-tip");
  else target?.setAttribute("data-tip", tip);
}

/**
 * The writer's avatar at the size of a one line row, hidden from a screen reader, since the
 * writer's name is written beside it.
 */
export function writerAvatar(writer: ChangeWriter): ReactElement {
  return (
    <span aria-hidden="true" className="nui-change-row__avatar">
      <KIT.Avatar
        name={writer.name}
        size={24}
        {...(writer.tone === undefined ? {} : { tone: writer.tone })}
        {...(writer.icon === undefined ? {} : { icon: writer.icon })}
      />
    </span>
  );
}

/**
 * The Undo of a row or a line, described by what the ids in `describedBy` say.
 */
export function undoButton(undo: ChangeUndo, describedBy: string): ReactElement {
  return (
    <KIT.Button
      variant="outline"
      size="sm"
      loading={undo.busy === true}
      unavailable={wordsIn(undo.unavailable) !== undefined}
      aria-describedby={describedBy}
      onClick={undo.onClick}
    >
      {undo.label}
    </KIT.Button>
  );
}

/**
 * The props of a `ListRow` that draws `undo`: the button, the reason it cannot be used on the
 * row's status line, and the actions kept in sight while it works.
 */
export function undoOnRow(
  undo: ChangeUndo | undefined,
  nameId: string,
  reasonId: string,
): Pick<ListRowProps, "actions" | "reveal" | "status"> {
  if (undo === undefined) return {};
  const reason = wordsIn(undo.unavailable);
  return {
    actions: undoButton(undo, reason === undefined ? nameId : `${nameId} ${reasonId}`),
    ...(undo.busy === true ? { reveal: "always" } : {}),
    ...(reason === undefined ? {} : { status: { text: <span id={reasonId}>{reason}</span> } }),
  };
}

/**
 * Gives the row's button the keyboard when the row's Undo had it and left because the change was
 * put back; it moves nothing otherwise. Answers the handlers that notice whether an action of the
 * row has the keyboard.
 */
function useKeyboardKept(rowButton: () => HTMLElement | null, isPutBack: boolean) {
  const onAction = useRef(false);
  useLayoutEffect(() => {
    if (!isPutBack || !onAction.current) return;
    onAction.current = false;
    const button = rowButton();
    // A removed control leaves the keyboard on the page itself; anywhere else, somebody moved it.
    if (button !== null && document.activeElement === document.body) button.focus();
  });
  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      onAction.current = event.target !== rowButton();
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      // The window losing the keyboard leaves the control as the page's active one.
      onAction.current = onAction.current && document.activeElement === event.target;
    },
  };
}

/**
 * A row that says what changed, who did it, what they did and when, with its Undo.
 */
export function ChangeRow(
  { name, writer, did, time, putBack, undo, selected, onClick }: ChangeRowProps,
): ReactElement {
  const id = useId();
  const nameRef = useRef<HTMLElement>(null);
  const writerRef = useRef<HTMLElement>(null);
  const didRef = useRef<HTMLElement>(null);
  const back = wordsIn(putBack);
  const rowButton = () => nameRef.current?.closest<HTMLElement>("button") ?? null;
  const kept = useKeyboardKept(rowButton, back !== undefined);
  const tip = () =>
    tipCutWords(rowButton(), [
      [nameRef.current, name],
      [writerRef.current, writer.name],
      [didRef.current, did],
    ]);
  useEffect(tip, [name, writer.name, did]);
  return (
    <div
      className="nui-change-row"
      onPointerOver={tip}
      onFocus={(event) => {
        tip();
        kept.onFocus(event);
      }}
      onBlur={kept.onBlur}
    >
      <KIT.ListRow
        size="sm"
        media={writerAvatar(writer)}
        title={
          <>
            <bdi
              ref={nameRef}
              id={`${id}-name`}
              className="nui-change-row__name"
              data-clip-reason={CUT_REASON}
            >
              {name}
            </bdi>{" "}
            <span className="nui-change-row__facts text-small">
              <bdi
                ref={writerRef}
                className="nui-change-row__writer"
                data-clip-reason={CUT_REASON}
              >
                {writer.name}
              </bdi>{" "}
              <span ref={didRef} className="nui-change-row__did" data-clip-reason={CUT_REASON}>
                {did}
              </span>{" "}
              <span className="nui-change-row__time">{time}</span>
            </span>
            {back === undefined ? null : (
              <>
                {" "}
                <span className="nui-change-row__back text-small">
                  <KIT.Icon name="undo-2" size="xs" />
                  <span>{back}</span>
                </span>
              </>
            )}
          </>
        }
        selected={selected === true}
        onClick={onClick}
        {...undoOnRow(back === undefined ? undo : undefined, `${id}-name`, `${id}-why`)}
      />
    </div>
  );
}
