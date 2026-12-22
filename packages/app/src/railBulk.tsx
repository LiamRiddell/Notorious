/**
 * @module
 * The sticky tool's Bulk mode (#655), as the reference whiteboard's: a row at the end of the Sticky
 * note flyout opens a panel beside the slot holding a field where each line is one idea. Enter
 * starts a new line; Done, or Ctrl+Enter, runs `app.sticky.bulk`, which adds one sticky for each
 * non-empty line in the color and size chosen in the flyout, in a grid at the middle of the view,
 * as one change, all selected. The panel counts the stickies as they are typed, and past 5,000
 * lines says so and adds nothing. Escape closes it back to the slot, keeping nothing typed.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Flyout: Bulk mode"] --> PANEL["Panel: one idea a line"]
 *   PANEL -->|"Done or Ctrl+Enter"| RUN["app.sticky.bulk"]
 *   RUN --> PASTE["board.clipboard.paste, as lines, the chosen color and size"]
 *   PANEL -->|"Escape"| SLOT["Back to the slot"]
 * ```
 */
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { MAX_PASTED_CELLS, MAX_PASTED_TEXT, normalizePasted } from "@notorious/commands";
import { Nui, type NuiFlyoutSection } from "@notorious/ui/kit";
import { translate, useTranslate } from "./language.ts";
import { libraryPlace, type LibrarySpot } from "./railLibrary.tsx";
import type { PageCall } from "./toolSlots.ts";

/**
 * The id of the flyout's row that opens Bulk mode: not an id any choice takes, since a choice's
 * id is a word and this one holds a colon.
 */
export const BULK_ROW = "bulk:open";

/**
 * The command Done runs.
 */
export const BULK_COMMAND = "app.sticky.bulk";

/**
 * The flyout's last section for a slot with Bulk mode: one row, named `label`, after a rule. It
 * draws no icon: in the two column sticky flyout the row is 108 wide, and with an 18 icon, a 12
 * gap and 12 padding each side the label had 54 for the 69 "Bulk mode" needs and was cut to
 * "Bulk ..." (#2315); without it the label has 84.
 */
export function bulkSection(label: string): NuiFlyoutSection {
  return { kind: "list", items: [{ id: BULK_ROW, label }] };
}

/**
 * How many stickies `text` makes: its non-empty lines once trimmed, the lines read as the paste
 * reads them (a line feed, a carriage return or both). Throws the paste's own refusal for text
 * holding a broken character.
 */
export function bulkCount(text: string): number {
  let count = 0;
  for (const line of normalizePasted(text).split("\n")) if (line.trim() !== "") count++;
  return count;
}

/**
 * What the panel says under the field for `count` stickies: how many Done adds, how to start, or
 * that there are too many (`problem`, said at once to a screen reader).
 */
export function bulkStatus(
  count: number,
): { readonly text: string; readonly ready: boolean; readonly problem: boolean } {
  if (count > MAX_PASTED_CELLS) {
    return {
      text: translate("boardClipboard.tooManyCells", { limit: MAX_PASTED_CELLS }),
      ready: false,
      problem: true,
    };
  }
  if (count === 0) {
    return { text: translate("blk.start"), ready: false, problem: false };
  }
  return { text: translate("blk.count", { count }), ready: true, problem: false };
}

/**
 * What the panel says for what is typed: as `bulkStatus` for its count, or the paste's refusal,
 * said at once, for text it cannot read (a lone half of a surrogate pair).
 */
export function bulkStatusOf(
  text: string,
): { readonly text: string; readonly ready: boolean; readonly problem: boolean } {
  try {
    return bulkStatus(bulkCount(text));
  } catch (error) {
    return {
      text: error instanceof Error ? error.message : String(error),
      ready: false,
      problem: true,
    };
  }
}

/**
 * The call Done runs for `text`.
 */
export function bulkCall(text: string): PageCall {
  return { command: BULK_COMMAND, input: { text } };
}

/**
 * What the panel is given.
 */
export interface BulkProps {
  /**
   * The row's name, the panel's too.
   */
  readonly label: string;
  /**
   * The spot beside the slot, or null until its button is laid out.
   */
  readonly spot: LibrarySpot | null;
  /**
   * Runs Done's call; the rail then closes the panel and gives the keyboard to the board.
   */
  readonly done: (call: PageCall) => void;
  /**
   * Closes the panel back to the slot.
   */
  readonly close: () => void;
}

/**
 * The panel: the kit's card look, as the library's.
 */
const PANEL =
  "nui-float fixed z-[var(--z-overlay)] flex w-[var(--menu-width)] flex-col gap-[var(--space-2)] " +
  "p-[var(--space-2)] text-card-foreground";

/**
 * The panel's own keys: Escape closes it, Ctrl+Enter (or Cmd+Enter) is Done. Enter alone is the
 * field's, a new line.
 */
function bulkKeys(event: KeyboardEvent<HTMLDivElement>, finish: () => void, close: () => void) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    close();
  } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    finish();
  }
}

/**
 * Puts the keyboard in the panel's field once, when the panel is first placed: a field hidden
 * until its spot is measured cannot take the keyboard as it mounts.
 */
function useFieldFocus(panel: RefObject<HTMLDivElement | null>, placed: boolean): void {
  const focused = useRef(false);
  useEffect(() => {
    if (!placed || focused.current) return;
    focused.current = true;
    panel.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }, [panel, placed]);
}

/**
 * Bulk mode beside its slot: a dialog holding the field, what it will add, and Done.
 */
export function BulkFlyout(props: BulkProps): ReactNode {
  const translate = useTranslate();
  const [text, setText] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const drawn = panel.current?.offsetHeight ?? 0;
    if (drawn !== height) setHeight(drawn);
  });
  const status = bulkStatusOf(text);
  const finish = () => {
    if (status.ready) props.done(bulkCall(text));
  };
  const place = props.spot === null ? null : libraryPlace(props.spot, height, windowSize());
  useFieldFocus(panel, place !== null);
  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={props.label}
      data-rail-bulk=""
      data-elevation="raised"
      className={PANEL}
      style={place === null ? { visibility: "hidden" } : place}
      onKeyDown={(event) => bulkKeys(event, finish, props.close)}
    >
      <div className="px-[var(--space-1)] text-group-label text-muted-foreground">
        {props.label}
      </div>
      <Nui.Textarea
        rows={6}
        placeholder={translate("blk.placeholder")}
        aria-label={translate("blk.ideas")}
        value={text}
        maxLength={MAX_PASTED_TEXT}
        autoFocus
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <div className="flex items-center justify-between gap-[var(--space-2)] px-[var(--space-1)]">
        <span
          role={status.problem ? "alert" : "status"}
          data-bulk-status=""
          className={status.problem
            ? "text-caption text-destructive"
            : "text-caption text-muted-foreground"}
        >
          {status.text}
        </span>
        <Nui.Button size="sm" kbd="Ctrl Enter" disabled={!status.ready} onClick={finish}>
          {translate("u.done")}
        </Nui.Button>
      </div>
    </div>
  );
}

/**
 * The window's size, or none where there is no window (a server render).
 */
function windowSize(): { readonly width: number; readonly height: number } {
  return typeof innerWidth === "number" && typeof innerHeight === "number"
    ? { width: innerWidth, height: innerHeight }
    : { width: 0, height: 0 };
}
