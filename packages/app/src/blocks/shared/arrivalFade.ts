/**
 * @module
 * The fade a picture takes when it arrives for a card that was showing its placeholder (#160,
 * ADR-0265). It lives with the shared card parts because a kind's view may import the canvas for
 * its types only, and the time of the fade is the canvas's own value.
 */
import { type CSSProperties, useEffect, useState } from "react";
import { PICTURE_FADE_MS } from "@notorious/canvas";
import { EASING } from "@notorious/ui/motion";
import { prefersReducedMotion } from "../../foldMotion.ts";

/**
 * The style that fades a picture in when it arrives for a card that was showing its placeholder:
 * the picture starts clear and eases to whole over `PICTURE_FADE_MS`, the canvas's own time, so
 * the close-up card and the canvas ease in alike. A card that mounts with its picture ready, as
 * one scrolled into view does, shows it at once, as does any card for a reader who asks for
 * reduced motion.
 */
export function useArrivalFade(ready: boolean): CSSProperties {
  const [waited, setWaited] = useState(false);
  const [shown, setShown] = useState(false);
  // A card that is drawn without its picture has waited for it: remembered while it renders.
  if (!ready && !waited) setWaited(true);
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [ready]);
  if (!ready || !waited || prefersReducedMotion()) return {};
  return {
    opacity: shown ? 1 : 0,
    transition: `opacity ${PICTURE_FADE_MS}ms ${EASING["ease-standard"]}`,
  };
}
