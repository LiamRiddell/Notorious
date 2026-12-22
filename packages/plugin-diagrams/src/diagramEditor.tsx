/**
 * @module
 * Editing a Mermaid diagram's source where it sits (#1412, ADR-0334 addendum): the card opens on
 * its source in CodeMirror (the second script, ADR-0167), with numbered lines and Mermaid's parts
 * colored, beside the drawing of the source as typed (side by side in a wide editor, the drawing
 * under the source in a tall one). The editor fills the diagram's own bounds exactly, so the
 * board's selection outline is its edge (#1540); a diagram smaller than MIN_EDITOR has its editor
 * laid out larger and drawn scaled down into it (`editorLayout.ts`). The source pane is marked
 * while it holds the keyboard, its gutter edged in the selection color. The drawing follows the
 * typing once it rests a moment (`liveDrawing.ts`), so a keystroke only sets a timer and stays
 * inside the 16 ms budget; a
 * source Mermaid cannot read keeps the last good drawing, dimmed, and says what is wrong under
 * the source, with its line and column marked in it and a button that takes the caret there.
 *
 * The edit itself is the shared lifecycle's (docs/architecture/block-modules.md, The editing
 * lifecycle): Escape, Ctrl or Cmd with Enter and a press away end it; the typing goes to the board
 * as it happens, one edit is one undo step, someone else's change mid-edit is rebased into the
 * field, and text the board refuses is kept and offered back. The source holds at most
 * MAX_MERMAID_SOURCE characters, Mermaid's own limit; more typed or pasted is refused by name and
 * nothing is cut. Tab indents. The diagram is held while it is edited, so the board draws only
 * what the editor drew.
 */
import {
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { Nui } from "@notorious/ui/kit";
import {
  type BlockEditorProps,
  bodyField,
  DiagramDrawingsContext,
  type DiagramProblem,
  type FieldBehavior,
  side,
  SpellCheckContext,
} from "@notorious/app/plugin";
import { translate } from "./diagramsWords.ts";
import { diagramTypeName } from "./diagramTypes.ts";
import { EditorView, type Extension, TextField, ViewPlugin } from "@notorious/app/fieldEditor";
import { MAX_MERMAID_SOURCE } from "./diagramDefinition.ts";
import { type EditorLayout, editorLayout } from "./editorLayout.ts";
import { LiveDrawing, type LiveDrawingState } from "./liveDrawing.ts";
import { problemSpan } from "./problemPlace.ts";
import { markProblem, SOURCE_LOOK } from "./sourceLook.ts";
import { problemWords } from "./problemWords.ts";

/**
 * The source's field: lines of code, at most Mermaid's own limit, Tab indenting them.
 */
const SOURCE = bodyField(
  () => translate("mermaid.sourceLabel"),
  () => translate("mermaid.sourcePlaceholder"),
  {
    maxLength: MAX_MERMAID_SOURCE,
    tab: "indent",
  },
);

/**
 * The source's field, as its editor hands it to its view.
 */
export function mermaidFieldBehavior(): FieldBehavior {
  return SOURCE;
}

/**
 * Where the field's view is kept for the editor around it: set when the view is made, cleared
 * when it goes.
 */
interface ViewHolder {
  current: EditorView | null;
}

/**
 * The extension that keeps the field's view in `holder`.
 */
function heldView(holder: ViewHolder): Extension {
  return ViewPlugin.define((view) => {
    holder.current = view;
    return {
      destroy: () => {
        if (holder.current === view) holder.current = null;
      },
    };
  });
}

/**
 * Stops nothing: what an editor with no board to draw with subscribes to.
 */
function nothingToStop(): void {
  return;
}

/**
 * The live drawing's state, or null for an editor with no board to draw with.
 */
function useLiveState(live: LiveDrawing | null): LiveDrawingState | null {
  const read = () => live === null ? null : live.state();
  // The same read on the server, where a card is drawn to markup in tests.
  return useSyncExternalStore(
    (listener) => live === null ? nothingToStop : live.subscribe(listener),
    read,
    read,
  );
}

/**
 * What the drawing pane shows, for its tests and stories: nothing to draw with, the first
 * drawing on its way, the drawing, or the last good drawing beside a problem.
 */
function paneState(state: LiveDrawingState | null): "none" | "waiting" | "drawn" | "stale" {
  if (state === null) return "none";
  if (state.problem !== null) return "stale";
  return state.drawing === null ? "waiting" : "drawn";
}

/**
 * Puts the caret at the problem's place and the keyboard back in the source.
 */
function goToProblem(view: EditorView | null, problem: DiagramProblem): void {
  if (view === null) return;
  const span = problemSpan(view.state.doc, problem);
  if (span === null) return;
  const at = span.mark?.from ?? span.lineStart;
  view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
  view.focus();
}

/**
 * The drawing beside the source: the last good one, dimmed while the source cannot be drawn; the
 * words while it is first drawn; or that there is nothing to draw with.
 */
function DrawingPane(
  props: {
    readonly live: LiveDrawing | null;
    readonly type: string;
    readonly sideBySide: boolean;
  },
): ReactNode {
  const state = useLiveState(props.live);
  const pane = paneState(state);
  const stale = pane === "stale";
  const words = { type: props.type };
  let shown: ReactNode;
  if (state === null) {
    shown = <span>{translate("mermaid.noDrawings")}</span>;
  } else if (state.drawing === null) {
    shown = <span>{translate(stale ? "mermaid.notYetDrawn" : "mermaid.drawing", words)}</span>;
  } else {
    shown = (
      <img
        src={state.drawing.url}
        alt={translate(stale ? "mermaid.lastGood" : "mermaid.cardLabel", words)}
        draggable={false}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          opacity: stale ? "var(--opacity-dimmed)" : 1,
        }}
      />
    );
  }
  return (
    <div
      data-mermaid-drawing={pane}
      data-waiting={state?.waiting === true ? "" : undefined}
      className="text-small text-muted-foreground"
      style={{
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 8,
        background: "var(--card)",
        ...(props.sideBySide
          ? { borderLeft: "1px solid var(--border)" }
          : { borderTop: "1px solid var(--border)" }),
        pointerEvents: "none",
        userSelect: "none",
      }}
    >
      {shown}
    </div>
  );
}

/**
 * What is wrong with the source, under it: Mermaid's words with the line and column, and a
 * button that takes the caret there. Marks the place in the source whenever the problem changes.
 * Empty while the source draws; said to assistive technology as it changes.
 */
function ProblemStrip(
  props: { readonly live: LiveDrawing | null; readonly view: ViewHolder },
): ReactNode {
  const state = useLiveState(props.live);
  const problem = state?.problem ?? null;
  useEffect(() => {
    const view = props.view.current;
    if (view !== null) markProblem(view, problem);
  }, [problem]);
  return (
    <div
      role="status"
      aria-live="polite"
      data-mermaid-problem={problem === null ? undefined : ""}
      style={{
        gridColumn: "1 / -1",
        display: problem === null ? "none" : "flex",
        alignItems: "center",
        gap: 8,
        padding: "4px 8px",
        borderTop: "1px solid var(--border)",
        background: "var(--danger-soft)",
        color: "var(--foreground)",
      }}
    >
      {problem === null ? null : (
        <>
          <span
            className="text-small"
            title={problemWords(problem)}
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              overflowWrap: "anywhere",
              // Mermaid's words can list every token it expected: two lines, the rest in the title.
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
            }}
          >
            {problemWords(problem)}
          </span>
          {problem.line === null ? null : (
            <Nui.Button
              size="sm"
              variant="ghost"
              data-mermaid-go=""
              onClick={() => goToProblem(props.view.current, problem)}
            >
              {translate("mermaid.goToLine", { line: problem.line })}
            </Nui.Button>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The editor's frame: exactly the diagram's bounds, the card's border and corners, so the board's
 * selection outline is its edge (#1540). Inside it, the panes are laid out at `layout`'s size and
 * scaled down by its scale to fill the frame; at scale 1 they fill it as they are.
 */
function EditorFrame(
  props: {
    readonly block: { readonly w: number; readonly h: number };
    readonly layout: EditorLayout;
    readonly children: ReactNode;
  },
): ReactNode {
  const { layout } = props;
  const { scale, sideBySide: wide } = layout;
  // A diagram with no size of its own has no bounds to fill: it takes the layout's room.
  const sized = side(props.block.w) > 0 && side(props.block.h) > 0;
  return (
    <div
      data-mermaid-editor={wide ? "side-by-side" : "stacked"}
      data-mermaid-scale={scale}
      style={{
        position: "relative",
        width: sized ? side(props.block.w) : layout.w,
        height: sized ? side(props.block.h) : layout.h,
        boxSizing: "border-box",
        borderRadius: 8,
        border: "1px solid var(--border)",
        background: "var(--card)",
        color: "var(--card-foreground)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: `${100 / scale}%`,
          height: `${100 / scale}%`,
          transform: scale === 1 ? undefined : `scale(${scale})`,
          transformOrigin: "0 0",
          display: "grid",
          gridTemplateColumns: wide ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)",
          gridTemplateRows: wide ? "minmax(0, 1fr) auto" : "minmax(0, 3fr) minmax(0, 2fr) auto",
        }}
      >
        {props.children}
      </div>
    </div>
  );
}

/**
 * A Mermaid diagram being edited where it sits on the board.
 */
export const MermaidEditor = memo(
  function MermaidEditor(props: BlockEditorProps): ReactNode {
    const { block, link } = props;
    const drawings = useContext(DiagramDrawingsContext);
    const view = useRef<ViewHolder>({ current: null }).current;
    const live = useMemo(
      () => drawings === null ? null : new LiveDrawing({ draw: (source) => drawings.draw(source) }),
      [drawings],
    );
    useEffect(() => () => live?.close(), [live]);
    // Held while it is edited: the board draws only what the editor drew.
    useEffect(() => drawings?.hold(block.id), [drawings, block.id]);
    // A keystroke only notes the change: the source is read when it is drawn.
    const extensions = useMemo(
      () => [
        SOURCE_LOOK,
        heldView(view),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) live?.typed(() => update.state.doc.toString());
        }),
      ],
      [live],
    );
    // The source the edit opened with is drawn at once (a drawing the board made is kept).
    useLayoutEffect(() => {
      live?.typed(() => view.current?.state.doc.toString() ?? link.initial("text"), true);
    }, [live]);
    const layout = editorLayout(block);
    const wide = layout.sideBySide;
    return (
      <EditorFrame block={block} layout={layout}>
        <div data-mermaid-pane="source" style={{ minWidth: 0, minHeight: 0, overflow: "hidden" }}>
          <SpellCheckContext.Provider value={false}>
            <TextField
              link={link}
              field="text"
              behavior={SOURCE}
              extensions={extensions}
              plain={false}
              className="h-full"
            />
          </SpellCheckContext.Provider>
        </div>
        <DrawingPane live={live} type={diagramTypeName(block.text)} sideBySide={wide} />
        <ProblemStrip live={live} view={view} />
      </EditorFrame>
    );
  },
  (previous, next) =>
    previous.block.w === next.block.w && previous.block.h === next.block.h &&
    previous.block.id === next.block.id && previous.link === next.link,
);
