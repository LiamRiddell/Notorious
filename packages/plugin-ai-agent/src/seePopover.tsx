/**
 * @module
 * "What the agent can see" (agent chat step 5, docs/features/agent-chat.md section 5.21): the eye
 * button at the end of the chip row and the non-modal popover it opens above the composer, in three
 * groups, Sent with your next message, What it may do and Never sent. Every line is made from the
 * same chips and send context `app.chat.send` will send (`chatContextSee.ts`), so the popover can
 * not say more than goes. Opening moves the keyboard into it; Escape closes it first, before the
 * chat leaves, and gives the keyboard back to the button; a press outside closes it. It enters and
 * leaves with the menu motion, and under reduced motion it is there or not.
 */
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { animateSurface } from "@notorious/ui/motion";
import { useTranslate } from "./aiAgentWords.ts";
import type { ContextChipData, ContextInput, DerivedContext } from "./chatContext.ts";
import { seeGroups, seeLineText } from "./chatContextSee.ts";

/**
 * The eye button: a ghost icon button, pressed while the popover is open.
 */
export function SeeButton(
  props: {
    readonly open: boolean;
    readonly onPress: () => void;
    readonly anchor: RefObject<HTMLSpanElement | null>;
    readonly controls: string;
  },
): ReactNode {
  const translate = useTranslate();
  const name = translate("agentChat.see.button");
  return (
    <span ref={props.anchor} className="inline-flex">
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="eye"
        aria-label={name}
        data-tip={name}
        data-chat-see=""
        aria-haspopup="dialog"
        aria-expanded={props.open}
        aria-controls={props.open ? props.controls : undefined}
        data-state={props.open ? "open" : "closed"}
        onClick={props.onPress}
      />
    </span>
  );
}

/**
 * One group of the popover: a heading and its lines.
 */
function Group(props: { readonly heading: string; readonly lines: readonly string[] }): ReactNode {
  return (
    <section data-see-group="" className="flex flex-col gap-[var(--space-1)]">
      <h3 className="m-0 text-[length:var(--text-group-label-size)] leading-[var(--text-group-label-line)] font-medium text-muted-foreground">
        {props.heading}
      </h3>
      {props.lines.map((line, index) => (
        <p
          key={index}
          data-see-line=""
          dir="auto"
          className="m-0 text-[length:var(--text-small-size)] leading-[var(--text-small-line)] text-popover-foreground"
        >
          {line}
        </p>
      ))}
    </section>
  );
}

/**
 * The popover, over the composer's top edge at its width.
 */
export function SeePopover(
  props: {
    readonly id: string;
    readonly derived: DerivedContext;
    readonly input: ContextInput;
    readonly chips: readonly ContextChipData[];
    readonly onClose: (restoreFocus: boolean) => void;
    /**
     * Whether the popover is on its way out: it runs its exit, then says it is gone.
     */
    readonly closing: boolean;
    readonly onGone: () => void;
    readonly outside: RefObject<HTMLElement | null>;
  },
): ReactNode {
  const translate = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current === null) return;
    box.current.focus({ preventScroll: true });
    void animateSurface(box.current, "menu.enter");
  }, []);
  const wasClosing = useRef(false);
  useEffect(() => {
    if (box.current === null) return;
    if (props.closing) {
      wasClosing.current = true;
      void animateSurface(box.current, "menu.exit").then(props.onGone);
    } else if (wasClosing.current) {
      // Opened again while it was leaving: it comes back in, and is not left at its exit's end.
      wasClosing.current = false;
      void animateSurface(box.current, "menu.enter");
    }
  }, [props.closing]);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (box.current?.contains(target) || props.outside.current?.contains(target)) return;
      props.onClose(false);
    };
    globalThis.addEventListener("pointerdown", away, true);
    return () => globalThis.removeEventListener("pointerdown", away, true);
  }, [props.onClose, props.outside]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    props.onClose(true);
  };
  const groups = seeGroups(props.derived, props.input);
  return (
    <div
      ref={box}
      id={props.id}
      role="dialog"
      aria-modal="false"
      aria-label={translate("agentChat.see.button")}
      tabIndex={-1}
      data-see-popover=""
      onKeyDown={onKeyDown}
      className="absolute inset-x-0 bottom-full z-[var(--z-float)] mb-[var(--space-2)] flex flex-col gap-[var(--space-2)] rounded-[var(--radius-island)] border-[length:var(--stroke-hairline)] border-solid border-border bg-popover px-[var(--space-4)] py-[var(--space-3)] text-popover-foreground shadow-float outline-none"
    >
      <Group
        heading={translate("agentChat.see.sent")}
        lines={groups.sent.map((line) => seeLineText(line, translate))}
      />
      <Group
        heading={translate("agentChat.see.may")}
        lines={groups.may.map((line) => seeLineText(line, translate))}
      />
      <Group
        heading={translate("agentChat.see.never")}
        lines={[translate("agentChat.see.neverList")]}
      />
    </div>
  );
}
