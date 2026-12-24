/**
 * @module
 * What's new and the update states (docs/product/app-flows.md, S-UPDATE): the sheet with the
 * release notes, once after a new version first runs and from the main menu; and, when an
 * update is ready, the dot on the main menu mark, its first item, and one toast per version
 * with Later. An update with a release page (the update check, ADR-0313) says "Download" and
 * opens that page; one that installs itself says "Restart to update". A failed update shows in
 * Settings, About.
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowActions } from "./buttonRow.tsx";
import type { MenuEntry } from "./overlays.tsx";
import type { UpdateStatus, WhatsNew } from "./types.ts";
import type { AppState } from "./store/appStore.ts";
import { ToastLayer } from "./toastLayer.tsx";
import { type Translate, translate, useTranslate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";

/**
 * The sheet's title for a version's notes.
 */
export function whatsNewTitle(version: string, say: Translate = translate): string {
  return say("whatsNew.title", { version });
}

/**
 * Whether the notes open by themselves: a version's first run, with a vault open. They wait for
 * the first setup, and for the Settings the setup can end in, to be done (#4212).
 */
export function notesOpenThemselves(
  state: Pick<AppState, "app" | "onboarding" | "settings">,
): boolean {
  const { app, onboarding, settings } = state;
  return app?.whatsNew?.unseen === true && app.vault !== null && onboarding === null &&
    settings === null;
}

/**
 * The release notes as the kit's Sheet takes them.
 */
export function sheetSections(notes: WhatsNew): { title: string; items: string[] }[] {
  return notes.sections.map((section) => ({ title: section.title, items: [...section.items] }));
}

/**
 * The sheet with a version's release notes; Got it closes it and marks them shown.
 */
export const WhatsNewSheet = inVaultMessages(WhatsNewBody);

/**
 * The release notes sheet once its messages are in.
 */
function WhatsNewBody(
  props: { readonly notes: WhatsNew; readonly onDone: () => void },
): ReactNode {
  const say = useTranslate();
  return (
    <Nui.Sheet
      title={whatsNewTitle(props.notes.version, say)}
      description={say("whatsNew.description")}
      sections={sheetSections(props.notes)}
      actions={[say("whatsNew.gotIt")]}
      onAction={props.onDone}
      onClose={props.onDone}
    />
  );
}

/**
 * The main menu's entries for updates and release notes: "Download" or "Restart to update"
 * first when one is ready, then "What's new" when there are notes.
 */
export function updateMenuEntries(
  update: UpdateStatus | undefined,
  notes: WhatsNew | null | undefined,
  actions: { readonly restart: () => void; readonly whatsNew: () => void },
): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (update?.state === "ready") {
    entries.push({
      label: translate(
        update.page === undefined ? "whatsNew.restartToUpdate" : "whatsNew.downloadUpdate",
        { version: update.version },
      ),
      icon: update.page === undefined ? "refresh-cw" : "download",
      run: actions.restart,
    });
  }
  if (notes !== null && notes !== undefined) {
    entries.push({
      label: translate("whatsNew.menuItem"),
      icon: "sparkles",
      run: actions.whatsNew,
    });
  }
  return entries;
}

/**
 * The toast when an update is ready, once per version: Download (or Restart now), or Later.
 */
export const UpdateToast = inVaultMessages(UpdateToastBody);

/**
 * The update toast once its messages are in.
 */
function UpdateToastBody(
  props: { readonly update: UpdateStatus | undefined; readonly onRestart: () => void },
): ReactNode {
  const say = useTranslate();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const update = props.update;
  if (update?.state !== "ready" || dismissed === update.version) return null;
  // A release to download from its page, or an update that installs on a restart.
  const download = update.page !== undefined;
  const restartNow = say(download ? "whatsNew.download" : "whatsNew.restartNow");
  return (
    <ToastLayer>
      <Nui.Toast
        tone="neutral"
        title={say("whatsNew.ready", { version: update.version })}
        description={say(download ? "whatsNew.downloads" : "whatsNew.installs")}
        actions={rowActions([restartNow, say("whatsNew.later")])}
        onAction={(event) => {
          setDismissed(update.version);
          if (event.currentTarget.value === restartNow) props.onRestart();
        }}
        onDismiss={() => setDismissed(update.version)}
      />
    </ToastLayer>
  );
}

/**
 * The toast shown while the window reloads onto a newer build of the page the core serves
 * (ADR-0047); nothing otherwise. It has no actions: the reload follows on its own.
 */
export const ReloadToast = inVaultMessages(ReloadToastBody);

/**
 * The reload toast once its messages are in.
 */
function ReloadToastBody(props: { readonly reloading: boolean }): ReactNode {
  const say = useTranslate();
  if (!props.reloading) return null;
  return (
    <ToastLayer role="status">
      <Nui.Toast
        tone="neutral"
        title={say("whatsNew.updated")}
        description={say("whatsNew.reloading")}
      />
    </ToastLayer>
  );
}

/**
 * Settings, About's line for a failed update, with Try again; nothing otherwise.
 */
export const UpdateFailed = inVaultMessages(UpdateFailedBody);

/**
 * The failed-update line once its messages are in.
 */
function UpdateFailedBody(
  props: { readonly update: UpdateStatus | undefined; readonly onRetry: () => void },
): ReactNode {
  const say = useTranslate();
  const update = props.update;
  if (update?.state !== "failed") return null;
  return (
    <Nui.Notice tone="danger" title={say("whatsNew.failed", { version: update.version })}>
      <div className="flex flex-col items-start gap-[var(--space-2)]">
        <span>{update.reason}</span>
        <Nui.Button variant="outline" size="sm" onClick={props.onRetry}>
          {say("vaultHealth.tryAgain")}
        </Nui.Button>
      </div>
    </Nui.Notice>
  );
}
