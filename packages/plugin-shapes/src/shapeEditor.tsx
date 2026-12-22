/**
 * @module
 * Editing a shape's text where it sits, as the reference whiteboard does (#68): the caret goes
 * inside the shape's own text box, over its outline, in its type and alignment, with no extra
 * border or Done button. The shape keeps its size while it is typed into, and its text is fitted
 * again on every keystroke with the same `shapeFit` its card and the canvas draw with, so the size
 * seen while editing is the size drawn after; text too long for the shape scrolls inside its text
 * box rather than being clipped. The field takes at most 6,000 characters, the most a shape holds
 * (ADR-0082); more is refused by name.
 */
import { memo, type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import {
  type BlockEditorProps,
  bodyField,
  EditorView,
  type FieldBehavior,
} from "@notorious/app/noteEditor";
import { TextField } from "@notorious/app/fieldEditor";
import { useFontsVersion } from "@notorious/app/plugin";
import { MAX_SHAPE_TEXT, SHAPE_RICH } from "./shapeDefinition.ts";
import { ShapeFrame } from "./shapeCard.tsx";
import { fittedShape } from "./shapeFitted.ts";
import { translate } from "./shapesWords.ts";

/**
 * The shape's text. A shape is a mind map's node (#166): Tab adds a child, and Enter a sibling
 * once a line comes into it from its parent.
 */
const TEXT = bodyField(() => translate("shape.textLabel"), "", {
  maxLength: MAX_SHAPE_TEXT,
  marks: SHAPE_RICH.marks,
  tab: "child",
  enter: "sibling",
});

/**
 * The shape's field, as its editor hands it to its view.
 */
export function shapeFieldBehavior(): FieldBehavior {
  return TEXT;
}

/**
 * What an edit's fit is worked out from: the shape's size and style, and its text as typed.
 */
interface LiveShape {
  block: BlockEditorProps["block"];
  text: string;
}

/**
 * The text box's type size for the shape as typed so far, written straight onto the box, so a
 * keystroke refits without drawing the editor again.
 */
function refit(box: HTMLElement | null, live: LiveShape): void {
  if (box === null) return;
  const fit = fittedShape({ ...live.block, text: live.text });
  box.style.fontSize = `${fit.fontSize}px`;
  box.dataset["fontSize"] = String(fit.fontSize);
  box.dataset["fit"] = fit.fits ? "fits" : "clipped";
}

/**
 * A shape being edited where it sits on the board.
 */
export const ShapeEditor = memo(
  function ShapeEditor(props: BlockEditorProps): ReactNode {
    const { block, link } = props;
    const box = useRef<HTMLDivElement>(null);
    // Fitted again when a font loads (#613).
    const fonts = useFontsVersion();
    const live = useRef<LiveShape | null>(null);
    live.current ??= { block, text: link.initial("text") };
    live.current.block = block;
    // The field tells the fit what it holds after every change, read once when it mounts.
    const listener = useMemo(
      () =>
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || live.current === null) return;
          live.current.text = update.state.doc.toString();
          refit(box.current, live.current);
        }),
      [],
    );
    const fit = fittedShape({ ...block, text: live.current.text });
    useLayoutEffect(() => {
      if (live.current !== null) refit(box.current, live.current);
    }, [block.w, block.h, block.style, fonts]);
    return (
      <div data-shape-editor="">
        <ShapeFrame block={block} fit={fit} scrolls textBox={box}>
          <TextField link={link} field="text" behavior={TEXT} extensions={listener} />
        </ShapeFrame>
      </div>
    );
  },
  (previous, next) =>
    previous.block.w === next.block.w && previous.block.h === next.block.h &&
    previous.block.style === next.block.style && previous.link === next.link,
);
