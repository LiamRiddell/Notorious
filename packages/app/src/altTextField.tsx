/**
 * @module
 * An image's alt text field (#180, ADR-0124): a small field under the context toolbar, anchored to
 * its Alt text button, holding at most 1,000 characters with a count. Enter saves, Shift+Enter adds
 * a line, and Escape ends editing and keeps the text, as every inline editor does; a press outside
 * saves too. The text is kept as plain text, whatever it holds. Each change is reported as it is
 * typed (`onChange`), so what was typed outlives the field (editing/altTextEdit.ts, #1327).
 *
 * When someone else changes the alt text while the field is open (`board`), a field the person has
 * not typed into takes their text; one they typed into keeps the person's and shows theirs, with
 * Use theirs and Keep mine, so neither is overwritten unseen.
 */
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { MAX_ALT_TEXT } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { rowButtons } from "./buttonRow.tsx";
import { inSlice } from "./inSlice.tsx";
import { useTranslate } from "./language.ts";
import type { AltTextEdit } from "./editing/altTextEdit.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * Where the field hangs: the toolbar's Alt text button, else the toolbar, else nothing (the
 * kit's popover then waits for it).
 */
export function altTextAnchor(
  root: { querySelector(selector: string): Element | null } | null = globalThis.document ?? null,
): Element | null {
  if (root === null) return null;
  return root.querySelector("[data-context-toolbar] [data-control='picture.alt-text']") ??
    root.querySelector("[data-context-toolbar]");
}

/**
 * What a key in the field does: Enter saves, Shift+Enter is a line, Escape keeps the text and
 * closes, and anything else types.
 */
export function altTextKey(key: string, shiftKey: boolean): "save" | "line" | "keep" | "type" {
  if (key === "Escape") return "keep";
  if (key !== "Enter") return "type";
  return shiftKey ? "line" : "save";
}

/**
 * The open alt text field of the image the store names, over the board's alt text edit, or
 * nothing (ADR-0124). What is typed is the edit's (#1327), so it outlives the field: an image
 * removed, a board closed or a refusal never loses it, and someone else's change shows in it.
 */
export function OpenAltTextField(props: { readonly edit: AltTextEdit }): ReactNode {
  const block = useBoardStore((state) => state.altTextFor);
  const view = useSyncExternalStore(props.edit.subscribe, props.edit.view);
  if (block === null || view === null || view.block !== block) return null;
  return (
    <AltTextField
      key={block}
      text={view.draft}
      board={view.board}
      anchor={altTextAnchor()}
      onChange={(text) => props.edit.typed(text)}
      onDone={(text) => props.edit.done(text)}
    />
  );
}

/**
 * The field for `text`, the text it opens with; `board` is the image's alt text on the board now,
 * `onChange` hears each change and `onDone` hears the text to keep when it closes.
 */
export const AltTextField: (props: AltTextFieldProps) => ReactNode = inSlice(
  "fields",
  AltTextEditor,
);

/**
 * What the alt text field takes.
 */
export interface AltTextFieldProps {
  readonly text: string;
  /**
   * The image's alt text on the board now; left out, the text the field opened with.
   */
  readonly board?: string;
  readonly anchor: Element | null;
  readonly onChange?: (text: string) => void;
  readonly onDone: (text: string) => void;
}

/**
 * What the field does when the board's alt text is not the one the person's text started from:
 * nothing when they are the same, `take` the board's for a field not typed into since, and `show`
 * the board's beside the person's otherwise.
 */
export function boardTextChange(
  text: string,
  base: string,
  board: string,
): "same" | "take" | "show" {
  if (board === base) return "same";
  return text === base ? "take" : "show";
}

/**
 * The field itself, once its messages are in.
 */
function AltTextEditor(props: AltTextFieldProps): ReactNode {
  const translate = useTranslate();
  const [text, setText] = useState(props.text.slice(0, MAX_ALT_TEXT));
  // The board's text the person's text started from; another means someone else changed it.
  const [base, setBase] = useState(props.board ?? props.text);
  const board = props.board ?? base;
  const change = boardTextChange(text, base, board);
  if (change === "take") {
    // Set while drawing, as React adjusts state to a prop: the next draw shows their text.
    setBase(board);
    setText(board.slice(0, MAX_ALT_TEXT));
  }
  const write = (next: string) => {
    const kept = next.slice(0, MAX_ALT_TEXT);
    setText(kept);
    props.onChange?.(kept);
  };
  return (
    <Nui.Popover
      open
      label={translate("fields.altText.label")}
      {...(props.anchor === null ? {} : { anchor: props.anchor })}
      placement="bottom-start"
      width={320}
      onClose={() => props.onDone(text)}
    >
      <div
        style={{ display: "flex", flexDirection: "column", gap: 6 }}
        onKeyDown={(event) => {
          // The field's keys reach here: Enter and Escape close it, keeping the text. Enter on
          // Use theirs or Keep mine presses that button instead.
          const does = altTextKey(event.key, event.shiftKey);
          const inField = event.target instanceof HTMLTextAreaElement;
          if (does === "keep" || (does === "save" && inField)) {
            event.preventDefault();
            props.onDone(text);
          }
        }}
      >
        <Nui.Textarea
          rows={3}
          value={text}
          placeholder={translate("fields.altText.placeholder")}
          maxLength={MAX_ALT_TEXT}
          aria-label={translate("fields.altText.label")}
          autoFocus
          onChange={(event) => write(event.currentTarget.value)}
        />
        {change !== "show" ? null : (
          <TheirAltText
            board={board}
            onUse={() => {
              setBase(board);
              write(board);
            }}
            onKeep={() => setBase(board)}
          />
        )}
        <span
          data-alt-text-count=""
          style={{
            alignSelf: "flex-end",
            font: "var(--text-caption) var(--font-sans)",
            color: "var(--muted-foreground)",
          }}
        >
          {text.length}/{MAX_ALT_TEXT}
        </span>
      </div>
    </Nui.Popover>
  );
}

/**
 * Someone else's alt text, shown beside the person's: Use theirs takes it into the field, Keep
 * mine keeps the person's, and Done then saves what the field holds.
 */
function TheirAltText(
  props: { readonly board: string; readonly onUse: () => void; readonly onKeep: () => void },
): ReactNode {
  const translate = useTranslate();
  const removed = props.board.trim() === "";
  const useTheirs = translate("fields.altText.useTheirs");
  return (
    <div
      data-alt-text-theirs=""
      role="status"
      style={{ display: "flex", flexDirection: "column", gap: 4 }}
    >
      <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
        {translate(removed ? "fields.altText.theirsEmpty" : "fields.altText.theirs")}
      </span>
      {removed ? null : (
        <span
          className="text-caption"
          style={{ overflowWrap: "anywhere", maxHeight: 60, overflowY: "auto" }}
        >
          {props.board}
        </span>
      )}
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        {rowButtons([translate("fields.altText.keepMine"), useTheirs], {
          size: "sm",
          onAction: (value) => value === useTheirs ? props.onUse() : props.onKeep(),
        })}
      </div>
    </div>
  );
}
