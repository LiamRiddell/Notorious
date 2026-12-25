/**
 * @module
 * The pill that greets a person who comes back (#4328): what happened since, one action that opens
 * it, and a close button. It is the kit's `Banner` in its pill shape, which the host puts in its
 * banner lane.
 *
 * Putting it away gives the keyboard back to where it was before the pill had it. That place is
 * read twice: as the keyboard arrives, and as the pointer goes down, since Safari gives a pressed
 * button no focus and takes it from the control that had it. When no place is known, or it has left
 * the page, the pill moves nothing and the host decides.
 *
 * A screen reader says a status only when it changes on a page it is already on, so the pill's
 * status arrives empty and is given the words once it is there. The pill itself is a group named by
 * its words. Every word, already translated, and every handler are props.
 */
import {
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { KIT } from "../kitLoaded.ts";

/**
 * What a return pill is given.
 */
export interface ReturnPillProps {
  /**
   * What happened, in words ("23 changes since you last looked").
   */
  readonly text: string;
  readonly openLabel: string;
  readonly onOpen: () => void;
  /**
   * The close button's name.
   */
  readonly closeLabel: string;
  /**
   * The pill was put away. The host takes it out of the page.
   */
  readonly onClose: () => void;
}

/**
 * A pill that says what changed, opens it, or is put away.
 */
export function ReturnPill(
  { text, openLabel, onOpen, closeLabel, onClose }: ReturnPillProps,
): ReactElement {
  const id = useId();
  const [said, setSaid] = useState("");
  useEffect(() => setSaid(text), [text]);
  const cameFrom = useRef<HTMLElement | null>(null);
  const remember = (pill: HTMLElement, place: EventTarget | null) => {
    if (place instanceof HTMLElement && !pill.contains(place)) cameFrom.current = place;
  };
  const close = () => {
    const place = cameFrom.current;
    // The page's body is where the keyboard is when nothing has it, so there is nothing to give.
    if (place?.isConnected === true && place !== place.ownerDocument.body) {
      place.focus({ preventScroll: true });
    }
    onClose();
  };
  return (
    <div
      className="nui-return-pill"
      onFocus={(event: FocusEvent<HTMLElement>) => {
        remember(event.currentTarget, event.relatedTarget);
      }}
      onPointerDownCapture={(event: PointerEvent<HTMLElement>) => {
        remember(event.currentTarget, document.activeElement);
      }}
    >
      <KIT.Banner
        role="group"
        aria-labelledby={id}
        shape="pill"
        icon="history"
        title={<span id={id}>{text}</span>}
        actions={[{ label: openLabel, onClick: onOpen }]}
        dismissLabel={closeLabel}
        onDismiss={close}
      />
      <span role="status" className="nui-sr-only">{said}</span>
    </div>
  );
}
