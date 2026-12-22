/**
 * @module
 * The kit's components for the app: buttons, fields, floating glass panels, a toolbar, a
 * context menu and a toast. Each wraps the shadcn/ui base in `src/base/` (Radix underneath)
 * and takes every style from the kit's tokens through Tailwind classes, so the app imports
 * these and never the base or Radix (docs/architecture/ui.md).
 */
import type { ReactNode } from "react";
import { Button as BaseButton } from "../base/components/button.tsx";
import {
  Dialog as BaseDialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../base/components/dialog.tsx";
import { Input } from "../base/components/input.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../base/components/tooltip.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../base/components/dropdown-menu.tsx";
import { cn } from "../base/lib/utils.ts";
import { Icon } from "./icon.tsx";

export { Icon };

/**
 * How a button looks: the one main action, an ordinary one, a quiet one, or a destructive one.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

/**
 * The base button's variant for each of ours.
 */
const BASE_VARIANTS = {
  primary: "default",
  secondary: "secondary",
  ghost: "ghost",
  danger: "destructive",
} as const;

/**
 * The text color of each of our variants that needs one past the base's, and the fill in the dark
 * theme. The base writes white on its destructive fill, which is 3:1 on the light red the dark theme
 * fills it with; the kit's destructive-foreground is 5.7:1 in light and 6.5:1 in dark (issue 1378).
 * The base also fills a destructive button at 60 percent in dark, which lets the page through and
 * leaves the dark text 3:1 on it, so the fill is the whole token there (issue 3702).
 */
const VARIANT_TEXT: Readonly<Partial<Record<ButtonVariant, string>>> = {
  danger: "text-destructive-foreground dark:bg-destructive",
};

/**
 * The glass of every floating panel: translucent, blurred and softly shadowed, from tokens.
 */
export const GLASS = "rounded-xl border border-glass-border bg-glass shadow-float " +
  "backdrop-blur-[var(--blur-glass)]";

/**
 * The surface of a context menu: a container, so the kit's radius-xl and float shadow in place
 * of the base's Tailwind defaults, which draw nothing (issue 1180).
 */
const MENU_SURFACE = "min-w-[var(--menu-width)] rounded-xl shadow-float";

/**
 * The surface of a dialog: the kit's lifted radius-2xl and overlay shadow.
 */
const DIALOG_SURFACE = "bg-card rounded-2xl shadow-overlay";

/**
 * Lets tooltips show; the app wraps everything in it once.
 */
export function KitProvider(props: { readonly children: ReactNode }): ReactNode {
  return <TooltipProvider delayDuration={400}>{props.children}</TooltipProvider>;
}

/**
 * A button with a label, and an optional icon before it.
 */
export function Button(
  props: {
    readonly children: ReactNode;
    readonly variant?: ButtonVariant;
    readonly icon?: string;
    readonly disabled?: boolean;
    readonly type?: "button" | "submit";
    readonly onClick?: () => void;
  },
): ReactNode {
  return (
    <BaseButton
      type={props.type ?? "button"}
      variant={BASE_VARIANTS[props.variant ?? "secondary"]}
      disabled={props.disabled === true}
      onClick={props.onClick}
      className={cn(
        "h-[var(--control-md)] cursor-default select-none",
        VARIANT_TEXT[props.variant ?? "secondary"],
      )}
    >
      {props.icon === undefined ? null : <Icon name={props.icon} size="sm" />}
      <span className="text-body-medium">{props.children}</span>
    </BaseButton>
  );
}

/**
 * A button that is only an icon. Its label is read aloud and shown as a tooltip.
 */
export function IconButton(
  props: {
    readonly icon: string;
    readonly label: string;
    readonly pressed?: boolean;
    readonly disabled?: boolean;
    readonly onClick?: () => void;
  },
): ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <BaseButton
          type="button"
          variant="ghost"
          size="icon"
          aria-label={props.label}
          aria-pressed={props.pressed}
          disabled={props.disabled === true}
          onClick={props.onClick}
          className="size-[var(--control-md)] cursor-default aria-pressed:bg-signal-soft aria-pressed:text-signal"
        >
          <Icon name={props.icon} size="md" />
        </BaseButton>
      </TooltipTrigger>
      <TooltipContent>
        <span className="text-caption">{props.label}</span>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A labeled text field, with a hint or an error under it.
 */
export function TextField(
  props: {
    readonly label: string;
    readonly value: string;
    readonly onChange: (value: string) => void;
    readonly hint?: string;
    readonly error?: string;
    readonly placeholder?: string;
    readonly autoFocus?: boolean;
  },
): ReactNode {
  const message = props.error ?? props.hint;
  return (
    <label className="grid w-full gap-1.5">
      <span className="text-label text-foreground">{props.label}</span>
      <Input
        value={props.value}
        placeholder={props.placeholder}
        autoFocus={props.autoFocus === true}
        aria-invalid={props.error !== undefined}
        spellCheck={false}
        className="h-[var(--control-md)] text-body"
        onChange={(event) => props.onChange(event.currentTarget.value)}
      />
      {message === undefined ? null : (
        <span
          className={`text-small break-all ${
            props.error === undefined ? "text-muted-foreground" : "text-destructive"
          }`}
        >
          {message}
        </span>
      )}
    </label>
  );
}

/**
 * A floating glass panel: chrome that sits over the board.
 */
export function Panel(
  props: { readonly children: ReactNode; readonly className?: string; readonly label?: string },
): ReactNode {
  return (
    <div className={cn(GLASS, props.className)} role="group" aria-label={props.label}>
      {props.children}
    </div>
  );
}

/**
 * A row or column of tool buttons in a glass panel.
 */
export function Toolbar(
  props: {
    readonly children: ReactNode;
    readonly label: string;
    readonly orientation?: "horizontal" | "vertical";
    readonly className?: string;
  },
): ReactNode {
  const vertical = props.orientation === "vertical";
  return (
    <div
      className={cn(GLASS, "flex gap-1 p-1", vertical && "flex-col", props.className)}
      role="toolbar"
      aria-label={props.label}
      aria-orientation={props.orientation ?? "horizontal"}
    >
      {props.children}
    </div>
  );
}

/**
 * One choice in a context menu.
 */
export interface MenuItem {
  readonly label: string;
  readonly icon?: string;
  /**
   * The keys that do the same, shown at the right ("Ctrl+Z").
   */
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly run: () => void;
}

/**
 * A context menu at a point on screen, opened by the caller (the canvas is not a DOM element
 * Radix can wrap). Choosing an item, pressing Escape or clicking away closes it.
 */
export function ContextMenu(
  props: {
    readonly x: number;
    readonly y: number;
    readonly items: readonly MenuItem[];
    readonly onClose: () => void;
  },
): ReactNode {
  return (
    <DropdownMenu open onOpenChange={(open) => open || props.onClose()} modal={false}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" className="fixed size-0" style={{ left: props.x, top: props.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={2}
        className={MENU_SURFACE}
      >
        {props.items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            disabled={item.disabled === true}
            variant={item.danger === true ? "destructive" : "default"}
            onSelect={() => item.run()}
            className="text-body-medium rounded-lg"
          >
            {item.icon === undefined
              ? <span className="size-[var(--icon-sm)]" />
              : <Icon name={item.icon} size="sm" />}
            {item.label}
            {item.shortcut === undefined ? null : (
              <DropdownMenuShortcut>
                <span className="text-caption">{item.shortcut}</span>
              </DropdownMenuShortcut>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A short message at the bottom of the window that goes away by itself.
 */
export function Toast(
  props: { readonly children: ReactNode; readonly tone?: "info" | "danger" },
): ReactNode {
  return (
    <div
      role="status"
      className={`text-body ${
        cn(
          GLASS,
          "fixed bottom-6 left-1/2 z-50 max-w-[var(--toast-width)] -translate-x-1/2 px-4 py-3",
          props.tone === "danger" ? "text-destructive" : "text-foreground",
        )
      }`}
    >
      {props.children}
    </div>
  );
}

/**
 * A dialog over the window, with a title, an optional line under it, its content and its
 * buttons at the bottom. Escape or a click outside closes it.
 */
export function Dialog(
  props: {
    readonly open: boolean;
    readonly title: string;
    readonly description?: string;
    readonly children?: ReactNode;
    readonly actions: ReactNode;
    readonly onClose: () => void;
  },
): ReactNode {
  return (
    <BaseDialog open={props.open} onOpenChange={(open) => open || props.onClose()}>
      <DialogContent className={DIALOG_SURFACE}>
        <DialogHeader>
          <DialogTitle className="text-heading">{props.title}</DialogTitle>
          {props.description === undefined ? null : (
            <DialogDescription>
              <span className="text-small">{props.description}</span>
            </DialogDescription>
          )}
        </DialogHeader>
        {props.children}
        <DialogFooter>{props.actions}</DialogFooter>
      </DialogContent>
    </BaseDialog>
  );
}
