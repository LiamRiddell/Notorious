/**
 * @module
 * What a block header's name pill looks like in each state (design specification 3.3). The
 * canvas's ground has one hover fill and one pressed fill (2.1.12), so the pill takes them from
 * the kit's tokens and nothing else:
 *
 * | State | Pill | Title and icon |
 * | --- | --- | --- |
 * | Rest | `card`, edge `block-header-edge` | `muted-foreground` (`subtle-foreground` for the kind's name when untitled) |
 * | Block hovered | as at rest | `foreground` |
 * | Title hovered | as at rest, with `accent` behind the title only | `foreground` |
 * | Title pressed | as at rest, with `accent-pressed` behind the title only | `foreground` |
 * | Selected | `selection-soft`, edge `selection` | title `foreground`, icon `selection` |
 * | A kind's tone (a diagram's blue) | as the state it is in | icon `tone-<tone>-fg`, until selected |
 * | Selected and pressed | `selection-soft-pressed` | as selected |
 * | Focus visible | the one focus ring round the pill | as the state under it |
 * | Held by someone else | edge in the holder's color, whatever else it is | as the state under it |
 * | Found by the find bar | edge `find-match`, the current match one pixel heavier | as the state under it |
 *
 * The pill changes color over `duration-fast` on `ease-standard` and under reduced motion at once,
 * as the kit does for every control (color is not movement, so it is kept).
 */
import type { HeaderTone } from "@notorious/model/blocks";
import type { HeaderMarks } from "./headerMarks.ts";
import { ACTION_FOCUS_RING, FORCED_COLORS_OUTLINE } from "./headerStyles.ts";

/**
 * How the pointer touches a name pill: not at all, over it, or pressed on it.
 */
export type TitleTouch = "none" | "hover" | "press";

/**
 * Everything the pill's look depends on, as the layer knows it for one block.
 */
export interface PillLook {
  /**
   * Whether the header's action pill shows: the block is selected or under the pointer.
   */
  readonly shown: boolean;
  /**
   * Whether the block is selected, which gives the pill the selection's look.
   */
  readonly selected: boolean;
  /**
   * Whether the pointer is over the block, its body or its header, and it is not selected.
   */
  readonly hovered: boolean;
  /**
   * How the pointer touches the pill itself.
   */
  readonly title: TitleTouch;
  /**
   * Whether the keyboard is on the block, so the pill takes the focus ring.
   */
  readonly focused: boolean;
}

/**
 * The look of a pill no one is touching: at rest.
 */
export const RESTING_LOOK: PillLook = Object.freeze({
  shown: false,
  selected: false,
  hovered: false,
  title: "none",
  focused: false,
});

/**
 * A look from a bare "highlighted" answer, as the layer was first asked: highlighted is selected
 * and shown, the other is at rest. A full look is kept as it is.
 */
export function pillLook(look: boolean | PillLook): PillLook {
  if (typeof look !== "boolean") return look;
  return look ? { ...RESTING_LOOK, shown: true, selected: true } : RESTING_LOOK;
}

/**
 * The colors of a header's pill and its icon for `look`: see the table above.
 */
export function headerColors(
  label: {
    readonly placeholder: boolean;
    readonly tone?: HeaderTone | null;
    readonly marks?: HeaderMarks;
  },
  look: boolean | PillLook,
): { readonly pill: Record<string, string>; readonly iconColor: string } {
  const state = pillLook(look);
  // Someone else holding the block gives the edge their color; the find bar's match gives it its
  // own; neither changes what is inside the pill.
  const holder = label.marks?.holder ?? null;
  const found = label.marks !== undefined && label.marks.find !== "none";
  const edge = holder !== null ? holder.color : found ? "var(--find-match)" : null;
  // A selected pill takes the selection's look whole, the icon included, whatever the tone.
  if (state.selected) {
    return {
      pill: {
        background: state.title === "press"
          ? "var(--selection-soft-pressed)"
          : "var(--selection-soft)",
        borderColor: holder === null ? "var(--selection)" : holder.color,
        color: "var(--foreground)",
      },
      iconColor: "var(--selection)",
    };
  }
  // At rest or lit: the title is muted unless lit, and the icon is the kind's tone when it has one.
  const lit = state.hovered || state.title !== "none";
  const muted = label.placeholder ? "var(--subtle-foreground)" : "var(--muted-foreground)";
  return {
    pill: {
      background: "var(--card)",
      borderColor: edge ?? "var(--block-header-edge)",
      color: lit && !label.placeholder ? "var(--foreground)" : muted,
    },
    iconColor: label.tone
      ? `var(--tone-${label.tone}-fg)`
      : lit
      ? "var(--foreground)"
      : "var(--muted-foreground)",
  };
}

/**
 * The ground behind the title only (§3.1, Title hover pill): `accent` while the pointer is over
 * the title, `accent-pressed` while it presses it, clear otherwise and always on a selected pill,
 * whose whole fill already says so.
 */
export function titleGround(look: boolean | PillLook): string {
  const state = pillLook(look);
  if (state.selected) return "transparent";
  if (state.title === "press") return "var(--accent-pressed)";
  return state.title === "hover" ? "var(--accent)" : "transparent";
}

/**
 * The pill's ring: the one focus ring over its shadow while the keyboard is on the block, else its
 * shadow alone. Forced colors drop shadows, so a clear outline is drawn in the system's color.
 */
export function pillRing(look: PillLook, marks?: HeaderMarks): Record<string, string> {
  // The current find match is one pixel heavier than the rest (§3.3): a second edge outside the
  // first.
  const shadow = marks?.find === "current"
    ? "0 0 0 1px var(--find-match), var(--shadow-xs)"
    : "var(--shadow-xs)";
  return look.focused
    ? { boxShadow: `${ACTION_FOCUS_RING}, ${shadow}`, outline: FORCED_COLORS_OUTLINE }
    : { boxShadow: shadow, outline: "none" };
}
