/**
 * @module
 * A card's text with its marks (#170, ADR-0121): the text cut where its marks change, each piece
 * a span drawn with the marks over it, as React text, never markup, so script-shaped text stays
 * characters. A text with no marks is the text itself, so a plain card draws exactly as before.
 */
import type { ReactNode } from "react";
import type { TextMark } from "@notorious/model/blocks";
import { type MarkCss, markCss } from "./markLook.ts";

/**
 * The props of a marked text: the text, its marks, and where the part drawn starts, the marks
 * counted from the text's start.
 */
export interface MarkedTextProps {
  readonly text: string;
  readonly marks?: readonly TextMark[] | undefined;
  readonly from?: number;
}

/**
 * One piece's CSS: every mark over it, their lines drawn together.
 */
function pieceCss(marks: readonly TextMark[]): MarkCss {
  const lines: string[] = [];
  let css: MarkCss = {};
  for (const mark of marks) {
    const look = markCss(mark.mark, mark.value ?? true);
    if (typeof look.textDecorationLine === "string") lines.push(look.textDecorationLine);
    css = { ...css, ...look };
  }
  return lines.length === 0 ? css : { ...css, textDecorationLine: [...new Set(lines)].join(" ") };
}

/**
 * A text drawn with its marks, from `from` on.
 */
export function MarkedText(props: MarkedTextProps): ReactNode {
  const { text, from = 0 } = props;
  const marks = props.marks ?? [];
  if (marks.length === 0) return text.slice(from);
  const clamp = (at: number) => Math.min(text.length, Math.max(from, at));
  const cuts = [
    ...new Set([from, text.length, ...marks.flatMap((mark) => [clamp(mark.from), clamp(mark.to)])]),
  ]
    .sort((left, right) => left - right);
  return cuts.slice(0, -1).map((at, index) => {
    const end = cuts[index + 1] ?? text.length;
    const over = marks.filter((mark) => mark.from <= at && mark.to >= end);
    const piece = text.slice(at, end);
    if (over.length === 0) return piece;
    const link = over.find((mark) => mark.mark === "link")?.value;
    return (
      <span
        key={at}
        style={pieceCss(over)}
        {...(link === undefined ? {} : { title: link, "data-link": link })}
      >
        {piece}
      </span>
    );
  });
}
