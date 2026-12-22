/**
 * @module
 * The cursor chat box (#985, ADR-0238, ADR-0485): a one row card at the cursor, never a bare field,
 * where the person types a short message (Enter or its Send arrow sends, Escape or Close dismisses,
 * the card entering and leaving as a composer does), and then their own message in a bubble in their
 * cursor color until it fades, as it does for everyone else. The box is the person's own view of
 * what `app.view.say` does; the message itself travels in presence and is stored nowhere. The
 * input is limited to MAX_CHAT characters, and a message is shown as plain text.
 */
import { memo, type ReactNode, useEffect, useRef, useState } from "react";
import { MAX_CHAT } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { DURATION } from "@notorious/ui/motion";
import {
  type BoardViewProps,
  cssHex,
  fadeBubble,
  inSlice,
  peerTextColor,
  prefersReducedMotion,
  sessionColor,
  useBoardStore,
} from "@notorious/app/plugin";
import { useTranslate } from "./presenceWords.ts";
import { SHOWN_PRESENCE, usePresenceShown } from "./presenceShown.ts";

/**
 * The box at the pointer's place: the input while typing, the sent message after. Enter runs
 * `app.view.say` with the text; Escape closes the input.
 */
export const ChatBox = memo(function ChatBox(
  props: BoardViewProps,
): ReactNode {
  const box = usePresenceShown().chat;
  const own = useBoardStore((state) => state.own);
  const field = useRef<HTMLDivElement>(null);
  const typing = box?.phase === "typing";
  const [leaving, setLeaving] = useState(false);
  // The card leaves over `duration-swap` before it is taken off the board; with reduced motion it
  // goes at once.
  const dismiss = () => {
    if (prefersReducedMotion()) return SHOWN_PRESENCE.change({ chat: null });
    setLeaving(true);
    setTimeout(() => {
      setLeaving(false);
      SHOWN_PRESENCE.change({ chat: null });
    }, DURATION["duration-swap"]);
  };
  useEffect(() => {
    if (typing) field.current?.querySelector("input")?.focus();
  }, [typing, box?.at.x, box?.at.y]);
  if (box === null) return null;
  const place = { left: box.at.x + 12, top: box.at.y + 20 };
  if (!typing) {
    const color = sessionColor(own?.session ?? "");
    return (
      <div
        data-chat-sent=""
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed z-[var(--z-raised)] max-w-[calc(var(--space-unit)*56)] rounded-lg px-[var(--space-2)] py-[var(--space-1)] text-body break-words whitespace-pre-wrap shadow-float"
        style={{
          ...place,
          background: color,
          color: cssHex(peerTextColor(Number.parseInt(color.slice(1), 16))),
        }}
        ref={fadeBubble}
        key={box.text}
      >
        {box.text}
      </div>
    );
  }
  return (
    <div
      ref={field}
      data-chat-input=""
      data-region="chat"
      data-elevation="raised"
      data-leaving={leaving ? "" : undefined}
      className="nui-composer nui-float fixed z-[var(--z-raised)]"
      style={place}
      // Keys typed here are the message's, not the board's shortcuts; F6 and Shift+F6 still go to
      // the next and the previous region, which the board's keys do not do from a text field
      // (design specification 4.19).
      onKeyDown={(event) => {
        event.stopPropagation();
        const command = chatRegionCommand(event);
        if (command === null) return;
        event.preventDefault();
        props.run({ command, input: {} });
      }}
    >
      <ChatRow
        send={(text) => props.run({ command: "app.view.say", input: { text } })}
        close={dismiss}
      />
    </div>
  );
});

/**
 * The region command a key press in the chat box runs: F6 the next region and Shift+F6 the one
 * before, with no other modifier, so the keyboard is never held in the box (Escape and Close
 * dismiss it). Null for every other key, which is the message's.
 */
export function chatRegionCommand(
  press: {
    readonly key: string;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
  },
): "app.region.next" | "app.region.previous" | null {
  if (press.key !== "F6" || press.ctrlKey || press.altKey || press.metaKey) return null;
  return press.shiftKey ? "app.region.previous" : "app.region.next";
}

/**
 * The one row of the chat box, drawn once its words have arrived.
 */
const ChatRow = inSlice("fields", ChatRowLine);

/**
 * The one row of the chat box (ADR-0485): its field on the canvas text face, a Send arrow inside the
 * card, dimmed while the field is empty, and Close. Enter sends; Escape or Close asks the box to
 * dismiss it, which it does over the exit the kit gives a composer.
 * It takes the keyboard as it appears, which may be after the box does while its words arrive.
 */
function ChatRowLine(
  props: { readonly send: (text: string) => void; readonly close: () => void },
): ReactNode {
  const translate = useTranslate();
  const [text, setText] = useState("");
  const sendable = text.trim() !== "";
  const dismiss = props.close;
  const send = () => {
    if (sendable) props.send(text);
  };
  return (
    <>
      <input
        className="nui-composer__field text-body"
        maxLength={MAX_CHAT}
        placeholder={translate("fields.chat.placeholder")}
        aria-label={translate("fields.chat.label")}
        autoComplete="off"
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            dismiss();
          } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          }
        }}
      />
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="arrow-up"
        label={translate("fields.chat.send")}
        className="nui-composer__send"
        disabled={!sendable}
        onClick={send}
      />
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="x"
        label={translate("fields.chat.close")}
        className="nui-composer__send"
        onClick={dismiss}
      />
    </>
  );
}
