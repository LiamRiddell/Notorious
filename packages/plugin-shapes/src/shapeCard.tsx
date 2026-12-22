/**
 * @module
 * A shape's card above 35% (#49, #53, ADR-0082): its own outline as SVG, from the model's shape
 * geometry (the same points the canvas draws below 35% and the connectors end on), filled and
 * bordered as its style says, 2 units wide in the theme's text color unless it names others,
 * dashed or dotted along the outline, with the lines drawn inside it; a brace is only a line. Its
 * text is centered both ways in the outline's text box, as plain text in its own direction, never
 * markup, at the size the canvas fits it to (`shapeFit`, #68): with font size Auto the largest
 * that fits, and text too long for its size clipped with a fade. Its editor draws the same frame
 * (shapeEditor.tsx), so opening an edit moves nothing.
 */
import { type CSSProperties, memo, type ReactNode, type RefObject, useRef } from "react";
import {
  type BlockStyle,
  borderOutline,
  flipText,
  outlineOf,
  readStyle,
  resolveStyle,
} from "@notorious/model/blocks";
import {
  type CardBodyProps,
  cardStyle,
  cssColor,
  cssInk,
  fade,
  MarkedText,
  PARAGRAPH_LOOK,
  side,
  useFontsVersion,
} from "@notorious/app/plugin";
import { useTranslate } from "./shapesWords.ts";
import { FIT_SIZES, type SceneBlock } from "@notorious/canvas/plugin";
import { SHAPE, shapeTypeOf } from "./shapeDefinition.ts";
import { shapeName } from "./shapeToolChoices.ts";
import type { ShapeFit } from "./shapeDrawing.ts";
import { fittedShape, SHAPE_LINE_HEIGHT } from "./shapeFitted.ts";
import { useLeavingOutline } from "./shapeOutlineSwap.ts";

/**
 * How the outline's line is dashed, as the canvas draws it: a dash 4 widths long or a round dot,
 * each with a gap of 2 widths; nothing for a solid line.
 */
function dashes(
  style: BlockStyle,
  width: number,
): { readonly strokeDasharray?: string; readonly strokeLinecap?: "round" } {
  if (style.borderStyle === "dashed") return { strokeDasharray: `${4 * width} ${2 * width}` };
  if (style.borderStyle === "dotted") {
    return { strokeDasharray: `0 ${3 * width}`, strokeLinecap: "round" };
  }
  return {};
}

/**
 * The outline as SVG: its edge filled and stroked, and the lines inside it stroked. `surface` is
 * the element a cross fade runs on, and `leaving` marks the old outline of one (#1895).
 */
function Outline(
  props: {
    readonly block: SceneBlock;
    readonly surface?: RefObject<SVGSVGElement | null>;
    readonly leaving?: boolean;
  },
): ReactNode {
  const { block } = props;
  const w = side(block.w);
  const h = side(block.h);
  // A mirrored shape draws its mirrored outline (ADR-0218); its text stays the right way round.
  const flips = {
    ...(block.flipX === true ? { flipX: true } : {}),
    ...(block.flipY === true ? { flipY: true } : {}),
  };
  const outline = outlineOf({ kind: SHAPE.kind, x: 0, y: 0, w, h, style: block.style, ...flips });
  const set = readStyle(SHAPE, block.style);
  const width = set.borderWidth ?? 2;
  const line = {
    stroke: cssColor(set.border) ?? "var(--card-foreground)",
    strokeOpacity: set.borderOpacity ?? 1,
    strokeWidth: width,
    strokeLinejoin: "round" as const,
    ...dashes(set, width),
  };
  const stroked = width > 0 && set.border !== "none";
  // The border runs inside the box, as the canvas draws it (#216).
  const edge = stroked
    ? borderOutline({ kind: SHAPE.kind, w, style: block.style, ...flips }, h, width)
    : { outline, inset: 0 };
  const moved = edge.inset === 0 ? {} : { transform: `translate(${edge.inset} ${edge.inset})` };
  return (
    <svg
      ref={props.surface}
      aria-hidden="true"
      data-outline={props.leaving === true ? "leaving" : "shown"}
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      overflow="visible"
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    >
      <path
        d={outline.path}
        fill={outline.closed ? cssColor(set.fill) ?? "var(--card)" : "none"}
        fillOpacity={set.fillOpacity ?? 1}
        stroke="none"
      />
      {stroked ? <path d={edge.outline.path} fill="none" {...moved} {...line} /> : null}
      {edge.outline.detailPath === "" || !stroked
        ? null
        : <path d={edge.outline.detailPath} fill="none" {...moved} {...line} />}
    </svg>
  );
}

/**
 * The shape's outline, and the one it had drawn over it while the two cross fade (#1895): the old
 * fades out as the new fades in when its outline changes, at once under reduced motion.
 */
function SwappingOutline(props: { readonly block: SceneBlock }): ReactNode {
  const entering = useRef<SVGSVGElement | null>(null);
  const leavingSurface = useRef<SVGSVGElement | null>(null);
  const leaving = useLeavingOutline(props.block, { entering, leaving: leavingSurface });
  return (
    <>
      <Outline block={props.block} surface={entering} />
      {leaving === null ? null : (
        <Outline
          block={{ ...props.block, style: leaving.style }}
          surface={leavingSurface}
          leaving
        />
      )}
    </>
  );
}

/**
 * Where a shape's text goes: the outline's text box, its column laid out as the style says
 * (centered both ways by default), in the text's color and typeface, at the size `fit` gives
 * (#68). Text that does not fit is clipped with a fade over its last line, or, with `scrolls`
 * (an editor), scrolls in the box so all of it stays reachable.
 */
export function shapeTextStyle(
  block: Pick<SceneBlock, "w" | "h" | "style">,
  fit: ShapeFit,
  scrolls = false,
): CSSProperties {
  const box = fit.box;
  const set = readStyle(SHAPE, block.style);
  // The card's text style (typeface, alignment, color) without its fill and border, which the
  // outline draws, and without its size, which the fit gives.
  const {
    background: _background,
    borderColor: _borderColor,
    borderStyle: _borderStyle,
    borderWidth: _borderWidth,
    fontSize: _fontSize,
    ...text
  } = cardStyle(SHAPE, block.style);
  const css: CSSProperties = {
    position: "absolute",
    left: box.x,
    top: box.y,
    width: box.w,
    height: box.h,
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    boxSizing: "border-box",
    padding: fit.inset,
    overflow: scrolls ? "auto" : "hidden",
    // Words break at spaces and hyphens only; a word wider than the box has already shrunk the text,
    // and only at the smallest size is it broken inside (#1824).
    overflowWrap: fit.fontSize <= (FIT_SIZES[0] ?? 10) ? "anywhere" : "normal",
    wordBreak: "normal",
    whiteSpace: "pre-wrap",
    color: cssColor(set.textColor) ?? cssInk(set.fill) ?? "var(--card-foreground)",
    // The canvas face, Noto Sans, unless the shape names its own (ADR-0415); `text` carries it.
    fontFamily: "var(--font-canvas)",
    ...text,
    fontSize: `${fit.fontSize}px`,
    lineHeight: SHAPE_LINE_HEIGHT,
    textAlign: resolveStyle(SHAPE, set).textAlign ?? "center",
  };
  // Clipped text starts at the top, as the canvas lays it out, and fades over its last line.
  if (!fit.fits && !scrolls) {
    css.justifyContent = "flex-start";
    css.maskImage = fade(fit.lineHeight);
    css.WebkitMaskImage = fade(fit.lineHeight);
  }
  return css;
}

/**
 * The shape's frame, read or being edited: its outline under its text box, which holds
 * `children`.
 */
export function ShapeFrame(
  props: {
    readonly block: SceneBlock;
    readonly children: ReactNode;
    /**
     * Whether the text scrolls in its box rather than being clipped (an editor).
     */
    readonly scrolls?: boolean;
    /**
     * The fit the text is drawn at, when the frame's holder works it out (an editor refitting as
     * it is typed into); the block's own otherwise.
     */
    readonly fit?: ShapeFit;
    readonly textBox?: RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  const { block } = props;
  const translate = useTranslate();
  const shape = shapeTypeOf(block);
  // Fitted again when a font loads, so the text never keeps a fallback's widths (#613).
  useFontsVersion();
  const fit = props.fit ?? fittedShape(block);
  return (
    <div
      role="group"
      aria-label={translate("shape.label", { shape: shapeName(shape) })}
      data-shape={shape}
      data-flip={flipText(block) === "" ? undefined : flipText(block)}
      className="text-card-foreground"
      style={{ position: "relative", width: side(block.w), height: side(block.h) }}
    >
      <SwappingOutline block={block} />
      <div
        ref={props.textBox}
        data-shape-text=""
        data-font-size={fit.fontSize}
        data-fit={fit.fits ? "fits" : "clipped"}
        style={shapeTextStyle(block, fit, props.scrolls === true)}
      >
        {props.children}
      </div>
    </div>
  );
}

/**
 * The shape's read-only card.
 */
export const ShapeCard = memo(function ShapeCard(props: CardBodyProps): ReactNode {
  return (
    <ShapeFrame block={props.block}>
      <div style={PARAGRAPH_LOOK}>
        <MarkedText text={props.block.text} marks={props.block.marks} />
      </div>
    </ShapeFrame>
  );
});
