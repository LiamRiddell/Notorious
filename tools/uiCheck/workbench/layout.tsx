/**
 * @module
 * Layout parts whose props take only the kit's token names, so a surface built from them cannot
 * hold an off-scale length, a physical edge or a text with no plan for being too long. They are
 * the generation side of the check: each prop answers a pitfall before the code is written.
 *
 * - Spacing is a step name (`"2"` is `var(--space-2)`); any other value is a type error (P1).
 * - Every `Text` names its `overflow`: `wrap`, `truncate` (which always carries the full text as
 *   the tooltip, `data-tip`) or `clamp-2` (P2).
 * - A `Row`'s children may shrink below their content (`min-width: 0`), so a long word wraps or
 *   truncates instead of pushing the row wider (P2, the classic flex overflow).
 * - `Actions` never shrinks its buttons: when the row is short of room it wraps them onto a line of
 *   their own, still at the end, primary last (P2, P15).
 * - Padding is block and inline, never left and right, so a mirrored page mirrors (P11).
 */
import type { CSSProperties, ReactNode } from "react";

/**
 * The kit's spacing steps by name.
 */
export type SpaceStep =
  | "0"
  | "0-5"
  | "1"
  | "1-5"
  | "2"
  | "2-5"
  | "3"
  | "4"
  | "5"
  | "6"
  | "8"
  | "10"
  | "12"
  | "16";

/**
 * The kit's type ramp, by class name.
 */
export type TextRole =
  | "body"
  | "body-medium"
  | "small"
  | "caption"
  | "label"
  | "group-label"
  | "mono-small";

/**
 * The text colors a surface may use, by role.
 */
export type TextTone = "default" | "muted" | "subtle" | "destructive" | "on-primary";

/**
 * What a text does when it is longer than its room.
 */
export type TextOverflow = "wrap" | "truncate" | "clamp-2";

const TONE_CLASS: Readonly<Record<TextTone, string>> = {
  default: "text-foreground",
  muted: "text-muted-foreground",
  subtle: "text-subtle-foreground",
  destructive: "text-destructive",
  "on-primary": "text-primary-foreground",
};

/**
 * A spacing step as the CSS value of its token.
 */
export function space(step: SpaceStep): string {
  return step === "0" ? "0px" : `var(--space-${step})`;
}

/**
 * The padding props every box takes: all sides, or block (top and bottom) and inline (start and
 * end) apart.
 */
export interface PaddingProps {
  readonly padding?: SpaceStep;
  readonly paddingBlock?: SpaceStep;
  readonly paddingInline?: SpaceStep;
}

/**
 * The padding props as logical CSS properties.
 */
function paddingStyle(props: PaddingProps): CSSProperties {
  const block = props.paddingBlock ?? props.padding;
  const inline = props.paddingInline ?? props.padding;
  return {
    ...(block === undefined ? {} : { paddingBlock: space(block) }),
    ...(inline === undefined ? {} : { paddingInline: space(inline) }),
  };
}

/**
 * A column of parts with one gap between each.
 */
export function Stack(
  props: PaddingProps & {
    readonly gap: SpaceStep;
    readonly align?: "stretch" | "start" | "center" | "end";
    readonly children: ReactNode;
  },
): ReactNode {
  const style: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: space(props.gap),
    alignItems: props.align === undefined || props.align === "stretch" ? "stretch" : props.align,
    minWidth: 0,
    ...paddingStyle(props),
  };
  return <div style={style}>{props.children}</div>;
}

/**
 * A row of parts with one gap between each; its parts may shrink below their content.
 */
export function Row(
  props: PaddingProps & {
    readonly gap: SpaceStep;
    readonly align?: "start" | "center" | "baseline" | "end";
    readonly justify?: "start" | "between" | "end";
    readonly wrap?: boolean;
    readonly children: ReactNode;
  },
): ReactNode {
  const justify = { start: "flex-start", between: "space-between", end: "flex-end" };
  const style: CSSProperties = {
    display: "flex",
    gap: space(props.gap),
    alignItems: props.align ?? "center",
    justifyContent: justify[props.justify ?? "start"],
    flexWrap: props.wrap === true ? "wrap" : "nowrap",
    minWidth: 0,
    ...paddingStyle(props),
  };
  return <div className="[&>*]:min-w-0" style={style}>{props.children}</div>;
}

/**
 * The part of a row that takes the room left over.
 */
export function Grow(props: { readonly children: ReactNode }): ReactNode {
  return <div style={{ flex: "1 1 0%", minWidth: 0 }}>{props.children}</div>;
}

/**
 * A row's buttons: never shrunk, at the end, wrapping onto their own line when room is short.
 * Give them primary last.
 */
export function Actions(
  props: { readonly gap?: SpaceStep; readonly children: ReactNode },
): ReactNode {
  const style: CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space(props.gap ?? "2"),
    flex: "0 0 auto",
    maxWidth: "100%",
  };
  return <div className="[&>*]:shrink-0" style={style}>{props.children}</div>;
}

/**
 * A surface: the kit's card, muted or popover ground with its border and radius.
 */
export function Box(
  props: PaddingProps & {
    readonly ground?: "card" | "muted" | "popover" | "none";
    readonly radius?: "md" | "lg" | "xl" | "2xl" | "island" | "dialog";
    readonly border?: boolean;
    readonly children: ReactNode;
  },
): ReactNode {
  const ground = props.ground ?? "none";
  const style: CSSProperties = {
    backgroundColor: ground === "none" ? undefined : `var(--${ground})`,
    borderRadius: props.radius === undefined ? undefined : `var(--radius-${props.radius})`,
    border: props.border === true ? "var(--stroke-hairline) solid var(--border)" : undefined,
    minWidth: 0,
    ...paddingStyle(props),
  };
  return <div style={style}>{props.children}</div>;
}

/**
 * A text in the kit's type ramp with a stated plan for being too long. A truncated text carries
 * its whole words as its tooltip, but a tooltip does not stand in for reading a name: names and
 * titles `wrap` or `clamp-2`, and `truncate` is for a secondary text that keeps most of its words.
 * A wrapping or clamped text wraps even inside a part that sets `white-space: nowrap`.
 */
export function Text(
  props: {
    readonly role: TextRole;
    readonly overflow: TextOverflow;
    readonly tone?: TextTone;
    readonly children: string;
  },
): ReactNode {
  const overflow = {
    wrap: "[overflow-wrap:anywhere]",
    truncate: "block truncate",
    "clamp-2": "line-clamp-2 [overflow-wrap:anywhere]",
  }[props.overflow];
  const className = `text-${props.role} ${TONE_CLASS[props.tone ?? "default"]} m-0 ${overflow}`;
  const tip = props.overflow === "wrap" ? {} : { "data-tip": props.children };
  const style: CSSProperties = props.overflow === "truncate" ? {} : { whiteSpace: "normal" };
  return <span className={className} style={style} {...tip}>{props.children}</span>;
}

/**
 * The props that make a kit control unavailable the way the kit's tools are: it keeps focus and
 * its pointer (so its tooltip can say why), announces `aria-disabled`, says why in
 * `data-tip-note`, and is drawn at the disabled opacity token. Spread them on the control:
 * `<Nui.Button {...unavailable(say("Already at the most zoom"))} />`.
 *
 * `aria-disabled` does not stop a press, so the control's handler returns early while it is
 * unavailable. Spread these props last, and pass no `style` of your own beside them, since the
 * spread replaces it.
 */
export function unavailable(reason: string): {
  readonly "aria-disabled": "true";
  readonly "data-tip-note": string;
  readonly style: CSSProperties;
} {
  return {
    "aria-disabled": "true",
    "data-tip-note": reason,
    style: { opacity: "var(--opacity-disabled)" },
  };
}
