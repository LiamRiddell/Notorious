/**
 * @module
 * A drawing's card above 35% (#167, ADR-0106): the same filled outline the canvas draws below it
 * (`strokeOutline`, perfect-freehand behind the canvas's own interface), as SVG in its box, in its
 * ink: the theme's foreground unless it names a color, opaque for the pen and at 35 percent for
 * the highlighter. A palette color is drawn in its fill or its ink, whichever stands out more on the
 * board, as the canvas draws it below 35%, so a stroke keeps its color across the swap (#3026).
 * Nothing in it takes the pointer, so a press beside the line reaches the board.
 */
import {
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { strokeInk } from "@notorious/model/blocks";
import { type CardBodyProps, cssColor, side } from "@notorious/app/plugin";
import { strokeOutlinePath } from "./strokeOutline.ts";
import { paletteStrokeColor } from "./strokeInkChoice.ts";

/**
 * A layout effect where there is a page to lay out, an ordinary one on a server, which has none.
 */
const useLayout = typeof document === "undefined" ? useEffect : useLayoutEffect;

/**
 * The page's theme and the board's background as one key: it changes when either does, and a
 * stroke's ink is chosen again then.
 */
function pageKey(host: Element | null): string {
  const dark = typeof matchMedia === "function" &&
    matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = document.documentElement.getAttribute("data-theme") ?? "";
  return `${theme}|${dark}|${host?.getAttribute("data-ground") ?? ""}|${
    host?.getAttribute("style") ?? ""
  }`;
}

/**
 * The CSS color a stroke named `color` is drawn in at `opacity`: a palette color in its own hue, its
 * lightness moved as far as it takes to stand out, as the canvas draws it (`paletteStrokeColor`,
 * read from the page's tokens as `host` sees them), a custom color as it is, and the board's ink
 * for none.
 */
function useStrokeColor(
  color: string | undefined,
  host: RefObject<SVGElement | null>,
  opacity: number,
): string {
  const stored = cssColor(color) ?? "var(--ground-ink, var(--card-foreground))";
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  useLayout(() => {
    const element = host.current;
    if (element === null) return;
    const choose = () => {
      const style = getComputedStyle(element);
      setChosen(paletteStrokeColor(color, (name) => style.getPropertyValue(name), opacity));
    };
    choose();
    // The theme changes on the root's `data-theme` and on the system's color scheme.
    if (typeof MutationObserver === "undefined" || typeof matchMedia !== "function") return;
    const board = element.closest(".nui-canvas");
    let key = pageKey(board);
    const again = () => {
      const now = pageKey(board);
      if (now === key) return;
      key = now;
      choose();
    };
    const watch = new MutationObserver(again);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    if (board !== null) {
      watch.observe(board, { attributes: true, attributeFilter: ["data-ground", "style"] });
    }
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    // The scheme's own handler slot: the card owns no listeners of its own (ADR-0417).
    scheme.onchange = again;
    return () => {
      watch.disconnect();
      scheme.onchange = null;
    };
  }, [color, host, opacity]);
  return chosen ?? stored;
}

/**
 * The drawing's read-only card.
 */
export const StrokeCard = memo(function StrokeCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const w = side(block.w);
  const h = side(block.h);
  const { opacity } = strokeInk(block);
  const surface = useRef<SVGSVGElement>(null);
  const fill = useStrokeColor(block.style.border, surface, opacity);
  return (
    <svg
      ref={surface}
      data-stroke-card=""
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      style={{ display: "block", overflow: "visible", pointerEvents: "none" }}
      aria-hidden="true"
    >
      <path d={strokeOutlinePath(block)} fill={fill} fillOpacity={opacity} />
    </svg>
  );
});
