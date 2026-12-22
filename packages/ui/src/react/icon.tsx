/**
 * @module
 * The React icon of the app's own components: one Phosphor drawing from the kit's set, at one of
 * five size tokens and the set's one weight (ADR-0473). The base library's parts draw their
 * marks through `baseIcons.tsx`, which calls this, so no part names a size in pixels or a weight.
 */
import type { ReactNode } from "react";
import { cn } from "../base/lib/utils.ts";
import { iconSvg } from "../icons.ts";

/**
 * An icon from the kit's set (ADR-0420), drawn at a kit size: xl (24) for the rail and the context
 * toolbar, lg (20) for 32 px tiles, md (18) in a control-md control or beside content, sm (16) for
 * menus and rows, xs (14) for badges and ticks. `filled` is the selected form of the same icon,
 * never another weight. The SVG is the kit's own, never text from a person or an agent.
 */
export function Icon(
  props: {
    readonly name: string;
    readonly size?: "xs" | "sm" | "md" | "lg" | "xl";
    readonly filled?: boolean;
    readonly label?: string;
    readonly className?: string;
  },
): ReactNode {
  const size = props.size ?? "md";
  // Whole class names, so Tailwind finds them in this file.
  const sizes = {
    xs: "size-[var(--icon-xs)]",
    sm: "size-[var(--icon-sm)]",
    md: "size-[var(--icon-md)]",
    lg: "size-[var(--icon-lg)]",
    xl: "size-[var(--icon-xl)]",
  };
  const svg = iconSvg({
    name: props.name,
    size,
    ...(props.filled === true ? { filled: true } : {}),
    ...(props.label === undefined ? {} : { label: props.label }),
  });
  return (
    <span
      className={cn(
        "inline-flex shrink-0 [&_svg]:size-full [&_svg]:fill-current",
        sizes[size],
        props.className,
      )}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
