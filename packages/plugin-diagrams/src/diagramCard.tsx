/**
 * @module
 * A Mermaid diagram's card close up (#1263, ADR-0334): the drawing the page made of its source,
 * shown only as a picture, an `img` from a `blob:` address, where no script in it runs and
 * nothing outside loads; fitted whole inside the card and centered, never stretched. While the
 * drawing is first made the card shows the kit's skeleton in its own box, never words or a spinner
 * (#1904); for a source Mermaid cannot draw it says so in Mermaid's words, with the line and
 * column. A diagram drawn before whose source cannot
 * be drawn now keeps its last good drawing, with a note under it saying what is wrong (#1412), so
 * a line half typed by anyone never empties it. The card is inert: a press reaches the board,
 * which selects the diagram, and a double click or Enter opens its source. The source is never
 * put in the page as markup.
 */
import { memo, type ReactNode } from "react";
import { type CardBodyProps, side } from "@notorious/app/plugin";
import { Skeleton } from "@notorious/ui/react";
import { SKELETON_NODES } from "./diagramDefinition.ts";
import { translate } from "./diagramsWords.ts";
import { diagramTypeName } from "./diagramTypes.ts";
import { type ProblemWords, problemWords } from "./problemWords.ts";

/**
 * What the card shows: the drawing, the last good drawing beside the problem now, the words while
 * it is made, or the problem.
 */
type Shown =
  | { readonly state: "ready"; readonly url: string }
  | { readonly state: "stale"; readonly url: string; readonly problem: ProblemWords }
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly problem: ProblemWords };

/**
 * What a block's picture lets the card show.
 */
function shownOf(block: CardBodyProps["block"]): Shown {
  const picture = block.picture;
  if (picture?.state === "ready" && picture.url !== null) {
    return picture.problem === undefined
      ? { state: "ready", url: picture.url }
      : { state: "stale", url: picture.url, problem: picture.problem };
  }
  if (picture?.state === "failed") {
    return {
      state: "failed",
      problem: picture.problem ?? { message: translate("mermaid.unshown"), line: null },
    };
  }
  return { state: "loading" };
}

/**
 * What a card without its drawing shows: the skeleton while the drawing is first made, or what is
 * wrong with a source that cannot be drawn.
 */
function Words(
  props: {
    readonly shown: Extract<Shown, { state: "loading" | "failed" }>;
    readonly type: string;
    readonly width: number;
    readonly height: number;
  },
): ReactNode {
  const { shown } = props;
  if (shown.state === "loading") {
    // Laid over the card's whole box, whatever its padding, and clipped by its edge.
    return (
      <div style={{ position: "absolute", inset: 0 }}>
        <Skeleton shape="nodes" width={props.width} height={props.height} count={SKELETON_NODES} />
      </div>
    );
  }
  return (
    <div
      className="text-small"
      style={{ display: "grid", gap: "var(--space-1)", maxWidth: "100%" }}
    >
      <strong>{translate("mermaid.cannotDraw", { type: props.type })}</strong>
      <span className="text-muted-foreground" style={{ overflowWrap: "anywhere" }}>
        {problemWords(shown.problem)}
      </span>
    </div>
  );
}

/**
 * A drawing fitted whole in the card, and under a stale one the note of what is wrong now.
 */
function Drawing(props: { readonly shown: Extract<Shown, { url: string }> }): ReactNode {
  const { shown } = props;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateRows: "minmax(0, 1fr) auto",
        width: "100%",
        height: "100%",
      }}
    >
      <img
        src={shown.url}
        alt=""
        draggable={false}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          // The last good drawing of a source that cannot be drawn now is dimmed, as a disabled
          // part is.
          ...(shown.state === "stale" ? { opacity: "var(--opacity-disabled)" } : {}),
        }}
      />
      {shown.state === "stale"
        ? (
          <p
            className="text-small"
            data-mermaid-stale-note=""
            style={{
              margin: 0,
              padding: "var(--space-0-5) var(--space-1-5)",
              borderRadius: "var(--radius-xs)",
              background: "var(--danger-soft)",
              color: "var(--foreground)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {translate("mermaid.staleNote", { problem: problemWords(shown.problem) })}
          </p>
        )
        : null}
    </div>
  );
}

/**
 * The card of a folded diagram (#1905): a summary strip as tall as a large control, the type of
 * diagram said once in the muted color, never the drawing.
 */
function FoldedCard(props: CardBodyProps & { readonly type: string }): ReactNode {
  const { block, type } = props;
  return (
    <div
      data-mermaid-card="folded"
      role="img"
      aria-label={translate("mermaid.cardLabel", { type })}
      className="text-small text-muted-foreground"
      style={{
        width: side(block.w),
        height: "var(--control-lg)",
        boxSizing: "border-box",
        padding: "0 var(--space-3)",
        borderRadius: "var(--radius-xl)",
        border: "1px solid var(--border)",
        background: "var(--card)",
        display: "flex",
        alignItems: "center",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        pointerEvents: "none",
        userSelect: "none",
      }}
    >
      {type}
    </div>
  );
}

/**
 * The diagram's read-only card.
 */
export const MermaidCard = memo(function MermaidCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const shown = shownOf(block);
  const type = diagramTypeName(block.text);
  if (block.collapsed) return <FoldedCard {...props} type={type} />;
  return (
    <div
      data-mermaid-card={shown.state}
      role="img"
      aria-busy={shown.state === "loading"}
      aria-label={shown.state === "stale"
        ? `${translate("mermaid.cardLabel", { type })}. ${
          translate("mermaid.staleNote", { problem: problemWords(shown.problem) })
        }`
        : shown.state === "loading"
        ? translate("mermaid.drawing", { type })
        : translate("mermaid.cardLabel", { type })}
      style={{
        width: side(block.w),
        height: side(block.h),
        boxSizing: "border-box",
        position: "relative",
        padding: "var(--card-padding-board)",
        borderRadius: "var(--radius-xl)",
        border: "1px solid var(--border)",
        background: "var(--card)",
        color: "var(--card-foreground)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        pointerEvents: "none",
        userSelect: "none",
      }}
    >
      {shown.state === "ready" || shown.state === "stale"
        ? <Drawing shown={shown} />
        : <Words shown={shown} type={type} width={side(block.w)} height={side(block.h)} />}
    </div>
  );
});
