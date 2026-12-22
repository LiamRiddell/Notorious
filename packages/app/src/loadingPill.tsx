/**
 * @module
 * What the board shows while it opens (#160, ADR-0253): a pill at the top middle of the canvas
 * saying "Loading" with the blocks loaded out of the total, and a thin bar. It appears only once a
 * load has run past 300 ms (the load progress decides, `LoadProgress`), so a board that opens
 * quickly never shows it, and it goes when the last block is on the board. A load that fails shows
 * the reason in the same place with Retry. The pill takes no pointer events except on Retry, so
 * the board can be panned and zoomed under it, and it is announced politely.
 */
import { BannerSlot } from "./bannerSlot.tsx";
import { memo, type ReactNode } from "react";
import type { LoadView } from "@notorious/canvas";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { inVaultMessages } from "./vaultMessages.tsx";

/**
 * The reason the pill says after "The board could not be opened." when the first load failed
 * (#160): a sentence of its own, with a capital first letter and a full stop at its end. The
 * core's reasons start in lower case ("the vault at D:
otes has moved or been removed"). A reason
 * that is only the lead, or empty, says nothing more, and one that starts with the lead keeps what
 * follows it.
 */
export function failureReason(message: string): string {
  const lead = "The board could not be opened.";
  const trimmed = message.trim();
  const reason = trimmed.startsWith(lead) ? trimmed.slice(lead.length).trim() : trimmed;
  if (reason === "") return "";
  const sentence = `${reason.charAt(0).toLocaleUpperCase("en-US")}${reason.slice(1)}`;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

/**
 * The pill for one view of the load; nothing for an idle one. Retry runs `onRetry`.
 */
export const LoadingPillView = inVaultMessages(Pill);

/**
 * The pill of a load that is under way or failed, drawn once the messages are in.
 */
function Pill(props: { readonly view: LoadView; readonly onRetry: () => void }): ReactNode {
  const { view } = props;
  const translate = useTranslate();
  if (view.phase === "idle") return null;
  const frame =
    "nui-float nui-banner-pill flex flex-col gap-[var(--space-1)] px-[var(--space-3)] py-[var(--space-1-5)] text-popover-foreground";
  if (view.phase === "failed") {
    return (
      <BannerSlot name="loading">
        <div data-board-loading="failed" role="alert" className={frame}>
          <div className="flex items-center gap-[var(--space-2)]">
            <span className="truncate text-body-medium" title={view.message}>
              {translate("loadingPill.failed", { message: failureReason(view.message) })}
            </span>
            <Nui.Button
              size="sm"
              variant="ghost"
              className="pointer-events-auto"
              onClick={props.onRetry}
            >
              {translate("loadingPill.retry")}
            </Nui.Button>
          </div>
        </div>
      </BannerSlot>
    );
  }
  return (
    <BannerSlot name="loading">
      <div data-board-loading="loading" role="status" aria-live="polite" className={frame}>
        <Nui.ProgressBar
          size="sm"
          label={translate("loadingPill.loading")}
          value={view.loaded}
          max={Math.max(1, view.total)}
          valueText={translate("loadingPill.progress", { loaded: view.loaded, total: view.total })}
        />
      </div>
    </BannerSlot>
  );
}

/**
 * The pill for the open board, read from the store; Retry asks the board to open again.
 */
export const LoadingPill = memo(function LoadingPill(
  props: { readonly retry: () => void },
): ReactNode {
  const view = useBoardStore((state) => state.boardLoad);
  return <LoadingPillView view={view} onRetry={props.retry} />;
});
