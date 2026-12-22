/**
 * @module
 * One field of an edit, as every kind's editor draws it inside its kit part: a CodeMirror view
 * made once when the field mounts, from the shared extensions and the field's own, opened on
 * the text its link gives and attached to the link for as long as it is on screen. Later text
 * comes from the person typing and from the link (someone else's change), never from props, so
 * a card that draws again never resets what is being typed. The browser checks its spelling while
 * this device's "Check spelling" setting is on (spellCheck.ts), and a change to the setting
 * reaches a field already open.
 */
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "./codemirrorView.ts";
import type { EditField, EditLink, FieldBehavior } from "./editingContract.ts";
import { fieldExtensions, PLAIN_LOOK } from "./editorBase.ts";
import { SpellCheckContext } from "./spellCheck.ts";
import { spellCheckExtension } from "./spellCheckField.ts";
import { leaveOutHeightLock } from "./heightLock.ts";

/**
 * The props of one field.
 */
export interface TextFieldProps {
  readonly link: EditLink;
  readonly field: EditField;
  readonly behavior: FieldBehavior;
  /**
   * The kind's own extensions (a note's Solve colors), made once by the kind.
   */
  readonly extensions?: Extension;
  /**
   * Whether the field takes the kit part's own type with no padding (a sticky's text, a frame's
   * name); false where the kit's editor slot styles CodeMirror itself (a note's lines).
   */
  readonly plain?: boolean;
  /**
   * Whether the field's box grows with its text (a note's lines), so it has no scroll position
   * and CodeMirror's height lock is left out: the lock writes the content element's `style`
   * attribute twice a keystroke, which the UI kit's stylesheet answers by styling every line again
   * (heightLock.ts, #1502).
   */
  readonly growing?: boolean;
  readonly className?: string;
}

/**
 * One field of an edit, edited where it sits.
 */
export function TextField(props: TextFieldProps): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const spelling = useRef(new Compartment());
  const checksSpelling = useContext(SpellCheckContext);
  const { link, field } = props;
  // The view is made once, laid out and focused before the browser paints; it is the field's
  // for as long as the field is on screen.
  useLayoutEffect(() => {
    const parent = host.current;
    if (parent === null) return;
    const view = new EditorView({
      state: EditorState.create({
        doc: link.initial(field),
        extensions: [
          fieldExtensions(link, field, props.behavior),
          props.plain === false ? [] : PLAIN_LOOK,
          props.extensions ?? [],
          spelling.current.of(spellCheckExtension(checksSpelling)),
        ],
      }),
      parent,
    });
    editor.current = view;
    if (props.growing === true) leaveOutHeightLock(view.contentDOM.style);
    const detach = link.attach(field, view, props.behavior);
    return () => {
      detach();
      editor.current = null;
      view.destroy();
    };
  }, [link, field]);
  // The setting changed while the field is open: only its attributes change, never its text.
  useEffect(() => {
    editor.current?.dispatch({
      effects: spelling.current.reconfigure(spellCheckExtension(checksSpelling)),
    });
  }, [checksSpelling]);
  return <div ref={host} className={props.className} data-edit-field={field} />;
}
