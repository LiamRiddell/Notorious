/**
 * @module
 * An export under way, and what the dialog tells about it (#1735, ADR-0319, ADR-0321, design
 * specification 4.20.2): busy, slow enough to show progress after 100 ms, being stopped, stopped,
 * unable to be stopped, or failed. What is happening is said in one always-mounted polite region
 * and a failure in an alert with the danger tone, so a person who cannot see the dialog hears it;
 * a failure says first that the work is safe, and its reason comes from the catalog by the
 * `problem` the core sent, never from the core's English message. A failure that is not a typed
 * error also goes to the crash log through the page's watchdog. A cancel is not a failure: it is a
 * plain neutral line, never an error on the file.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { EXPORT_PROBLEMS } from "@notorious/protocol/exportProblems";
import { Nui } from "@notorious/ui/kit";
import { isNotoriousError } from "@notorious/validation/errors";
import { BridgeError } from "./bridge.ts";
import { type Translate, useTranslate } from "./language.ts";
import type { MessageId } from "./messages/english.ts";
import type { ExportKind } from "./exportOptions.ts";
import { showInRoom } from "./scrollIntoRoom.ts";

/**
 * How long an export runs before its progress is shown in place (design specification 4.11.2).
 */
export const PROGRESS_AFTER_MS = 100;

/**
 * What the dialog says about its export now.
 */
export type RunStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "stopping" }
  | { readonly kind: "canceled" }
  | { readonly kind: "unstoppable" }
  | { readonly kind: "notStopped" }
  | { readonly kind: "failed"; readonly reason: string };

/**
 * An export under way, and what to do about it.
 */
export interface RunState {
  readonly busy: boolean;
  /**
   * Whether the export has run long enough (100 ms) for progress to be shown in place.
   */
  readonly slow: boolean;
  readonly status: RunStatus;
  /**
   * A refusal about the file or folder itself (the Save dialog failed), shown on that field.
   */
  readonly fieldError: string | undefined;
  start(): Promise<void>;
  cancel(): Promise<void>;
  failField(message: string | undefined): void;
  /**
   * Forgets what the last export said (canceled, failed, could not be stopped) once a choice
   * changes, so the size the new choices make is told again. Nothing happens while one runs.
   */
  clear(): void;
}

/**
 * What a run needs of the dialog: how to export and stop, and what to do when it is done.
 */
export interface RunPorts {
  readonly export: () => Promise<void>;
  /**
   * Asks the core to stop the export; whether it did (an export already writing, or one that
   * cannot be stopped, answers false).
   */
  readonly stop?: () => Promise<boolean>;
  /**
   * Tells a failure that came after the dialog was closed, since no dialog is left to show it:
   * the reason in the catalog's words.
   */
  readonly lost?: (reason: string) => void;
}

/**
 * The problem the core sends when the person closes the system's folder dialog an export opened
 * to confirm a typed folder (ADR-0170): a choice, not a failure (#4004).
 */
const FOLDER_NOT_CHOSEN = "not_chosen";

/**
 * Whether a failure is the person's own Cancel reaching the export: a CanceledError by its code,
 * or the core's answer to the page with the `canceled` problem, or with `not_chosen` when the
 * system's folder dialog was closed (the error crossed the bridge as a refusal, so only its
 * problem is left).
 */
export function isCanceled(failure: unknown): boolean {
  if (failure instanceof BridgeError) {
    return failure.problem === EXPORT_PROBLEMS.canceled || failure.problem === FOLDER_NOT_CHOSEN;
  }
  return isNotoriousError(failure) && failure.code === "operation.canceled";
}

/**
 * The catalog line that says why an export failed, by the problem the core sent.
 */
const REASONS: ReadonlyMap<string, MessageId> = new Map<string, MessageId>([
  [EXPORT_PROBLEMS.noSpace, "exportDialog.reason.noSpace"],
  [EXPORT_PROBLEMS.noBoard, "exportDialog.reason.noBoard"],
  [EXPORT_PROBLEMS.missing, "exportDialog.reason.missing"],
  [EXPORT_PROBLEMS.tooLarge, "exportDialog.reason.tooLarge"],
  [EXPORT_PROBLEMS.invalid, "exportDialog.reason.invalid"],
  [EXPORT_PROBLEMS.rateLimited, "exportDialog.reason.rateLimited"],
]);

/**
 * The bytes of a gigabyte, as the full drive's two sizes are said.
 */
const GIGABYTE = 1024 ** 3;

/**
 * The values the full drive's words take from the refusal's facts (#2991): what the export needs,
 * rounded up, and what the drive has free, rounded down, each in gigabytes to one place, so the
 * shortfall never reads smaller than it is. `known` is `no` when either size is missing or not a
 * count, and the words are the plain line. Only the two named facts are read, as numbers.
 */
export function noSpaceValues(failure: BridgeError): Record<string, string | number> {
  const { needed, free } =
    Object.hasOwn(failure.facts, "needed") && Object.hasOwn(failure.facts, "free")
      ? failure.facts
      : { needed: undefined, free: undefined };
  const counts = [needed, free].every((one) =>
    typeof one === "number" && Number.isFinite(one) && one >= 0
  );
  if (!counts || needed === undefined || free === undefined) return { known: "no" };
  return {
    known: "yes",
    needed: Math.ceil((needed / GIGABYTE) * 10) / 10,
    free: Math.floor((free / GIGABYTE) * 10) / 10,
  };
}

/**
 * The plain words that say why an export failed, from the catalog by the problem the core sent:
 * no room, nothing to export, too large and the rest; the generic words for any other typed
 * error (the core's English message stays in the log); and for a fault that is no typed error the
 * generic words too, the fault going to the watchdog and the crash log, never shown raw.
 */
export function failureReason(translate: Translate, failure: unknown): string {
  if (failure instanceof BridgeError) {
    const known = failure.problem === undefined ? undefined : REASONS.get(failure.problem);
    if (known === "exportDialog.reason.noSpace") return translate(known, noSpaceValues(failure));
    if (known !== undefined) return translate(known);
    if (!failure.reached) return translate("exportDialog.reason.unreachable");
    return translate("exportDialog.failedUnknown");
  }
  // A typed error was logged where it was thrown; anything else is a fault in the app.
  if (!isNotoriousError(failure)) reportError(failure);
  return translate("exportDialog.failedUnknown");
}

/**
 * Runs the export the dialog asks for and keeps what is happening.
 */
export function useExportRun(ports: RunPorts): RunState {
  const translate = useTranslate();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [status, setStatus] = useState<RunStatus>({ kind: "idle" });
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  // A cancel pressed while one is being answered is not sent again.
  const stopping = useRef(false);
  // Whether the dialog is still there to say how the export ended.
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), PROGRESS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  const failed = (failure: unknown) => {
    const reason = failureReason(translate, failure);
    if (shown.current) setStatus({ kind: "failed", reason });
    else ports.lost?.(reason);
  };
  return {
    busy,
    slow,
    status,
    fieldError,
    failField: setFieldError,
    clear() {
      if (!busy) setStatus((now) => now.kind === "idle" ? now : { kind: "idle" });
    },
    async start() {
      setBusy(true);
      setStatus({ kind: "idle" });
      setFieldError(undefined);
      stopping.current = false;
      try {
        await ports.export();
      } catch (failure) {
        // A cancel is not a failure: the person is told nothing was written.
        if (isCanceled(failure)) setStatus({ kind: "canceled" });
        else failed(failure);
      } finally {
        setBusy(false);
      }
    },
    async cancel() {
      if (stopping.current || ports.stop === undefined) return;
      stopping.current = true;
      setStatus({ kind: "stopping" });
      try {
        // An export that cannot be stopped carries on, which the dialog says, and Cancel, Escape
        // and Close then close the dialog as they would with nothing to stop.
        if (!(await ports.stop())) {
          stopping.current = false;
          setStatus({ kind: "unstoppable" });
        }
      } catch (failure) {
        // The stop itself failed: the export is not stopped and may yet finish, so it is not
        // said to have failed.
        stopping.current = false;
        if (!isNotoriousError(failure)) reportError(failure);
        setStatus({ kind: "notStopped" });
      }
    },
  };
}

/**
 * The words of a status, in the catalog.
 */
function statusWords(translate: Translate, status: RunStatus): string {
  switch (status.kind) {
    case "stopping":
      return translate("exportDialog.stopping");
    case "canceled":
      return translate("exportDialog.canceled");
    case "unstoppable":
      return translate("exportDialog.unstoppable");
    case "notStopped":
      return translate("exportDialog.notStopped");
    default:
      return "";
  }
}

/**
 * The one always-mounted polite region of the dialog: mounted before its words arrive, so a
 * screen reader hears each change. What is happening, or the size told before painting; empty
 * it takes no room.
 */
export function StatusLine(
  props: {
    readonly status: RunStatus;
    readonly busy: boolean;
    readonly name: string;
    readonly estimate: string | null;
    /**
     * Whether the progress bar is on screen, which names the export itself: the line then says
     * nothing, so the same words are not seen twice.
     */
    readonly progressShown?: boolean;
    /**
     * Whether the core has its folder window open and this export waits for it. Only an export
     * that is running says so, and the line goes back to what it said when the window closes.
     */
    readonly waiting?: boolean;
  },
): ReactNode {
  const translate = useTranslate();
  const failed = props.status.kind === "failed";
  // What is happening comes first; with nothing happening, the size the export will have.
  const working = props.status.kind === "idle" && props.busy;
  const waiting = working && props.waiting === true;
  // The progress bar names the export itself, so the line has nothing to add while it shows. The
  // wait for the folder is the exception: the line still says it, for the polite region to read,
  // and the bar shows the same words beside its label, so they are seen with the note under it.
  const hidden = working && props.progressShown === true && !waiting;
  const said = waiting
    ? translate("exportDialog.waitingForFolder")
    : working
    ? translate("exportDialog.exporting", { name: props.name })
    : statusWords(translate, props.status);
  const line = failed || hidden ? "" : said !== "" ? said : props.estimate ?? "";
  const seenInTheBar = waiting && props.progressShown === true;
  return (
    <p
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={line === "" || seenInTheBar ? "sr-only" : "text-caption text-muted-foreground"}
      data-export-estimate
    >
      {line}
    </p>
  );
}

/**
 * A failure, in the danger tone with the kit's alert icon: first that the work is safe, then why.
 * It is an alert, so it is heard when it appears, and it is brought into view when the dialog's
 * body is scrolled away from it.
 */
export function FailureNotice(props: { readonly status: RunStatus }): ReactNode {
  const translate = useTranslate();
  const { status } = props;
  const place = useRef<HTMLDivElement | null>(null);
  const failed = status.kind === "failed";
  useEffect(() => {
    if (failed) place.current?.scrollIntoView?.({ block: "nearest" });
  }, [failed]);
  if (status.kind !== "failed") return null;
  return (
    <div ref={place} data-export-failure>
      <Nui.Notice tone="danger" icon title={translate("exportDialog.failedTitle")}>
        {status.reason}
      </Nui.Notice>
    </div>
  );
}

/**
 * Whether the dialog's export can be stopped: a picture or a PDF is painted by the window, so the
 * core ends it before its file is written. The Mermaid drawings and every other export write at
 * once and cannot be stopped; the dialog says so and closing it leaves them to finish.
 */
export function stoppable(kind: ExportKind): boolean {
  return kind === "picture" || kind === "pdf";
}

/**
 * Progress in place while an export runs past 100 ms: the bar and, when the export has counted
 * its files, how many are written, and a note on how to stop it or close the dialog.
 */
export function RunProgress(
  props: {
    readonly name: string;
    readonly kind: ExportKind;
    readonly stoppable: boolean;
    readonly run: RunState;
    readonly progress: { readonly written: number; readonly total: number } | null;
    /**
     * Whether the core has its folder window open and this export waits for it: nothing is being
     * painted or written yet, so the bar has no count or step to name, and the note says where
     * to look instead of how to stop.
     */
    readonly waiting?: boolean;
  },
): ReactNode {
  const translate = useTranslate();
  const { run, progress } = props;
  const shown = run.busy && run.slow;
  const waiting = props.waiting === true && run.status.kind === "idle";
  // The dialog's body scrolls, and the bar and the note are below its fields: when the wait for
  // the folder begins they are brought wholly into view, clear of the shadow at the body's foot,
  // so the words that say where to look are neither cut off nor out of sight.
  const place = useRef<HTMLDivElement | null>(null);
  const noteShown = shown && waiting;
  useEffect(() => {
    if (!noteShown || place.current === null) return;
    showInRoom(place.current);
  }, [noteShown]);
  if (!shown) return null;
  const counted = !waiting && progress !== null && progress.total > 0;
  const painting = props.kind === "picture" || props.kind === "pdf" || props.kind === "diagrams";
  return (
    <div ref={place} className="flex scroll-mb-[var(--space-6)] flex-col gap-[var(--field-gap)]">
      <Nui.ProgressBar
        label={translate("exportDialog.exporting", { name: props.name })}
        {...(counted
          ? {
            value: progress.written,
            max: progress.total,
            valueText: translate("exportDialog.progress", {
              written: progress.written,
              total: progress.total,
            }),
          }
          : waiting
          ? { valueText: translate("exportDialog.waitingForFolder") }
          : {
            valueText: translate(painting ? "exportDialog.painting" : "exportDialog.writing"),
          })}
      />
      <p className="text-small text-muted-foreground">
        {translate(
          waiting
            ? "exportDialog.waitingNote"
            : props.stoppable
            ? "exportDialog.stopNote"
            : "exportDialog.closeNote",
        )}
      </p>
    </div>
  );
}
