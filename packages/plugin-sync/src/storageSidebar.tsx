/**
 * @module
 * The vault's storage on its sidebar (#1424, ADR-0333): a Storage row under This vault, shown
 * once the vault has a backend, with a badge saying where syncing stands across its backends
 * (the most pressing state first, so a refusing backend is never hidden behind a synced one) and
 * the reason in one sentence as its tooltip. It opens Settings, Storage. The local vault never
 * waits on it: a backend that is offline or refusing is said here, and work goes on.
 *
 * ```mermaid
 * flowchart LR
 *   SNAPSHOT["storage in app.snapshot"] --> SUMMARY["storageSummary"]
 *   SUMMARY -->|"none"| HIDDEN["No row"]
 *   SUMMARY --> ROW["Storage row: badge, tooltip with the reason"]
 *   ROW -->|click| SETTINGS["Settings, Storage"]
 * ```
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import type { StorageView } from "@notorious/protocol";
import { useTranslate } from "./syncWords.ts";
import { statusWords, storageSummary } from "./storageStatus.ts";

/**
 * What the Storage row takes: the open vault's storage, and what opens Settings, Storage.
 */
export interface StorageSidebarItemProps {
  readonly storage: StorageView | null | undefined;
  readonly open?: () => void;
}

/**
 * The Storage row, or nothing for a vault with no backend.
 */
export function StorageSidebarItem(props: StorageSidebarItemProps): ReactNode {
  const translate = useTranslate();
  const summary = storageSummary(props.storage);
  if (summary === null) return null;
  const words = statusWords(summary, translate);
  const offline = summary.state === "offline" || summary.state === "refused";
  return (
    <Nui.SidebarItem
      icon={offline ? "cloud-off" : "cloud"}
      label={translate("vaultHome.storage")}
      title={`${translate("storageStatus.summary", { state: words.word })}. ${words.sentence}`}
      data-storage-state={summary.state}
      trailing={
        <Nui.Badge size="sm" dot tone={words.tone}>
          {words.word}
        </Nui.Badge>
      }
      {...(props.open === undefined ? {} : { onClick: props.open })}
    />
  );
}
