/**
 * @module
 * A kit `Select` that opens (#1735, #3005). The kit's Select is drawn from its `open` prop and keeps
 * no open state of its own, so a Select given no `open` and no `onClick` never shows its list. This
 * wrapper keeps the state: a press, Enter, Space or an arrow on the trigger opens the list, a choice
 * or Tab closes it, Escape closes it and gives the keyboard back to the trigger without reaching
 * the dialog behind it, and a press anywhere else only closes it (the press and the click after it
 * are swallowed, so a scrim never dismisses the dialog under a list). The kit draws a closed Select
 * as the trigger alone and an open one inside a box, so the trigger is drawn anew with every open
 * and close: the keyboard is placed again after each draw, never before it. The kit's own option
 * rows carry the arrows, Home, End, Enter and Space.
 */
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { foreignEvent } from "./keyboard/eventOrigin.ts";

/**
 * What a Select that opens takes: everything the kit's Select takes but the open state.
 */
export type OpenSelectProps = Omit<ComponentProps<typeof Nui.Select>, "open">;

/**
 * Whether a key on the trigger asks for the list: an arrow down or up, as a select box does. Enter
 * and Space press the button, which opens it.
 */
export function opensList(key: string): boolean {
  return key === "ArrowDown" || key === "ArrowUp";
}

/**
 * The trigger of the Select in `box`, as the kit draws it now.
 */
function triggerIn(box: RefObject<HTMLElement | null>): HTMLElement | null {
  return box.current?.querySelector<HTMLElement>('[role="combobox"]') ?? null;
}

/**
 * The option the keyboard enters the list on: the chosen one, else the first the person can choose.
 */
function entryRowIn(box: RefObject<HTMLElement | null>): HTMLElement | null {
  return box.current?.querySelector<HTMLElement>(
    '[role="option"][tabindex="0"]',
  ) ?? null;
}

/**
 * Swallows the press that closes the list and the click that follows it, so what lies under the
 * press (a dialog's scrim, a button) is not pressed too. The click absorber lasts for the click
 * of this press only: it goes at the next turn after the press is let go.
 */
function swallowPress(event: PointerEvent): void {
  event.preventDefault();
  event.stopPropagation();
  const absorb = (click: MouseEvent) => {
    click.preventDefault();
    click.stopPropagation();
  };
  const release = () => {
    globalThis.removeEventListener("pointerup", release, true);
    globalThis.removeEventListener("pointercancel", release, true);
    globalThis.addEventListener("click", absorb, true);
    setTimeout(() => globalThis.removeEventListener("click", absorb, true), 0);
  };
  globalThis.addEventListener("pointerup", release, true);
  globalThis.addEventListener("pointercancel", release, true);
}

/**
 * The window listener that closes an open list on Escape, ahead of the dialog behind it. It ignores
 * a press that came out of a tool's shadow root (ADR-0566 addendum).
 */
export function listEscapeListener(close: () => void): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (foreignEvent(event) || event.key !== "Escape") return;
    // The list closes, not the dialog behind it.
    event.stopPropagation();
    event.preventDefault();
    close();
  };
}

/**
 * The open state of one list in `box`: whether it is shown (never while it has nothing to list),
 * how to open it with the keyboard in it or with the press, and how to close it. While it is shown
 * a press outside the box and Escape close it, and the keyboard is placed after each draw.
 */
function useOpenList(box: RefObject<HTMLElement | null>, listed: boolean) {
  const [shown, setShown] = useState(false);
  const open = shown && listed;
  const into = useRef(false);
  const back = useRef(false);
  useLayoutEffect(() => {
    if (open) {
      (into.current ? entryRowIn(box) : triggerIn(box))?.focus();
      into.current = false;
    } else if (back.current) {
      back.current = false;
      triggerIn(box)?.focus();
    }
  }, [open, box]);
  // A list that has nothing to list is not open, and is not open again when options come back.
  useEffect(() => {
    if (!listed) setShown(false);
  }, [listed]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const inside = event.target instanceof Node &&
        box.current?.contains(event.target) === true;
      if (inside) return;
      swallowPress(event);
      setShown(false);
    };
    const escape = listEscapeListener(() => {
      back.current = true;
      setShown(false);
    });
    globalThis.addEventListener("pointerdown", outside, true);
    globalThis.addEventListener("keydown", escape, true);
    return () => {
      globalThis.removeEventListener("pointerdown", outside, true);
      globalThis.removeEventListener("keydown", escape, true);
    };
  }, [open, box]);
  return {
    open,
    show(keyboard: boolean) {
      into.current = keyboard;
      setShown(true);
    },
    close(refocus: boolean) {
      back.current = refocus;
      setShown(false);
    },
  };
}

/**
 * The height an open list's box must keep so the list sits inside what scrolls, in pixels: from the
 * top of the box to the foot of the list, never less than the box's own height. The kit draws an
 * open list on top of what follows it, so inside a dialog's scrolling body the list was cut at the
 * body's foot; a box this tall makes the body grow to hold the list.
 */
export function roomForList(boxTop: number, boxHeight: number, listBottom: number): number {
  if (![boxTop, boxHeight, listBottom].every(Number.isFinite)) return Math.max(0, boxHeight);
  return Math.max(boxHeight, Math.ceil(listBottom - boxTop));
}

/**
 * Keeps `box` tall enough for its open list while `open`, and as the kit draws it when closed.
 */
function useRoomForList(box: RefObject<HTMLElement | null>, open: boolean): void {
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    element.style.minHeight = "";
    const list = element.querySelector<HTMLElement>(".nui-select__list");
    if (!open || list === null) return;
    const own = element.getBoundingClientRect();
    const room = roomForList(own.top, own.height, list.getBoundingClientRect().bottom);
    element.style.minHeight = `${room}px`;
    // The scrolling body grows with the box; a list near its foot is brought into view.
    list.scrollIntoView({ block: "nearest" });
    return () => {
      element.style.minHeight = "";
    };
  }, [open, box]);
}

/**
 * A kit Select that opens its list when pressed and closes it on a choice, Tab, Escape or a press
 * outside it.
 */
export function OpenSelect(props: OpenSelectProps): ReactNode {
  const { onValueChange, onClick, ...rest } = props;
  const box = useRef<HTMLDivElement | null>(null);
  const list = useOpenList(box, Nui.Select.options(props.options).length > 0);
  useRoomForList(box, list.open);
  // Read on the box, since the kit's trigger takes no key handler.
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const onTrigger = event.target instanceof Element &&
      event.target.matches('[role="combobox"]');
    // Tab commits nothing and leaves: the list closes and the keyboard moves on.
    if (event.key === "Tab" && list.open) return list.close(false);
    if (!onTrigger || !opensList(event.key)) return;
    event.preventDefault();
    // On an open list an arrow goes into it, on a closed one it opens it with the keyboard in it.
    if (list.open) entryRowIn(box)?.focus();
    else list.show(true);
  };
  return (
    <div
      ref={box}
      className="relative [&_.nui-select\_\_root]:min-w-[calc(var(--space-unit)*48)]"
      onKeyDown={keys}
    >
      <Nui.Select
        {...rest}
        open={list.open}
        onClick={(event) => {
          onClick?.(event);
          // A click with no pointer behind it (Enter or Space on the button) goes into the list.
          if (list.open) list.close(true);
          else list.show(event.detail === 0);
        }}
        onValueChange={(chosen) => {
          // The keyboard stays with the control, as after any choice.
          list.close(true);
          onValueChange?.(chosen);
        }}
      />
    </div>
  );
}
