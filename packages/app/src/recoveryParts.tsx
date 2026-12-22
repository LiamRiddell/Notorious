/**
 * @module
 * What the person sees when the watchdog recovers by itself (#1275, design in #1275):
 * the card one broken region is replaced with, and the banner after the page reloaded itself.
 * Both carry the Clover mark of the crash screen (#1282) at a small size, and the same calm
 * words: the work is saved, and Notorious carried on. Neither shows a stack; the details are in
 * the crash log that Details reads.
 *
 * They are carried by the page's second script (`screenParts.ts`), as the crash screen is, and
 * the page draws them through `regionBoundary.tsx`, handing them the words they say.
 *
 * ```mermaid
 * flowchart LR
 *   REGION["a region threw"] --> CARD["RegionCard: the mark, the words, Try again"]
 *   CARD -->|"Try again"| DRAW["the region is drawn again"]
 *   RELOAD["the page reloaded itself"] --> NOTICE["RecoveredNotice: the watchdog says so"]
 *   NOTICE --> BANNER["RecoveredBanner: fades after 4 seconds"]
 * ```
 */
import { BannerSlot } from "./bannerSlot.tsx";
import { BELOW_TOP_ISLANDS_CLASS } from "./islandClasses.ts";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Nui } from "@notorious/ui/kit";
import type { CrashWords } from "./crashFacts.ts";
import { RECOVERED } from "./pageWatchPart.ts";
import { DURATION } from "@notorious/ui/motion";

/**
 * How long the banner stays before it fades, in milliseconds: `duration-banner-hold`, a hold
 * that reduced motion keeps.
 */
export const BANNER_SHOWN_MS: number = DURATION["duration-banner-hold"];

/**
 * How long the banner's fade takes, in milliseconds: `duration-swap`, on `ease-exit`.
 */
export const BANNER_FADE_MS: number = DURATION["duration-swap"];

/**
 * What a region's card is given: the words, Try again, and whether it floats over the window
 * (a panel or a dialog) rather than taking the region's place in the layout.
 */
export interface RegionCardProps {
  readonly words: CrashWords;
  readonly onRetry: () => void;
  readonly floating?: boolean | undefined;
}

/**
 * The card a broken region is replaced with: the mark, "Something went wrong here", "Your work
 * is saved.", and Try again.
 */
export function RegionCard(props: RegionCardProps): ReactNode {
  const { say } = props.words;
  const place = props.floating === true
    ? `pointer-events-auto fixed inset-x-0 ${BELOW_TOP_ISLANDS_CLASS} z-[var(--z-overlay)] mx-auto w-fit max-w-[var(--measure-width)]`
    : "m-auto w-fit max-w-[var(--measure-width)] p-[var(--space-6)]";
  return (
    <div className={place}>
      <Nui.Surface variant="card" padding="5">
        <div role="alert" className="flex flex-col items-center gap-[var(--space-3)] text-center">
          <Nui.AppMark size={24} tone="signal" aria-hidden="true" />
          <div className="flex flex-col gap-[var(--space-1)]">
            <span className="text-body-medium text-foreground">{say("region.title")}</span>
            <span className="text-small text-muted-foreground">{say("region.saved")}</span>
          </div>
          <Nui.Button variant="outline" size="sm" onClick={props.onRetry}>
            {say("region.retry")}
          </Nui.Button>
        </div>
      </Nui.Surface>
    </div>
  );
}

/**
 * What the banner is given: the words, and what to do once it has faded.
 */
export interface RecoveredBannerProps {
  readonly words: CrashWords;
  readonly onDone: () => void;
  /**
   * Kept on screen, for stories.
   */
  readonly still?: boolean | undefined;
}

/**
 * "Notorious recovered. Your work is safe." with the mark, across the top of the window; it fades
 * by itself after `BANNER_SHOWN_MS`, at once under reduced motion.
 */
export function RecoveredBanner(props: RecoveredBannerProps): ReactNode {
  const { say } = props.words;
  const [fading, setFading] = useState(false);
  const { onDone, still } = props;
  useEffect(() => {
    if (still === true) return;
    const fade = setTimeout(() => setFading(true), BANNER_SHOWN_MS);
    const done = setTimeout(onDone, BANNER_SHOWN_MS + BANNER_FADE_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(done);
    };
  }, [onDone, still]);
  return (
    <BannerSlot name="recovered">
      <div className="nui-banner-fade" data-leaving={fading ? "" : undefined}>
        <Nui.Banner
          shape="pill"
          icon={false}
          title={
            <span className="inline-flex items-center gap-[var(--space-2)]">
              <Nui.AppMark size={16} tone="signal" aria-hidden="true" />
              {say("recovered.title")}
            </span>
          }
        />
      </div>
    </BannerSlot>
  );
}

/**
 * The banner while the watchdog says this load of the page follows a recovery, until it faded.
 */
export function RecoveredNotice(props: { readonly words: CrashWords }): ReactNode {
  const shown = useSyncExternalStore(RECOVERED.follow, RECOVERED.get, RECOVERED.get);
  return shown ? <RecoveredBanner words={props.words} onDone={() => RECOVERED.set(false)} /> : null;
}
