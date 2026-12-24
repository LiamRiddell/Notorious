/**
 * @module
 * What the window shows when the core cannot be reached at all (#1191, #1221): the app's topic
 * was refused, so there is no Home, board or Settings to draw. It is the crash screen (#1282):
 * the core is the part that stopped, the core's reason is its technical details, the time is when
 * the window found it, and Reload reloads the page so it starts over and follows the app's topic
 * again. The screen is carried by the second script (`crashParts.tsx`); if that script cannot be
 * had, a plain danger notice in the first script's own words says the same with Reload. A refused
 * action (a row menu's Star, an answer to an agent) never comes here: it is a notice over the
 * screen, which stays.
 *
 * ```mermaid
 * flowchart LR
 *   TOPIC["app topic refused"] --> FAIL["AppState.fail"]
 *   FAIL --> SCREEN["CoreFailure: the crash screen"]
 *   SCREEN -->|"Reload"| AGAIN["the page reloads and follows the app topic again"]
 *   SCREEN -->|"Details"| DETAILS["What stopped: the core, When, Version, the reason"]
 *   SCREEN -.->|"second script refused"| NOTICE["a danger notice with Reload"]
 *   ACTION["a refused action"] --> SAY["sayRefusal: a notice, the screen stays"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { useAppStore } from "./store/appStore.ts";
import { useSetupShowing } from "./setupShowing.ts";
import type { Bridge } from "./bridge.ts";
import { Nui } from "@notorious/ui/kit";
import { translate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";
import { useCrashWords, useScreenParts } from "./crashParts.tsx";
import type { LinkOpener } from "./crashDetails.tsx";
import type { CrashFacts, CrashLogSource } from "./crashFacts.ts";

/**
 * What the failure screen takes: the core's reason, what Reload does, the app's version when the
 * core told it before it failed, and the way to open "Tell us on GitHub".
 */
export interface CoreFailureProps {
  readonly message: string;
  readonly onRetry: () => void;
  readonly version?: string | undefined;
  readonly openLink?: LinkOpener | undefined;
  /**
   * The crash log, which the host answers while the core cannot (#1272): once it holds this
   * crash, the screen says it was handled and a report is on this computer.
   */
  readonly log?: CrashLogSource | undefined;
  /**
   * The part that stopped: the core, or the page itself once its host stopped reloading it after
   * three reloads in a minute (#1275). The core by default.
   */
  readonly part?: "core" | "page" | undefined;
}

/**
 * The crash screen for a core that cannot be reached, once the vault messages are in.
 */
export const CoreFailure = inVaultMessages(CoreFailureBody);

/**
 * What Details shows of a failure: the version, when the window found it, the part that stopped
 * (the core, or the page when it could not read what the core sent) and the technical reason,
 * which is a plain fact and never a sentence for the person.
 */
export function failureFacts(props: CoreFailureProps, when: string): CrashFacts {
  return {
    version: props.version ?? "",
    when,
    part: props.part ?? "core",
    technical: props.message,
  };
}

/**
 * The crash screen, or the plain notice when the second script cannot be had. Every change the
 * core took is already in a vault, so the work is saved; the crash log's checks are drawn once
 * the log, which the host keeps, holds this crash (#1272).
 */
function CoreFailureBody(props: CoreFailureProps): ReactNode {
  const parts = useScreenParts();
  const words = useCrashWords();
  // When the window found the core gone, kept across draws.
  const [when] = useState(() => new Date().toISOString());
  if (parts === undefined) return null;
  if (parts === null) {
    // The first script's own words, there without the second script.
    return (
      <Nui.Notice
        className="m-[var(--space-6)] max-w-2xl"
        tone="danger"
        title={translate("app.failure.title")}
        action={translate("app.failure.retry")}
        onAction={props.onRetry}
      >
        {props.message}
      </Nui.Notice>
    );
  }
  return (
    <parts.CrashScreen
      words={words}
      facts={failureFacts(props, when)}
      done={{ saved: true }}
      log={props.log}
      onReload={props.onRetry}
      openLink={props.openLink}
    />
  );
}

/**
 * The host watchdog's word on the core (#1273), drawn by the second script's `RecoveryBanner`:
 * the calm banner while the core restarts and once it is back, and the crash screen once it was
 * left stopped. Requests made meanwhile wait in the host for the new core, so the window carries
 * on. Nothing is drawn while the second script loads or without it.
 */
export const CoreRecovery = inVaultMessages(CoreRecoveryBody);

/**
 * The recovery banner once the vault messages are in. During the first setup it is quiet rather than
 * gone, so a core left stopped still brings up the crash screen (#4212).
 */
function CoreRecoveryBody(props: { readonly bridge: Pick<Bridge, "onRecovery"> }): ReactNode {
  const parts = useScreenParts();
  const words = useCrashWords();
  const setup = useSetupShowing();
  if (parts === undefined || parts === null) return null;
  return (
    <parts.RecoveryBanner
      follow={(listener) => props.bridge.onRecovery(listener)}
      words={words}
      quiet={setup}
      onStopped={() => useAppStore.getState().fail("core.stopped")}
      onBack={() => location.reload()}
    />
  );
}
