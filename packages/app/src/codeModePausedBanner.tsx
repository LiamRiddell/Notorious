/**
 * @module
 * The calm banner for Code Mode pausing itself (#3429, ADR-0319, ADR-0490): after repeated failed
 * scripts the core stops starting new ones for a short while, and an agent is told `codemode.paused`.
 * The person's work is untouched, and says so first. The banner is shown while the core's snapshot
 * says the pause is on (`codeModePaused`) and goes by itself when the pause ends, with nothing for
 * the person to do, so it has no button; a person who does not want it closes it, and it shows
 * again at the next pause. The words are the catalog's under the error's code (`codemode.pausing`,
 * `errorMessageKey`), never text from a script or an agent.
 */
import { BannerSlot } from "./bannerSlot.tsx";
import { type ReactNode, useEffect, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { useAppStore } from "./store/appStore.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * The catalog's words for the banner, each under `errorMessageKey("codemode.pausing")` and a part.
 */
export const CODE_MODE_PAUSED_WORDS = Object.freeze(
  {
    title: "error.codemode.pausing.title",
    body: "error.codemode.pausing.body",
    close: "error.codemode.pausing.close",
  } as const,
);

/**
 * The words, drawn in the banner lane.
 */
function PausedNotice(props: { readonly onClose: () => void }): ReactNode {
  const translate = useTranslate();
  return (
    <div data-code-mode-paused-banner="">
      <Nui.Banner
        placement="canvas"
        tone="info"
        icon="info"
        title={translate(CODE_MODE_PAUSED_WORDS.title)}
        description={translate(CODE_MODE_PAUSED_WORDS.body)}
        onDismiss={props.onClose}
        dismissLabel={translate(CODE_MODE_PAUSED_WORDS.close)}
      />
    </div>
  );
}

/**
 * The banner while Code Mode is paused, or nothing. `paused` is for a story or a test; the app
 * reads the core's snapshot.
 */
export function CodeModePausedBanner(props: { readonly paused?: boolean }): ReactNode {
  const fromCore = useAppStore((state) => state.app?.codeModePaused === true);
  const paused = props.paused ?? fromCore;
  const [closed, setClosed] = useState(false);
  // A pause that ended re-arms the banner, so the next pause shows it again.
  useEffect(() => {
    if (!paused) setClosed(false);
  }, [paused]);
  if (!paused || closed) return null;
  return (
    <BannerSlot name="code-mode-paused">
      <WithMessages slice="vault">
        <PausedNotice onClose={() => setClosed(true)} />
      </WithMessages>
    </BannerSlot>
  );
}
