/**
 * @module
 * The one-time banner that asks what the scroll wheel does (design specification 4.18.7 and B15,
 * #2664): on the first board a device opens it asks in one row, a sentence that says what the wheel
 * does now, the segmented control whose thumb slides between Pans the board and Zooms the board, and
 * Done. A choice takes effect at once, so the person can turn the wheel over the board and feel it
 * before they confirm; Done, Enter on the control, the close button or Escape ends the question and
 * leaves the choice as it is. It is one row of the banner lane's height and no more, since a taller
 * one covered the working area of the board and took the presses meant for it (the packaged smoke's
 * clicks); Settings holds the same control with a demo of each choice. It asks once: the device keeps
 * that it asked, so no later board asks again. A kept value that is not the mark of an answer asks
 * once more. It waits while the More tools panel is open (#3968): the panel is 450 wide and the
 * banner is centered over the board, so in a window of 800 or less the two sat on each other and the
 * banner hid the panel's search field. Waiting asks nothing and keeps nothing; the banner comes
 * back with the choice it held when the panel closes.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["The first board opens"] --> KEPT{"wheel.asked kept?"}
 *   KEPT -->|"no"| PANEL{"More tools open?"}
 *   KEPT -->|"yes"| NONE["Nothing"]
 *   PANEL -->|"yes"| WAIT["Waits, nothing drawn"]
 *   PANEL -->|"no"| ASK["The banner: sentence, Pans or Zooms, Done"]
 *   WAIT -->|"the panel closes"| ASK
 *   ASK -->|"a different side"| RUN["app.view.wheel at once"]
 *   ASK -->|"Done, Enter, close or Escape"| MARK["kept asked"]
 * ```
 */
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { BannerSlot } from "./bannerSlot.tsx";
import { focusBoard } from "./boardFocus.ts";
import { type DeviceStorage, deviceStorage } from "./deviceStorage.ts";
import { useTranslate } from "./language.ts";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import {
  confirmsWheelChoice,
  useWheelChoice,
  WheelSegments,
  WheelSentences,
  WheelStatus,
  type WheelWords,
} from "./wheelChoicePicker.tsx";
import type { WheelPreference } from "./wheelPreference.ts";

/**
 * The device state's name for whether the wheel was asked about.
 */
export const WHEEL_ASKED_KEY = "wheel.asked";

/**
 * Whether the device has kept that the wheel was asked about: a kept `{"asked":true}` says so, and
 * nothing kept, text that is not JSON or any other shape does not.
 */
export function wheelAsked(storage: DeviceStorage | null = deviceStorage()): boolean {
  const raw = storage?.getItem(WHEEL_ASKED_KEY);
  if (typeof raw !== "string") return false;
  try {
    const kept: unknown = JSON.parse(raw);
    return typeof kept === "object" && kept !== null && Reflect.get(kept, "asked") === true;
  } catch (error) {
    // Text that is not JSON was never the mark of an answer; only a syntax error is expected.
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

/**
 * Keeps on this device that the wheel was asked about; nothing happens with no device state.
 */
export function markWheelAsked(storage: DeviceStorage | null = deviceStorage()): void {
  storage?.setItem(WHEEL_ASKED_KEY, JSON.stringify({ asked: true }));
}

/**
 * Whether the banner is drawn: not once the wheel was asked about, and not while the More tools
 * panel is open, since the panel and the banner would share the same part of a small window
 * (#3968).
 */
export function wheelBannerShows(
  state: { readonly asked: boolean; readonly panelOpen: boolean },
): boolean {
  return !state.asked && !state.panelOpen;
}

/**
 * The identifiers of the two sentences, which the control's description points at.
 */
const SENTENCE_IDS = ["wheel-banner-pans", "wheel-banner-zooms"] as const;

/**
 * The banner, or nothing once the wheel was asked about. `storage` is the device's state, the
 * page's own when left out.
 */
export function WheelChoiceBanner(
  props: { readonly storage?: DeviceStorage | null },
): ReactNode {
  const translate = useTranslate();
  const storage = props.storage === undefined ? deviceStorage() : props.storage;
  const [asked, setAsked] = useState(() => wheelAsked(storage));
  const kept = useAppStore((state) => state.app?.preferences?.wheel);
  const panelOpen = useBoardStore((state) => state.toolsPanelOpen);
  const words: WheelWords = {
    group: translate("wheel.banner.group"),
    pans: {
      label: translate("wheel.banner.pans"),
      sentence: translate("wheel.banner.pansSentence"),
    },
    zooms: {
      label: translate("wheel.banner.zooms"),
      sentence: translate("wheel.banner.zoomsSentence"),
    },
  };
  const choice = useWheelChoice(kept, words, (side: WheelPreference) => {
    useBoardStore.getState().runner?.run({ command: "app.view.wheel", input: { choice: side } });
  });
  if (!wheelBannerShows({ asked, panelOpen })) return null;
  const finish = () => {
    // The banner leaves, so the keyboard goes back to the board if it was held in the banner.
    const held = document.activeElement;
    if (held !== null && held.closest("[data-wheel-banner]") !== null) focusBoard(document);
    markWheelAsked(storage);
    setAsked(true);
  };
  // Enter on the control confirms the side it holds; Escape closes the question.
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (
      confirmsWheelChoice(event) && event.target instanceof Element &&
      event.target.matches("[role='radio']")
    ) {
      event.preventDefault();
      finish();
    } else if (event.key === "Escape") finish();
  };
  return (
    <BannerSlot name="wheel-choice">
      <div data-wheel-banner="" onKeyDown={keys}>
        <Nui.Banner
          placement="canvas"
          shape="pill"
          tone="info"
          icon="mouse-pointer-2"
          title={
            <WheelSentences
              words={words}
              value={choice.value}
              ids={SENTENCE_IDS}
              className="block truncate"
              titled
            />
          }
          actions={
            <>
              <WheelSegments
                words={words}
                value={choice.value}
                onChoose={choice.choose}
                describedBy={SENTENCE_IDS[choice.value === "zooms" ? 1 : 0]}
              />
              <Nui.Button size="sm" onClick={finish}>{translate("wheel.banner.done")}</Nui.Button>
            </>
          }
          onDismiss={finish}
          dismissLabel={translate("wheel.banner.dismiss")}
        />
        <WheelStatus text={choice.status} />
      </div>
    </BannerSlot>
  );
}
