/**
 * @module
 * Editing a note where it sits, as the app screens draw note editing: the kit's Note in its
 * editing state with no header row of its own, its title a one line field in the block header's
 * pill above the card (`boardHeader.tsx`, where the board draws the header) and its text a
 * CodeMirror field in the editor slot, which gives the text the note's rows, gutter, active row
 * and caret. Each line
 * is drawn with its look, a list item with its bullet and an expression with its colors
 * (`noteDecorations.ts`): the kit's colors, or, while the Solve plugin is on, Solve's colors and
 * each line's result at its right, with the words Solve offers as a word is typed
 * (`@notorious/plugin-solve`, #1544). With the plugin off, typing does no Solve work. The edit
 * itself (the keys that leave, undo, sending the typing) is the shared lifecycle's
 * (docs/architecture/ui.md, "The editor").
 */
import { memo, type ReactNode, useContext, useEffect, useMemo } from "react";
import { type Extension, Prec } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap } from "../shared/codemirrorView.ts";
import { NOTE } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { HeaderField, UnderHeader } from "../shared/boardHeader.tsx";
import { cardStyle } from "../shared/cardStyle.ts";
import type { BlockEditorProps } from "../shared/contract.ts";
import { bodyField, titleField } from "../shared/fieldBehaviors.ts";
import { TextField } from "../shared/textField.tsx";
import { BoardCallContext, noteEditorPart } from "../shared/noteParts.ts";
import { noteHeight } from "./card.tsx";
import { KIT_LINES, noteDecorations } from "./noteDecorations.ts";
import { continueMarkdownList } from "./markdownListEditing.ts";
import { markdownPreview } from "./markdownPreview.ts";

/**
 * The looks the kit's editor slot leaves to the app: a heading's muted weight, prose and
 * headings in the body face, and the row being edited. The slot itself sets the rows, the gutter, the active
 * row's color and the caret.
 */
const LINE_LOOKS: Extension = [
  highlightActiveLine(),
  // Every line off the caret stays rendered; the caret's line shows its Markdown (#1742).
  markdownPreview(),
  // Enter in a list item starts the next one, or ends the list on an empty one (#170).
  Prec.high(keymap.of([{
    key: "Enter",
    run: (view) => {
      const change = view.composing ? null : continueMarkdownList(view.state);
      if (change !== null) view.dispatch(change);
      return change !== null;
    },
  }])),
  EditorView.theme({
    // Prose and headings in the body face, sums in the slot's mono, as on the card and the
    // canvas (#1875).
    ".notorious-line-heading": {
      color: "var(--muted-foreground)",
      fontWeight: "500",
      fontFamily: "var(--font-sans)",
      fontSize: "var(--text-body-size)",
    },
    ".notorious-line-prose": {
      fontFamily: "var(--font-sans)",
      fontSize: "var(--text-body-size)",
    },
    ".cm-markdown-bullet": { color: "var(--muted-foreground)" },
    // The live preview's marks and rows, as the card draws them (kit .nui-note-text, #1742).
    ".notorious-md-bold": { fontWeight: "600" },
    ".notorious-md-italic": { fontStyle: "italic" },
    ".notorious-md-strike": { textDecoration: "line-through" },
    ".notorious-md-code": {
      fontFamily: "var(--font-mono)",
      fontSize: "0.93em",
      paddingInline: "var(--space-1)",
      borderRadius: "var(--radius-xs)",
      background: "var(--muted)",
    },
    ".notorious-md-link": {
      textDecoration: "underline",
      textDecorationColor: "var(--selection)",
      textUnderlineOffset: "2px",
    },
    ".notorious-md-heading1": {
      fontSize: "var(--text-title-size)",
      fontWeight: "600",
      color: "var(--foreground)",
    },
    ".notorious-md-heading2": {
      fontSize: "var(--text-heading-size)",
      fontWeight: "600",
      color: "var(--foreground)",
    },
    ".notorious-md-heading3": { fontWeight: "500", color: "var(--muted-foreground)" },
    ".notorious-md-quote": {
      color: "var(--muted-foreground)",
      borderInlineStart: "var(--stroke-emphasis) solid var(--border-strong)",
      paddingInlineStart: "var(--space-3)",
    },
    ".notorious-md-divider": {
      minHeight: "var(--space-6)",
      background: "linear-gradient(var(--border), var(--border)) center / 100% 1px no-repeat",
    },
  }),
];

/**
 * The note's title field: Enter goes to the text.
 */
const TITLE = titleField("note.titleLabel", "note.untitled");

/**
 * The note's text field: Backspace at the start of empty text goes back to the title.
 */
const TEXT = bodyField("note.textLabel", "note.textTip", {
  slash: true,
  backToPrevious: true,
  tab: "indent",
  markdown: true,
});

/**
 * The note's header icon, from its interaction row.
 */
const NOTE_ICON = NOTE.interaction.header?.icon ?? "notepad-text";

/**
 * The box the edited note sits in: the place its header's pill is drawn from.
 */
const EDITED_BOX = Object.freeze({ position: "relative" as const });

/**
 * A note being edited where it sits on the board.
 */
export const InlineNote = memo(
  function InlineNote(props: BlockEditorProps): ReactNode {
    const { block, link, session, results } = props;
    const call = useContext(BoardCallContext);
    // The plugin on when the edit opens draws its lines, from the text the edit opened with and
    // the results it had then; with none on the note keeps the kit's colors and asks nothing.
    const plugin = useMemo(
      () =>
        noteEditorPart()?.open({
          note: block.id,
          text: session.opened.text ?? block.text,
          results,
          call,
        }) ?? null,
      [session.id],
    );
    const coloring = useMemo(
      () => [noteDecorations(plugin?.lines ?? KIT_LINES), LINE_LOOKS, plugin?.extension ?? []],
      [plugin],
    );
    // Each new answer was worked out for the text the board holds when it comes: the core sends
    // a note's results after the change they answer, and drops an answer a newer text replaced.
    useEffect(() => plugin?.update(block.text, results), [plugin, results]);
    return (
      <div style={EDITED_BOX}>
        <HeaderField icon={NOTE_ICON}>
          <TextField link={link} field="title" behavior={TITLE} />
        </HeaderField>
        <UnderHeader folded={false}>
          <Nui.Note
            width={block.w}
            style={{ ...cardStyle(NOTE, block.style), ...noteHeight(block) }}
            editing
            handles={false}
            collapsible={false}
            editor={
              <TextField
                link={link}
                field="text"
                behavior={TEXT}
                plain={false}
                growing
                extensions={coloring}
              />
            }
          />
        </UnderHeader>
      </div>
    );
  },
  (previous, next) =>
    previous.block.w === next.block.w && previous.block.h === next.block.h &&
    previous.block.style === next.block.style &&
    previous.link === next.link && previous.results === next.results,
);
