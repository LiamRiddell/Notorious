/**
 * @module
 * The small parts every view of the overlay shares (ADR-0618): an icon button with its tooltip, the
 * clock that ticks only while a run is going, the presence of a surface that must be drawn during its
 * exit, and the agent's words drawn from a small safe Markdown. All are made of the kit's own
 * components and tokens.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { TooltipController } from "@notorious/ui";
import { inlinePieces } from "./conversation.ts";
import { parseBlocks } from "../markdown.ts";
import { Nui } from "./kitInstance.ts";

/**
 * What an icon button needs: an icon, the one name it is announced and shown by (its tooltip says
 * the same words), and what pressing it does.
 */
export interface IconActionProps {
  readonly icon: string;
  readonly label: string;
  readonly onPress: () => void;
  /**
   * The shortcut, as the kit writes it ("Alt Shift F"), shown in the tooltip and named on the button.
   */
  readonly kbd?: string;
  /**
   * The button is a toggle that is on now.
   */
  readonly pressed?: boolean;
  /**
   * Why the action cannot be used now: the button stays a target, dimmed, and the tooltip says why.
   */
  readonly unavailable?: string | undefined;
  readonly variant?: "ghost" | "outline" | "default";
  readonly size?: "icon-sm" | "icon";
  readonly side?: "top" | "bottom" | "left" | "right";
}

/**
 * A round icon button with a tooltip, in the kit's own button. The tooltip follows the app's one
 * controller: it shows after the hover delay (at once within the grace after another, at once on a
 * key focus) and hides on leave, press, a key and Escape. The kit's Tooltip draws a bubble only while
 * it is open, so a part that is not hovered shows its trigger alone.
 */
export function IconAction(props: IconActionProps): ReactNode {
  const reason = props.unavailable;
  const unavailable = reason !== undefined;
  const [shown, setShown] = useState(false);
  const controller = useRef<TooltipController | undefined>(undefined);
  if (controller.current === undefined) {
    controller.current = new TooltipController((id) => setShown(id !== null));
  }
  useEffect(() => () => controller.current?.close(), []);
  const tooltip = controller.current;
  return (
    <span
      className="icon-action"
      onPointerEnter={() => tooltip.hover(props.label)}
      onPointerLeave={() => tooltip.leave()}
      onPointerDown={() => tooltip.press()}
      onKeyDown={(event) => event.key === "Escape" ? tooltip.escape() : tooltip.key()}
      onFocus={(event) => {
        if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) {
          tooltip.focus(props.label);
        }
      }}
      onBlur={() => tooltip.leave()}
    >
      <Nui.Tooltip
        label={unavailable ? `${props.label}: ${reason}` : props.label}
        {...(props.kbd === undefined || unavailable ? {} : { kbd: props.kbd })}
        side={props.side ?? "bottom"}
        open={shown}
      >
        <Nui.Button
          variant={props.variant ?? "ghost"}
          size={props.size ?? "icon-sm"}
          icon={props.icon}
          label={props.label}
          open={props.pressed === true}
          unavailable={unavailable}
          onClick={() => {
            if (!unavailable) props.onPress();
          }}
        />
      </Nui.Tooltip>
    </span>
  );
}

/**
 * The time now in milliseconds, read again every `everyMs` while `active` and not at all otherwise, so
 * a thread with no run costs no timer. The timer is cleared when the part goes.
 */
export function useNow(active: boolean, everyMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs]);
  return now;
}

/**
 * Keeps a surface drawn for `exitMs` after it stops being open, so its exit can play. `mounted` says
 * to draw it, `closing` says it is leaving. Opening again during the exit cancels it and starts from
 * where the surface is; the timer is cleared when the part goes.
 */
export function usePresence(open: boolean, exitMs: number): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(timer.current);
    if (open) {
      setMounted(true);
      return;
    }
    timer.current = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(timer.current);
  }, [open, exitMs]);
  return { mounted: open || mounted, closing: !open && mounted };
}

/**
 * The words of one line: plain text, with `code`, bold and italic drawn as text in their own element.
 */
function Inline(props: { readonly text: string }): ReactNode {
  return (
    <>
      {inlinePieces(props.text).map((piece, index) =>
        piece.kind === "code"
          ? <code key={index}>{piece.text}</code>
          : piece.kind === "bold"
          ? <strong key={index}>{piece.text}</strong>
          : piece.kind === "italic"
          ? <em key={index}>{piece.text}</em>
          : piece.text
      )}
    </>
  );
}

/**
 * Claude's words, drawn from a small safe Markdown: paragraphs, headings, lists and fenced code.
 * Every piece is text in an element this function names, so script-shaped words stay words.
 */
export function Words(props: { readonly text: string }): ReactNode {
  return (
    <div className="words">
      {parseBlocks(props.text).map((block, index) => {
        if (block.type === "code") {
          return (
            <pre className="code-block" key={index}>
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === "list") {
          const Tag = block.ordered ? "ol" : "ul";
          return (
            <Tag className="md-list" key={index}>
              {block.items.map((item, at) => (
                <li key={at}>
                  <Inline text={item} />
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p className={block.type === "heading" ? "md-heading" : "paragraph"} key={index}>
            <Inline text={block.text} />
          </p>
        );
      })}
    </div>
  );
}

/**
 * Reads a duration token such as `--duration-swap` from an element, in milliseconds, so an exit
 * lasts as long as the kit's own motion; `fallback` when the page does not define it.
 */
export function tokenDuration(element: Element, name: string, fallback: number): number {
  const view = element.ownerDocument.defaultView;
  const raw = view?.getComputedStyle(element).getPropertyValue(name).trim() ?? "";
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith("ms") ? value : value * 1_000;
}

/**
 * What a pick is about, in two lines that never wrap: the words a person reads ("Button · Get
 * started") and, under them, the exact path a tool finds it by. The whole path is also the hover
 * title, so a long one is read in full without growing the surface.
 */
export function AboutWords(
  props: { readonly label: string; readonly detail: string; readonly className: string },
): ReactNode {
  return (
    <div className={`about-words ${props.className}`} title={props.detail}>
      <span className="about-label">{props.label}</span>
      <span className="about-detail">{props.detail}</span>
    </div>
  );
}
