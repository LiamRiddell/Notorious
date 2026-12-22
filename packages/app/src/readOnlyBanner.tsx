/**
 * @module
 * The banner over a read-only board for the reasons the board itself carries (#237, ADR-0109):
 * the core stopped answering, or the board or its vault tree was made by a newer Notorious
 * (ADR-0308), or the vault itself was (ADR-0408); the newer reasons offer Update, which gets the
 * newer release. A vault that can't be reached or written says so in its own banner under the title
 * bar, with what to do (`ReachBanner` in vaultHealth.tsx), so each reason has one banner. Under it
 * goes the calm banner of a plugin's data a board left as it was (#1572, `pluginLeftBanner.tsx`)
 * and the one for Code Mode pausing itself (#3429, `codeModePausedBanner.tsx`).
 */
import { BannerSlot } from "./bannerSlot.tsx";
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { APP_SNAPSHOT } from "@notorious/protocol";
import { type ReadOnlyReason, readOnlyUpdateWord, readOnlyWords } from "./boardAccess.ts";
import type { Bridge } from "./bridge.ts";
import { sayUpdateRefusal } from "./linkOpening.ts";
import { useAppStore } from "./store/appStore.ts";
import { CodeModePausedBanner } from "./codeModePausedBanner.tsx";
import { HeldBoardBanner } from "./heldBoardBanner.tsx";
import { PluginLeftBanner } from "./pluginLeftBanner.tsx";
import { WheelChoiceBanner } from "./wheelChoiceBanner.tsx";

/**
 * The banner for `reason`, centered at the top of the canvas (nothing for a writable board or a
 * vault's reason), and under it the banner of a plugin's data left as it was, when there is one.
 */
export function ReadOnlyBanner(
  props: { readonly reason: ReadOnlyReason | null; readonly onUpdate?: () => void },
): ReactNode {
  return (
    <>
      <ReasonBanner
        reason={props.reason}
        {...(props.onUpdate ? { onUpdate: props.onUpdate } : {})}
      />
      <PluginLeftBanner />
      <HeldBoardBanner />
      <CodeModePausedBanner />
      <WheelChoiceBanner />
    </>
  );
}

/**
 * The banner of a read-only board's own reason, or nothing.
 */
function ReasonBanner(
  props: { readonly reason: ReadOnlyReason | null; readonly onUpdate?: () => void },
): ReactNode {
  const reason = props.reason;
  // A lost connection is the connection banner's, under the title bar, so it has one banner.
  if (reason !== "newer_format" && reason !== "newer_vault") return null;
  const words = readOnlyWords(reason, "");
  // Only an update opens a newer board or vault, so those say Update, which gets the release.
  const update = props.onUpdate !== undefined
    ? { actions: [readOnlyUpdateWord()], onAction: props.onUpdate }
    : {};
  return (
    <BannerSlot name="read-only">
      <div data-read-only-banner={reason}>
        <Nui.Banner
          placement="canvas"
          tone="warning"
          icon="lock"
          title={words.title}
          description={words.description}
          {...update}
        />
      </div>
    </BannerSlot>
  );
}

/**
 * Looks for the newer release again and gets it (`app.update.retry`, then `app.update.install`),
 * showing the app as the core answers after. A refusal, such as no release found, is the notice.
 */
export function getUpdate(bridge: Bridge): void {
  const run = async () => {
    await bridge.command("app.update.retry", {}, APP_SNAPSHOT);
    useAppStore.getState().setApp(await bridge.command("app.update.install", {}, APP_SNAPSHOT));
  };
  void run().catch(sayUpdateRefusal);
}
