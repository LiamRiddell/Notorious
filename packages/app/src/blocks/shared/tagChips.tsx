/**
 * @module
 * A block's tags as chips on its card (#231, ADR-0123): one row along its bottom edge, inside its
 * padding, each chip a pill in the tag's palette color with its name in the color's ink, the
 * sizes the copied image paints them at (`chipRow` in `@notorious/canvas`). A name longer than the
 * room is cut with an ellipsis; a name in another script, or one holding marks that would turn
 * the row around, is shown as written and kept to its own chip (`unicode-bidi: isolate`). The row
 * is drawn only by the card, from 35% up; far out the canvas leaves its room empty.
 */
import { type CSSProperties, memo, type ReactNode } from "react";
import {
  CHIP_FONT_SIZE,
  CHIP_GAP,
  CHIP_HEIGHT,
  CHIP_INSET,
  CHIP_PADDING,
  paletteToken,
  type SceneChip,
} from "@notorious/canvas";
import { useTranslate } from "../../language.ts";

/**
 * The row's box: along the bottom edge inside the padding, its chips left to right; raised by
 * `lift`, the author line's room when the sticky shows its author (ADR-0185).
 */
const ROW: CSSProperties = Object.freeze({
  position: "absolute",
  left: CHIP_INSET,
  right: CHIP_INSET,
  height: CHIP_HEIGHT,
  display: "flex",
  gap: CHIP_GAP,
  overflow: "hidden",
  pointerEvents: "none",
});

/**
 * One chip's look in its palette color.
 */
function chipStyle(color: string): CSSProperties {
  const token = paletteToken(color);
  return {
    flex: "0 1 auto",
    minWidth: 0,
    height: CHIP_HEIGHT,
    lineHeight: `${CHIP_HEIGHT}px`,
    padding: `0 ${CHIP_PADDING}px`,
    borderRadius: CHIP_HEIGHT / 2,
    fontSize: CHIP_FONT_SIZE,
    fontWeight: 500,
    background: `var(--${token})`,
    color: `var(--${token}-ink)`,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    unicodeBidi: "isolate",
  };
}

/**
 * The row of a block's chips, or nothing for a block with none.
 */
export const TagChips = memo(function TagChips(
  props: { readonly chips: readonly SceneChip[] | undefined; readonly lift?: number },
): ReactNode {
  const { chips } = props;
  const translate = useTranslate();
  if (chips === undefined || chips.length === 0) return null;
  return (
    <div
      style={{ ...ROW, bottom: CHIP_INSET + (props.lift ?? 0) }}
      data-tag-chips=""
      aria-label={translate("blockCard.tags")}
    >
      {chips.map((chip, index) => (
        <span
          key={`${index}:${chip.name}`}
          dir="auto"
          title={chip.name}
          style={chipStyle(chip.color)}
          data-tag-chip=""
        >
          {chip.name}
        </span>
      ))}
    </div>
  );
});
