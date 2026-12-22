/**
 * @module
 * Settings, Vault, Encryption (#1484, ADR-0340): whether the open vault's files are plain, being
 * sealed or sealed, Encrypt this vault (asked first, with the plain sentence on what it does and
 * does not protect and that the person's work is safe), how far sealing has got while it runs and a
 * line that says it stopped and that nothing is lost, Carry on, and Show the key, to copy to another
 * device that opens the vault.
 *
 * Every action is a registered command (`app.vault.encrypt`, the encryption plugin's, and
 * `app.vault.key.show`, the core's) and none is offered to agents. The section is the encryption
 * plugin's (ADR-0398), drawn only while the plugin is on, which it always is while an encrypted
 * vault is open (ADR-0362). The key is the one secret the page is ever sent, on the person's own press,
 * and it is never kept in the page: it is in the dialog until the dialog closes.
 *
 * ```mermaid
 * flowchart LR
 *   PLAIN["Plain: Encrypt this vault"] -->|"asked first"| CONFIRM["Encrypt {name}?"]
 *   CONFIRM -->|"app.vault.encrypt"| CORE["Core seals file by file"]
 *   CORE -->|"encryption in the snapshot"| BAR["Progress: done of total"]
 *   BAR -->|"a step failed"| STOPPED["Stopped, work safe: Carry on"]
 *   STOPPED -->|"app.vault.encrypt"| CORE
 *   BAR -->|"finished"| DONE["Encrypted: Show the key"]
 *   DONE -->|"app.vault.key.show"| KEY["Key, to copy"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { EncryptionView } from "@notorious/protocol";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { inSlice, rowActions } from "@notorious/app/plugin";
import { useTranslate } from "./encryptionWords.ts";

/**
 * What Settings, Vault, Encryption asks the app to do. Each resolves once the core has done it and
 * rejects with the core's reason when it refuses.
 */
export interface EncryptionActions {
  /**
   * Starts sealing the open vault's files, or carries on a run that stopped
   * (`app.vault.encrypt`).
   */
  encrypt(): Promise<void>;
  /**
   * The open vault's key, for the person to copy (`app.vault.key.show`).
   */
  showKey(): Promise<string>;
}

/**
 * What the Encryption section takes: the open vault's encryption from the app snapshot (null with no
 * vault open, absent from an older core), the vault's name, whether it syncs to a backend, and the
 * actions, absent where the app cannot encrypt (the state is then shown with no buttons).
 */
export interface VaultEncryptionProps {
  readonly encryption: EncryptionView | null | undefined;
  readonly vault: string;
  readonly syncs: boolean;
  readonly actions?: EncryptionActions;
}

/**
 * Settings, Vault, Encryption, drawn once its words have arrived.
 */
export const VaultEncryption: (props: VaultEncryptionProps) => ReactNode = inSlice(
  "settings",
  EncryptionSection,
);

/**
 * What a refusal from the core says: its reason, cut to a line, or nothing.
 */
function reasonOf(failure: unknown): string {
  return failure instanceof Error ? failure.message.trim().slice(0, 300) : "";
}

/**
 * The section itself, once its messages are in.
 */
function EncryptionSection(props: VaultEncryptionProps): ReactNode {
  const translate = useTranslate();
  const [asking, setAsking] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const view = props.encryption;
  const actions = props.actions;
  if (view === null || view === undefined) return null;
  // A failed action says why under the line; the next action clears it.
  const act = (run: () => Promise<unknown>) => {
    setRefusal(null);
    run().catch((failure: unknown) => {
      const reason = reasonOf(failure);
      setRefusal(
        reason === ""
          ? translate("vaultEncryption.failed")
          : translate("vaultEncryption.refused", { reason }),
      );
    });
  };
  return (
    <Nui.Section title={translate("vaultEncryption.title")} collapsible={false} divider={false}>
      <EncryptionState view={view} />
      {refusal === null ? null : <Nui.Notice tone="danger" icon>{refusal}</Nui.Notice>}
      {actions === undefined ? null : (
        <div className="flex flex-wrap gap-[var(--space-2)]">
          {view.state === "encrypted" || view.state === "converting"
            ? (
              <Nui.Button
                variant="outline"
                icon="lock"
                onClick={() =>
                  act(() => actions.showKey().then(setKey))}
              >
                {translate("vaultEncryption.showKey")}
              </Nui.Button>
            )
            : null}
          {view.state === "plain" && props.syncs
            ? (
              <p className="text-small m-0 text-muted-foreground">
                {translate("vaultEncryption.syncs")}
              </p>
            )
            : null}
          {view.state === "plain" && !props.syncs
            ? (
              <Nui.Button
                icon="lock"
                onClick={() => setAsking(true)}
              >
                {translate("vaultEncryption.encrypt")}
              </Nui.Button>
            )
            : null}
          {view.state === "converting" && !view.running
            ? (
              <Nui.Button
                icon="lock"
                onClick={() => act(actions.encrypt)}
              >
                {translate("vaultEncryption.carryOn")}
              </Nui.Button>
            )
            : null}
        </div>
      )}
      {asking && actions !== undefined
        ? (
          <EncryptConfirm
            name={props.vault}
            onEncrypt={() => {
              setAsking(false);
              act(actions.encrypt);
            }}
            onCancel={() => setAsking(false)}
          />
        )
        : null}
      {key === null ? null : (
        <VaultKeyShown
          vault={props.vault}
          vaultKey={key}
          onClose={() => setKey(null)}
        />
      )}
    </Nui.Section>
  );
}

/**
 * How the vault stands: a plain line, a progress bar while sealing runs, the stopped line with the
 * assurance that the work is safe, or the encrypted line.
 */
function EncryptionState(props: { readonly view: EncryptionView }): ReactNode {
  const translate = useTranslate();
  const { view } = props;
  if (view.state === "encrypted") {
    return (
      <div className="flex flex-col gap-[var(--space-1)]" data-encryption="encrypted">
        <p className="text-body m-0">{translate("vaultEncryption.encrypted")}</p>
        <p className="text-small m-0 text-muted-foreground">
          {translate("vaultEncryption.encryptedHint")}
        </p>
      </div>
    );
  }
  if (view.state === "plain") {
    return (
      <div className="flex flex-col gap-[var(--space-1)]" data-encryption="plain">
        <p className="text-body m-0">{translate("vaultEncryption.plain")}</p>
        <p className="text-small m-0 text-muted-foreground">
          {translate("vaultEncryption.plainHint")}
        </p>
      </div>
    );
  }
  const stopped = !view.running;
  return (
    <div
      className="flex flex-col gap-[var(--space-2)]"
      data-encryption={stopped ? "stopped" : "converting"}
    >
      <p className="text-body m-0">
        {translate(stopped ? "vaultEncryption.stopped" : "vaultEncryption.converting")}
      </p>
      <Nui.ProgressBar
        label={translate("vaultEncryption.progressLabel")}
        value={view.done}
        max={Math.max(view.total, 1)}
        valueText={translate("vaultEncryption.progress", { done: view.done, total: view.total })}
        tone={view.failed ? "danger" : "default"}
      />
    </div>
  );
}

/**
 * What the Encrypt confirmation takes.
 */
export interface EncryptConfirmProps {
  /**
   * The vault's name.
   */
  readonly name: string;
  readonly onEncrypt: () => void;
  readonly onCancel: () => void;
}

/**
 * The confirmation before sealing starts, drawn once its words have arrived.
 */
export const EncryptVaultConfirm: (props: EncryptConfirmProps) => ReactNode = inSlice(
  "settings",
  EncryptConfirm,
);

/**
 * The confirmation itself. It says first that the work is safe, then what sealing does and does not
 * protect. Encrypt is the primary, written first, and is drawn last in its row.
 */
function EncryptConfirm(props: EncryptConfirmProps): ReactNode {
  const translate = useTranslate();
  const encrypt = translate("vaultEncryption.confirmSubmit");
  const cancel = translate("vaultEncryption.cancel");
  return (
    <Nui.Dialog
      open
      size="md"
      icon="lock"
      title={translate("vaultEncryption.confirmTitle", { name: props.name })}
      description={translate("vaultEncryption.confirmSafe")}
      actions={rowActions([encrypt, cancel])}
      closeLabel={cancel}
      onAction={(value) => (value === encrypt ? props.onEncrypt() : props.onCancel())}
      onClose={props.onCancel}
    >
      <p className="text-small m-0">{translate("vaultEncryption.confirmHow")}</p>
      <p className="text-small m-0 text-muted-foreground">
        {translate("vaultEncryption.confirmLimits")}
      </p>
    </Nui.Dialog>
  );
}

/**
 * What the key dialog takes.
 */
export interface VaultKeyDialogProps {
  readonly vault: string;
  readonly vaultKey: string;
  readonly onClose: () => void;
}

/**
 * The vault's key, to copy to another device, drawn once its words have arrived.
 */
export const VaultKeyShown: (props: VaultKeyDialogProps) => ReactNode = inSlice(
  "settings",
  VaultKeyDialog,
);

/**
 * The key in a field the person can select, and Copy, which puts it on the clipboard. The key leaves
 * the page when the dialog closes.
 */
function VaultKeyDialog(props: VaultKeyDialogProps): ReactNode {
  const translate = useTranslate();
  const [copied, setCopied] = useState(false);
  const copy = translate("vaultEncryption.copy");
  const close = translate("vaultEncryption.close");
  return (
    <Nui.Dialog
      open
      size="sm"
      icon="lock"
      title={translate("vaultEncryption.keyTitle", { vault: props.vault })}
      description={translate("vaultEncryption.keyDescription")}
      actions={rowActions([copy, close])}
      closeLabel={close}
      onAction={(value) => {
        if (value !== copy) return props.onClose();
        // A page without a clipboard leaves the key selected in its field to copy by hand.
        void navigator.clipboard?.writeText(props.vaultKey).then(
          () => setCopied(true),
          (error: unknown) => setCopied(fallbackWhenExpected(error, false, DOMException)),
        );
      }}
      onClose={props.onClose}
    >
      <Nui.Field label={translate("vaultEncryption.keyLabel")} htmlFor="vault-encryption-key">
        <Nui.Input
          id="vault-encryption-key"
          readOnly
          value={props.vaultKey}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
      </Nui.Field>
      {copied
        ? (
          <p className="text-small m-0 text-muted-foreground">
            {translate("vaultEncryption.copied")}
          </p>
        )
        : null}
    </Nui.Dialog>
  );
}
