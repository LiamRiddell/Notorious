/**
 * @module
 * What the board shows for floating emoji (#984, ADR-0237). `FloatingEmojiLayer` draws each emoji
 * as it rises about 120 pixels and fades over 1.8 seconds from where its sender's pointer was
 * when they sent it, drifting a little sideways; with reduced motion it stays where it starts and
 * only fades. It lets the pointer through to the board and is hidden from assistive technology,
 * since it carries no information the board needs. `EmojiPicker` is the small row at the bottom
 * of the board that sends one: each button runs `app.view.float_emoji`; the keys 1 to 8 and Shift+E
 * do the same without it. Nothing here is saved.
 */
import { memo, type ReactNode, useEffect, useRef } from "react";
import { FLOATING_EMOJI, FLOATING_GLYPHS, type FloatingEmoji } from "@notorious/protocol";
import {
  ABOVE_BOTTOM_ISLANDS_CLASS,
  type BoardViewProps,
  pageFeatureIsOn,
  prefersReducedMotion,
  REACTIONS_FEATURE,
  sessionColor,
  usePagePluginVersion,
} from "@notorious/app/plugin";
import { translate as say, useTranslate } from "./presenceWords.ts";
import type { Floater } from "./floatingEmoji.ts";
import { SHOWN_PRESENCE, usePresenceShown } from "./presenceShown.ts";
import { DURATION, EASING } from "@notorious/ui/motion";

/**
 * How long an emoji takes to rise and fade, in milliseconds.
 */
export const FLOAT_DURATION_MS: number = DURATION["duration-float"];

/**
 * How far an emoji rises, in pixels.
 */
export const FLOAT_RISE = 120;

/**
 * What a screen reader says for each emoji in the picker.
 */
export function emojiName(emoji: FloatingEmoji): string {
  return say("emj.name", { code: emoji });
}

/**
 * One frame of a flight: how opaque the emoji is, where it is, and how far along the flight.
 */
export interface FlightFrame {
  readonly opacity: number;
  readonly transform?: string;
  readonly offset?: number;
}

/**
 * The frames of one emoji's flight: up and sideways with motion, only fading without.
 */
export function flightFrames(drift: number, still: boolean): FlightFrame[] {
  if (still) return [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }];
  return [
    { opacity: 0, transform: "translate(0, 0) scale(0.6)" },
    {
      opacity: 1,
      transform: `translate(${drift * 0.2}px, ${-FLOAT_RISE * 0.15}px) scale(1)`,
      offset: 0.12,
    },
    {
      opacity: 1,
      transform: `translate(${drift * 0.7}px, ${-FLOAT_RISE * 0.6}px) scale(1)`,
      offset: 0.6,
    },
    { opacity: 0, transform: `translate(${drift}px, ${-FLOAT_RISE}px) scale(1)` },
  ];
}

/**
 * One rising emoji: it flies once when mounted and ends itself when the flight is over.
 */
function Rising(props: { readonly floater: Floater }): ReactNode {
  const { floater } = props;
  const element = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const node = element.current;
    const end = () => SHOWN_PRESENCE.endFloater(floater.id);
    if (node === null || typeof node.animate !== "function") {
      const timer = setTimeout(end, FLOAT_DURATION_MS);
      return () => clearTimeout(timer);
    }
    const flight = node.animate(
      flightFrames(floater.drift, prefersReducedMotion()).map((frame) => ({ ...frame })),
      {
        duration: FLOAT_DURATION_MS,
        easing: EASING["ease-out-strong"],
        fill: "forwards",
      },
    );
    flight.onfinish = end;
    return () => flight.cancel();
  }, [floater]);
  return (
    <span
      ref={element}
      data-floating-emoji={floater.emoji}
      className="absolute -translate-x-1/2 -translate-y-1/2 text-[length:var(--text-title-lg-size)] opacity-0 select-none"
      style={{
        left: floater.x,
        top: floater.y,
        textShadow: `0 0 6px ${sessionColor(floater.session)}`,
      }}
    >
      {FLOATING_GLYPHS[floater.emoji]}
    </span>
  );
}

/**
 * The emoji rising over the canvas now.
 */
export const FloatingEmojiLayer = memo(function FloatingEmojiLayer(): ReactNode {
  const floaters = usePresenceShown().floaters;
  // Drawn again when the core's snapshot opens or holds back reactions (ADR-0421).
  usePagePluginVersion();
  if (floaters.length === 0 || !pageFeatureIsOn(REACTIONS_FEATURE)) return null;
  return (
    <div
      data-floating-emoji-layer=""
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[var(--z-raised)] overflow-hidden rounded-[inherit]"
    >
      {floaters.map((floater) => <Rising key={floater.id} floater={floater} />)}
    </div>
  );
});

/**
 * The picker: a row of the fixed emoji at the bottom middle of the board while it is open. A
 * button floats its emoji and leaves the picker open for the next; Escape or Close shuts it.
 */
export const EmojiPicker = memo(function EmojiPicker(
  props: BoardViewProps,
): ReactNode {
  const translate = useTranslate();
  const open = usePresenceShown().emojiPickerOpen;
  usePagePluginVersion();
  if (!open || !pageFeatureIsOn(REACTIONS_FEATURE)) return null;
  const close = () => props.run({ command: "app.view.emoji_picker", input: {} });
  return (
    <div
      data-emoji-picker=""
      role="toolbar"
      aria-label={translate("emo.float")}
      data-shape="pill"
      className={`nui-float absolute ${ABOVE_BOTTOM_ISLANDS_CLASS} left-1/2 z-[var(--z-panel)] flex -translate-x-1/2 items-center gap-[var(--space-1)] p-[var(--space-1)] text-popover-foreground`}
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
    >
      {FLOATING_EMOJI.map((emoji, index) => (
        <button
          key={emoji}
          type="button"
          data-emoji-choice={emoji}
          aria-label={`${emojiName(emoji)} (${index + 1})`}
          title={`${emojiName(emoji)} (${index + 1})`}
          className="flex size-[calc(var(--space-unit)*8)] items-center justify-center rounded-full text-[length:var(--text-title-size)] hover:bg-accent pressed:bg-[var(--accent-pressed)] pressed:scale-[var(--scale-pressed)] motion-reduce:pressed:scale-100 transition-[background-color,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)] focus-visible:outline-2"
          onClick={() => props.run({ command: "app.view.float_emoji", input: { emoji } })}
        >
          <span aria-hidden="true">{FLOATING_GLYPHS[emoji]}</span>
        </button>
      ))}
      <button
        type="button"
        data-emoji-close=""
        aria-label={translate("emo.closeAria")}
        title={translate("emo.closeTitle")}
        className="flex size-[calc(var(--space-unit)*8)] items-center justify-center rounded-full text-body hover:bg-accent pressed:bg-[var(--accent-pressed)] pressed:scale-[var(--scale-pressed)] motion-reduce:pressed:scale-100 transition-[background-color,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)]"
        onClick={close}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
});
