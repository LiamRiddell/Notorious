/**
 * @module
 * The calm confirmation of a recovery the person need not act on (#1273, design in
 * #1275): once the shell host's watchdog has the core back, "Notorious recovered" with "Your work
 * is safe.", which goes after a few seconds. While the core restarts the connection banner under
 * the title bar says so (`connectionBanner.tsx`), which pushes the board down; this banner says
 * nothing then, so one loss has one banner. It is the crash screen's Clover mark at a small size and the same words, never a
 * stack trace: the details are in the crash log, which Details on the crash screen shows. A
 * failure the person has to act on is the crash screen instead (`crashScreen.tsx`).
 *
 * The banner is carried by the page's second script (`screenParts.ts`), as the crash screen is,
 * and drawn through `crashParts.tsx`, which hands it its words.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Restarting: the core failed or went silent
 *   Restarting --> Recovered: the new core is back
 *   Recovered --> [*]: goes after RECOVERED_SHOWN_MS
 *   Restarting --> CrashScreen: left stopped
 * ```
 */
import { BannerSlot } from "./bannerSlot.tsx";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { CrashWords } from "./crashFacts.ts";

/**
 * How long "Notorious recovered" shows before it goes, in milliseconds.
 */
export const RECOVERED_SHOWN_MS = 4_000;

/**
 * What the watchdog says of the core (`CoreRecoveryState` of the Core API), as the banner hears it.
 */
export type RecoveryWord = "restarting" | "recovered" | "stopped";

/**
 * What the banner is given: how to hear the watchdog's words (answering the function that stops
 * listening), the words it says, whether to draw nothing while still listening, what to do once
 * the core was left stopped (the crash screen), and once it is back after that (the page starts
 * over).
 */
export interface RecoveryBannerProps {
  readonly follow: (listener: (word: RecoveryWord) => void) => () => void;
  readonly words: CrashWords;
  readonly quiet?: boolean | undefined;
  readonly onStopped?: (() => void) | undefined;
  readonly onBack?: (() => void) | undefined;
}

/**
 * Follows the watchdog's words: what the banner shows now, or null. "Notorious recovered" goes
 * after RECOVERED_SHOWN_MS; once the core was left stopped, the next word that it is back calls
 * `onBack`.
 */
function useRecovery(props: RecoveryBannerProps): "restarting" | "recovered" | null {
  const [state, setState] = useState<"restarting" | "recovered" | null>(null);
  // Kept across draws: the page hands new functions each time it draws.
  const stopped = useRef(false);
  const { follow, onStopped, onBack } = props;
  useEffect(() =>
    follow((word) => {
      if (word === "stopped") {
        stopped.current = true;
        setState(null);
        onStopped?.();
      } else if (word === "recovered" && stopped.current) onBack?.();
      // The connection banner says the restart; this one only confirms the return.
      else setState(word === "recovered" ? word : null);
    }), [follow, onStopped, onBack]);
  useEffect(() => {
    if (state !== "recovered") return;
    const done = setTimeout(() => setState(null), RECOVERED_SHOWN_MS);
    return () => clearTimeout(done);
  }, [state]);
  return state;
}

/**
 * The banner, centered at the top of the window, over whatever is shown; nothing while the
 * watchdog has nothing to say or the banner is kept quiet.
 */
export function RecoveryBanner(props: RecoveryBannerProps): ReactNode {
  const { say } = props.words;
  const state = useRecovery(props);
  if (state === null || props.quiet === true) return null;
  return (
    <BannerSlot name="recovery">
      <Nui.Banner
        tone="neutral"
        icon={false}
        title={
          <span className="inline-flex items-center gap-[var(--space-2)]">
            <Nui.AppMark size={16} tone="signal" aria-hidden="true" />
            {say(state === "recovered" ? "crash.recovered" : "crash.restarting")}
          </span>
        }
        description={say("crash.workSafe")}
      />
    </BannerSlot>
  );
}
