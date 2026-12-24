/**
 * @module
 * After a crash (app-flows.md, section 1): nothing written to a vault is lost, so recovery is
 * quiet. The app opens as normal and shows one toast, "Notorious closed unexpectedly. Your work
 * was saved.", whose Details opens the crash Details dialog (`crashDetails.tsx`, #1282) with what
 * the session marker knows until the crash log answers (#1272), then the log's entries since the
 * last seen, and Copy report. Nothing is sent anywhere. Details is carried by the
 * second script (`crashParts.tsx`), in hand by the time the toast shows. When Windows started
 * Notorious again after a crash or a hang (#1276, ADR-0325), the toast says "Notorious closed
 * unexpectedly and restarted. Your work was saved." instead, and Details opens on the log's
 * entry for it.
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { ToastLayer } from "./toastLayer.tsx";
import { useTranslate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";
import type { CrashFacts, CrashLogSource } from "./crashFacts.ts";
import { useCrashWords, useScreenParts } from "./crashParts.tsx";

/**
 * The last session, when it ended without a clean exit, and whether Windows started Notorious
 * again after it.
 */
export interface CrashReport {
  readonly startedAt: string;
  readonly restarted?: boolean | undefined;
}

/**
 * The toast's words: the restart's when Windows started Notorious again, the crash's otherwise.
 * "Your work was saved" is said only when there is a vault, which keeps every change before it
 * counts: with none (the welcome screens) there is no work, and the words say only what happened
 * (#3971). A vault made after the crash changes nothing: the words are of the moment it was told.
 */
export function crashNoticeTitle(
  crash: CrashReport,
  hasVault: boolean = true,
):
  | "crashNotice.restarted"
  | "crashNotice.title"
  | "crashNotice.restartedNoVault"
  | "crashNotice.noVault" {
  if (crash.restarted === true) {
    return hasVault ? "crashNotice.restarted" : "crashNotice.restartedNoVault";
  }
  return hasVault ? "crashNotice.title" : "crashNotice.noVault";
}

/**
 * What the session marker tells Details: the version, and when the session that crashed began.
 * How often, the part and the stack come from the crash log (#1272), which Details reads.
 */
export function crashFacts(crash: CrashReport, version: string): CrashFacts {
  return { version, when: crash.startedAt };
}

/**
 * The toast after a crash, until it is dismissed, and its Details.
 */
export const CrashNotice = inVaultMessages(CrashNoticeBody);

/**
 * What the crash notice is given.
 */
interface CrashNoticeProps {
  readonly crash: CrashReport | null | undefined;
  readonly version: string;
  /**
   * Whether a vault is open, which decides, when the crash is first told, whether the words say the
   * work was saved. Taken as open when left out.
   */
  readonly hasVault?: boolean | undefined;
  /**
   * The crash log, whose entries since the last seen Details shows (#1272).
   */
  readonly log?: CrashLogSource | undefined;
  /**
   * Tells the core the notice was seen (`app.crash.seen`), so a reloaded page does not show
   * it again.
   */
  readonly onSeen?: () => void;
}

/**
 * The crash notice once its messages are in.
 */
function CrashNoticeBody(props: CrashNoticeProps): ReactNode {
  const say = useTranslate();
  const parts = useScreenParts();
  const words = useCrashWords();
  const [dismissed, setDismissed] = useState(false);
  // What Details shows, kept while its dialog is open, after the toast has gone.
  const [details, setDetails] = useState<CrashFacts | null>(null);
  const crash = props.crash ?? null;
  // Whether there was a vault when the crash was first told: the notice waits for the first setup,
  // which makes one, and that vault had no work to save (#4212).
  const [hadVault, setHadVault] = useState<boolean | null>(null);
  if (crash !== null && hadVault === null) setHadVault(props.hasVault !== false);
  // Details and the close button both take the toast away, and the core forgets the crash. With
  // Details open, it forgets once Details closes: marked seen first, the crash log would have
  // nothing since the last seen left for Details to show (#1272).
  const dismiss = () => {
    setDismissed(true);
    props.onSeen?.();
  };
  const toast = crash === null || dismissed ? null : (
    <ToastLayer>
      <Nui.Toast
        tone="neutral"
        title={say(crashNoticeTitle(crash, hadVault === true))}
        action={say("vaultHealth.details")}
        onAction={() => {
          setDetails(crashFacts(crash, props.version));
          setDismissed(true);
          // Without the second script there is no Details to close, so the crash is seen now.
          if (parts === null || parts === undefined) props.onSeen?.();
        }}
        onDismiss={dismiss}
      />
    </ToastLayer>
  );
  return (
    <>
      {toast}
      {details === null || parts === null || parts === undefined ? null : (
        <parts.CrashDetails
          facts={details}
          log={props.log}
          words={words}
          onClose={() => {
            setDetails(null);
            props.onSeen?.();
          }}
        />
      )}
    </>
  );
}
