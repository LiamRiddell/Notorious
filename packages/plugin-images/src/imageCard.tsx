/**
 * @module
 * An image's card above 35% (#176, ADR-0117). Once the page has read its picture it is the
 * original, shown from the `blob:` address the page made through an `<img>`, filling the block's
 * box, its alt text the image's text alternative; an SVG is only ever shown this way, so nothing
 * in it runs or loads. Until then it is a placeholder of the block's size: the kit's `image` glyph
 * on a faint fill with a hairline and, under it in muted text, its alt text, or "Image", or that
 * the picture is on its way or cannot be shown. Its text alternative is never empty: the alt text,
 * else its name (the stored title, #1898), else "Image", so a screen reader announces every
 * picture. The caption band stays hidden until 0.49.0. All text is plain text in its own direction, never markup. Nothing in it takes the
 * pointer, so a press anywhere on it reaches the board, which selects it.
 */
import { type CSSProperties, memo, type ReactNode } from "react";
import type { ScenePicture } from "@notorious/canvas/plugin";
import { flipText, readStyle } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import {
  type CardBodyProps,
  cssColor,
  imageFailedText,
  imagePlaceholderText,
  imageWaitingText,
  type SceneBlock,
  side,
  useArrivalFade,
} from "@notorious/app/plugin";
import { IMAGE, imageEdges, isCircle } from "./imageDefinition.ts";
import { placeholderParts } from "./placeholderLayout.ts";

export {
  PLACEHOLDER_ICON_MIN_WIDTH,
  PLACEHOLDER_LINE_MIN_WIDTH,
  placeholderParts,
} from "./placeholderLayout.ts";

/**
 * The placeholder's line: that the picture is on its way or cannot be shown, else the alt text on
 * one line, or "Image" for none.
 */
export function placeholderText(text: string, picture?: ScenePicture): string {
  if (picture?.state === "missing") return imageWaitingText();
  if (picture?.state === "failed") return imageFailedText();
  const alt = text.replace(/\s+/g, " ").trim();
  return alt === "" ? imagePlaceholderText() : alt;
}

/**
 * Where the picture sits in the card: filling it, or for a cropped image (ADR-0124) scaled so the
 * part it shows fills it and the rest is cut off.
 */
export function pictureStyle(
  crop?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): Readonly<Record<string, string>> {
  if (crop === undefined) return { display: "block", width: "100%", height: "100%" };
  const percent = (value: number) => `${Math.round(value * 1_000_000) / 10_000}%`;
  return {
    display: "block",
    position: "absolute",
    width: percent(1 / crop.w),
    height: percent(1 / crop.h),
    left: percent(-crop.x / crop.w),
    top: percent(-crop.y / crop.h),
    maxWidth: "none",
  };
}

/**
 * The padding of the placeholder's content: `card-padding-board`, never more than a quarter of the
 * card's width, so a card as narrow as an image may be keeps the width of its block (#1826). The
 * padding is on an element inside the card, because a box cannot be narrower than its own padding
 * and border, which would draw the card wider than the block it stands for.
 */
export const PLACEHOLDER_PADDING = "min(var(--card-padding-board), 25%)";

/**
 * The placeholder's content: the icon over the line, centered in the card, clipped by it.
 */
const PLACEHOLDER_CONTENT = Object.freeze(
  {
    position: "absolute",
    inset: 0,
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "var(--space-2)",
    padding: PLACEHOLDER_PADDING,
    overflow: "hidden",
  } as const,
);

/**
 * One line of the card's text, cut with an ellipsis.
 */
const LINE = Object.freeze({
  maxWidth: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  font: "var(--text-caption) var(--font-sans)",
});

/**
 * An image's text alternative (#1898): its alt text, else its name, else the word for an image,
 * never empty, so a ready picture is never announced as decorative.
 */
export function imageAlternative(block: Pick<SceneBlock, "text" | "title">): string {
  const alt = block.text.replace(/\s+/g, " ").trim();
  if (alt !== "") return alt;
  const name = block.title.replace(/\s+/g, " ").trim();
  return name === "" ? imagePlaceholderText() : name;
}

/**
 * The CSS transform that mirrors a flipped image's picture about its middle (ADR-0218), or
 * undefined for one that is not flipped.
 */
export function mirrorTransform(
  block: { readonly flipX?: boolean; readonly flipY?: boolean },
): string | undefined {
  const x = block.flipX === true ? -1 : 1;
  const y = block.flipY === true ? -1 : 1;
  return x === 1 && y === 1 ? undefined : `scale(${x}, ${y})`;
}

/**
 * An image's border and corners as the card draws them (ADR-0124): the picture's box inset by
 * the border with its corners rounded less the border, and the border's ring over the whole box,
 * as the canvas draws them; nothing for an image with neither.
 */
export function pictureEdgeStyles(
  block: Pick<SceneBlock, "style" | "image">,
  width: number,
  height: number,
): { readonly picture: CSSProperties; readonly ring: CSSProperties | null } {
  const edges = imageEdges(block.style, width, height, isCircle(block));
  const inner = Math.max(0, edges.radius - edges.border);
  const picture: CSSProperties = {
    position: "absolute",
    inset: edges.border,
    overflow: "hidden",
    ...(inner > 0 ? { borderRadius: inner } : {}),
  };
  if (edges.border <= 0) return { picture, ring: null };
  const set = readStyle(IMAGE, block.style);
  return {
    picture,
    ring: {
      position: "absolute",
      inset: 0,
      boxSizing: "border-box",
      border: `${edges.border}px ${set.borderStyle ?? "solid"} ${
        cssColor(set.border) ?? "var(--card-foreground)"
      }`,
      opacity: set.borderOpacity ?? 1,
      ...(edges.radius > 0 ? { borderRadius: edges.radius } : {}),
    },
  };
}

/**
 * The image's read-only card: its picture once read and its placeholder until then.
 */
export const ImageCard = memo(function ImageCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const picture = block.picture;
  const url = picture?.state === "ready" ? picture.url : null;
  const fade = useArrivalFade(url !== null);
  const label = imageAlternative(block);
  const width = side(block.w);
  const height = side(block.h);
  if (url !== null) {
    const edges = pictureEdgeStyles(block, width, height);
    return (
      <div
        data-image-card=""
        data-state="ready"
        style={{ width, height, position: "relative", pointerEvents: "none" }}
      >
        {edges.ring === null ? null : <div data-image-border="" style={edges.ring} />}
        <div
          data-image-picture=""
          data-flip={mirrorTransform(block) === undefined ? undefined : flipText(block)}
          style={{ ...edges.picture, transform: mirrorTransform(block) }}
        >
          <img
            src={url}
            alt={label}
            draggable={false}
            style={{ ...pictureStyle(block.image?.crop), userSelect: "none", ...fade }}
          />
        </div>
      </div>
    );
  }
  const parts = placeholderParts(width);
  return (
    <div
      data-image-card=""
      data-state={picture?.state ?? "waiting"}
      role="img"
      aria-label={label}
      style={{
        width,
        height,
        position: "relative",
        boxSizing: "border-box",
        overflow: "hidden",
        background: "var(--muted)",
        border: "1px solid var(--border)",
        color: "var(--muted-foreground)",
        pointerEvents: "none",
      }}
    >
      <div data-image-placeholder="" style={PLACEHOLDER_CONTENT}>
        {parts.icon ? <Nui.Icon name="image" size="lg" /> : null}
        {parts.line
          ? <span dir="auto" style={LINE}>{placeholderText(block.text, picture)}</span>
          : null}
      </div>
    </div>
  );
});
