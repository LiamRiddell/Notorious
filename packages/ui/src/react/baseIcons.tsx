/**
 * @module
 * The marks the shadcn base components draw (a menu's check and submenu chevron, a radio's dot,
 * a dialog's close), drawn from the kit's Phosphor set instead of the icon library the CLI writes
 * (ADR-0473). `tools/shadcnSync.ts` points the base files' icon import here when it copies them,
 * so the base files stay exactly as the CLI wrote them apart from their imports.
 */
import type { ReactNode } from "react";
import { Icon } from "./icon.tsx";

/**
 * What a base component passes a mark: its layout classes. A size class is dropped, since a mark
 * is drawn at its token's size.
 */
interface MarkProps {
  readonly className?: string;
}

/**
 * The class names of `className` that are not a size.
 */
function layoutClasses(className: string | undefined): string | undefined {
  const kept = (className ?? "").split(/\s+/).filter((name) => name !== "" && !/^size-/.test(name));
  return kept.length === 0 ? undefined : kept.join(" ");
}

/**
 * A check mark at `icon-sm`.
 */
export function CheckIcon(props: MarkProps): ReactNode {
  const className = layoutClasses(props.className);
  return <Icon name="check" size="sm" {...(className === undefined ? {} : { className })} />;
}

/**
 * A chevron pointing to the end, for a submenu, at `icon-sm`.
 */
export function ChevronRightIcon(props: MarkProps): ReactNode {
  const className = layoutClasses(props.className);
  return (
    <Icon
      name="chevron-right"
      size="sm"
      {...(className === undefined ? {} : { className })}
    />
  );
}

/**
 * A radio item's dot, the set's filled circle at `icon-xs`.
 */
export function CircleIcon(props: MarkProps): ReactNode {
  const className = layoutClasses(props.className);
  return <Icon name="dot" size="xs" {...(className === undefined ? {} : { className })} />;
}

/**
 * A dialog's close cross at `icon-sm`.
 */
export function XIcon(props: MarkProps): ReactNode {
  const className = layoutClasses(props.className);
  return <Icon name="x" size="sm" {...(className === undefined ? {} : { className })} />;
}
