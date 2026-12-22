/**
 * @module
 * Settings, Storage (#1424, ADR-0333): the storage backends the open vault syncs to on this
 * device, each with its status (the backend's reason in one sentence where it is offline or
 * refused), Test, Pause or Carry on, and Remove (asked first); Add backend (an S3-compatible
 * bucket or a WebDAV folder); and Show sync key, for adding the same backend on another device.
 *
 * Credentials are typed into password fields, sent once in `app.storage.add` and dropped from the
 * form at once; nothing the page receives back holds them, so there is nothing to show, copy or
 * leak from here. The sync key is the one secret the page is ever sent, on the person's own Show
 * sync key, and it is never kept in the page. Every action is a registered command, and none is
 * offered to agents.
 *
 * ```mermaid
 * flowchart LR
 *   LIST["Backends: rows from the app snapshot"] --> ADD["Add backend"]
 *   ADD --> FORM["Dialog: kind, address, bucket, user, secret, sync key"]
 *   FORM -->|"app.storage.add"| CORE["Core keeps the credentials"]
 *   LIST -->|"Test: app.storage.test"| CORE
 *   LIST -->|"Pause, Carry on: app.storage.pause"| CORE
 *   LIST --> REMOVE["Remove, asked first"] -->|"app.storage.remove"| CORE
 *   LIST --> KEY["Show sync key"] -->|"app.storage.key.show"| DIALOG["Key, to copy"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import {
  type AddStorageBackend,
  MAX_ENDPOINT_LENGTH,
  MAX_STORAGE_BACKENDS,
  MAX_STORAGE_SECRET,
  MAX_STORAGE_USER,
  STORAGE_KINDS,
  type StorageBackendView,
  type StorageKind,
  storageProblem,
  type StorageView,
} from "@notorious/protocol";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { Dialog, inSlice, rowActions } from "@notorious/app/plugin";
import { translate as say, useTranslate } from "./syncWords.ts";
import { statusWords } from "./storageStatus.ts";

/**
 * What Settings, Storage asks the app to do. Each resolves once the core has done it and rejects
 * with the core's reason when it refuses.
 */
export interface StorageActions {
  /**
   * Adds a backend to the open vault (`app.storage.add`). The credentials go nowhere else.
   */
  addBackend(input: AddStorageBackend): Promise<void>;
  /**
   * Tests a backend from a worker fenced to its host (`app.storage.test`).
   */
  testBackend(backend: string): Promise<void>;
  /**
   * Pauses a backend, or carries on (`app.storage.pause`).
   */
  pauseBackend(backend: string, paused: boolean): Promise<void>;
  /**
   * Removes a backend and deletes its credentials (`app.storage.remove`).
   */
  removeBackend(backend: string): Promise<void>;
  /**
   * The open vault's sync key, for the person to copy (`app.storage.key.show`).
   */
  showSyncKey(): Promise<string>;
}

/**
 * What the Add backend form holds. The secret lives here only until it is sent.
 */
export interface BackendForm {
  readonly kind: StorageKind;
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly user: string;
  readonly secret: string;
  readonly syncKey: string;
}

/**
 * An empty form for a kind of backend.
 */
export function emptyBackendForm(kind: StorageKind = "s3"): BackendForm {
  return { kind, endpoint: "", region: "", bucket: "", user: "", secret: "", syncKey: "" };
}

/**
 * The command input a form makes, with the ends of each field trimmed (a pasted key often has a
 * line break after it), the region and bucket only for a bucket, and no sync key when empty. A
 * password keeps its own spaces: only a line break at its ends is taken off.
 */
export function backendInput(form: BackendForm): AddStorageBackend {
  const syncKey = form.syncKey.trim();
  return {
    kind: form.kind,
    endpoint: form.endpoint.trim(),
    ...(form.kind === "s3" ? { region: form.region.trim(), bucket: form.bucket.trim() } : {}),
    user: form.user.trim(),
    secret: form.kind === "s3" ? form.secret.trim() : form.secret.replace(/^[\r\n]+|[\r\n]+$/g, ""),
    ...(syncKey === "" ? {} : { syncKey }),
  };
}

/**
 * Whether every field the kind needs holds something.
 */
function filled(input: AddStorageBackend): boolean {
  const bucket = input.kind !== "s3" || (input.region !== "" && input.bucket !== "");
  return input.endpoint !== "" && input.user !== "" && input.secret !== "" && bucket;
}

/**
 * What stops the form being sent, in a line for the person, or null when nothing does. A form
 * still being filled in is not shouted at: the button waits instead (`backendFormReady`).
 */
export function backendFormProblem(form: BackendForm): string | null {
  const input = backendInput(form);
  if (filled(input)) return storageProblem(input);
  if (input.endpoint === "") return null;
  // While the rest is still being filled in, only the address is checked: the other fields stand
  // in with values that pass.
  return storageProblem({
    kind: input.kind,
    endpoint: input.endpoint,
    region: "us-east-1",
    bucket: "bucket",
    user: "user",
    secret: "secret",
  });
}

/**
 * Whether the form can be sent: every field the kind needs, and nothing the check refuses.
 */
export function backendFormReady(form: BackendForm): boolean {
  const input = backendInput(form);
  return filled(input) && storageProblem(input) === null;
}

/**
 * A kind of backend's name in the language shown.
 */
export function kindLabel(kind: string): string {
  return say("storage.kindLabel", { kind });
}

/**
 * What a backend is called in the list: its bucket, or its folder's host and path.
 */
export function backendTitle(backend: StorageBackendView): string {
  if (backend.bucket !== null) return backend.bucket;
  const url = URL.parse(backend.endpoint);
  if (url === null) return backend.endpoint;
  const path = url.pathname.replace(/\/+$/, "");
  return path === "" ? url.host : `${url.host}${path}`;
}

/**
 * How a backend reads under its title: its kind and the host it is reached at, never a
 * credential.
 */
export function backendDescription(backend: StorageBackendView): string {
  const host = URL.parse(backend.endpoint)?.host ?? "";
  const kind = kindLabel(backend.kind);
  return host === "" ? kind : say("storage.description", { kind, place: host });
}

/**
 * What a refusal from the core says: its reason, cut to a line, or `fallback`.
 */
export function storageRefusal(failure: unknown, fallback: string): string {
  const reason = failure instanceof Error ? failure.message.trim().slice(0, 200) : "";
  return reason === "" ? fallback : reason;
}

/**
 * What Settings, Storage takes: the open vault's storage from the app snapshot (null with no
 * vault open, absent from an older core) and its name, and the actions, absent where the app
 * cannot change storage (the backends are then listed with no buttons).
 */
export interface StorageBackendsProps {
  readonly storage: StorageView | null | undefined;
  readonly vault: string;
  readonly actions?: StorageActions;
}

/**
 * Settings, Storage, drawn once its words have arrived.
 */
export const StorageBackends: (props: StorageBackendsProps) => ReactNode = inSlice(
  "settings",
  StorageBackendsList,
);

/**
 * The line saying where credentials are kept, or that they cannot be kept here.
 */
function KeptLine(props: { readonly available: boolean }): ReactNode {
  const translate = useTranslate();
  return (
    <p
      className="text-small m-0 text-muted-foreground"
      data-storage-available={props.available ? "true" : "false"}
    >
      {translate(props.available ? "storage.kept" : "storage.unavailable")}
    </p>
  );
}

/**
 * The list itself, once its messages are in.
 */
function StorageBackendsList(props: StorageBackendsProps): ReactNode {
  const translate = useTranslate();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<StorageBackendView | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const storage = props.storage ?? { available: false, keyKept: false, backends: [] };
  const actions = props.actions;
  const full = storage.backends.length >= MAX_STORAGE_BACKENDS;
  // A failed action says why above the list; the next action clears it.
  const act = (run: () => Promise<unknown>) => {
    setRefusal(null);
    run().catch((failure: unknown) => {
      const reason = storageRefusal(failure, "");
      setRefusal(
        reason === ""
          ? translate("storage.actionFailed")
          : translate("storage.actionRefused", { reason }),
      );
    });
  };
  return (
    <Nui.Section title={translate("storage.title")} collapsible={false} divider={false}>
      <p className="text-small m-0 text-muted-foreground">{translate("storage.intro")}</p>
      <KeptLine available={storage.available} />
      {refusal === null ? null : <Nui.Notice tone="danger" icon>{refusal}</Nui.Notice>}
      <BackendRows
        backends={storage.backends}
        {...(actions === undefined ? {} : {
          onTest: (backend: StorageBackendView) => act(() => actions.testBackend(backend.id)),
          onPause: (backend: StorageBackendView) =>
            act(() => actions.pauseBackend(backend.id, !backend.paused)),
          onRemove: setRemoving,
        })}
      />
      {actions === undefined ? null : (
        <div className="flex flex-wrap gap-[var(--space-2)]">
          {storage.keyKept
            ? (
              <Nui.Button
                variant="outline"
                icon="lock"
                onClick={() => act(() => actions.showSyncKey().then(setKey))}
              >
                {translate("storage.showKey")}
              </Nui.Button>
            )
            : null}
          <Nui.Button
            icon="plus"
            disabled={full || !storage.available}
            onClick={() => setAdding(true)}
          >
            {translate("storage.add")}
          </Nui.Button>
        </div>
      )}
      {adding && actions !== undefined
        ? (
          <AddBackendDialog
            keyKept={storage.keyKept}
            onClose={() => setAdding(false)}
            onAdd={async (input) => {
              await actions.addBackend(input);
              setAdding(false);
            }}
          />
        )
        : null}
      {removing === null || actions === undefined ? null : (
        <RemoveBackendDialog
          name={backendTitle(removing)}
          onRemove={() => {
            const backend = removing;
            setRemoving(null);
            act(() => actions.removeBackend(backend.id));
          }}
          onCancel={() => setRemoving(null)}
        />
      )}
      {key === null
        ? null
        : <SyncKeyDialog vault={props.vault} syncKey={key} onClose={() => setKey(null)} />}
    </Nui.Section>
  );
}

/**
 * The backends, each with its status line and its actions: Test, Pause or Carry on, Remove.
 */
function BackendRows(props: {
  readonly backends: readonly StorageBackendView[];
  readonly onTest?: (backend: StorageBackendView) => void;
  readonly onPause?: (backend: StorageBackendView) => void;
  readonly onRemove?: (backend: StorageBackendView) => void;
}): ReactNode {
  const translate = useTranslate();
  const test = translate("storage.test");
  const remove = translate("storage.remove");
  return (
    <Nui.List label={translate("storage.title")} empty={translate("storage.empty")} flush>
      {props.backends.map((backend) => {
        const words = statusWords(backend.status, translate);
        const pause = translate(backend.paused ? "storage.resume" : "storage.pause");
        return (
          <Nui.ListRow
            key={backend.id}
            title={backendTitle(backend)}
            description={backendDescription(backend)}
            icon={backend.status.state === "offline" || backend.status.state === "refused"
              ? "cloud-off"
              : "cloud"}
            status={{ text: `${words.word}. ${words.sentence}`, tone: words.tone }}
            data-storage-state={backend.status.state}
            {...(props.onRemove === undefined ? {} : {
              actions: backend.paused ? [pause, remove] : [test, pause, remove],
              reveal: "always" as const,
            })}
            onAction={(value) => {
              if (value === test) props.onTest?.(backend);
              else if (value === pause) props.onPause?.(backend);
              else props.onRemove?.(backend);
            }}
          />
        );
      })}
    </Nui.List>
  );
}

/**
 * What the Remove backend confirmation takes.
 */
export interface RemoveBackendConfirmProps {
  /**
   * The backend's name, as the list shows it.
   */
  readonly name: string;
  readonly onRemove: () => void;
  readonly onCancel: () => void;
}

/**
 * The confirmation before a backend and its credentials are removed, drawn once its words have
 * arrived.
 */
export const RemoveBackendConfirm: (props: RemoveBackendConfirmProps) => ReactNode = inSlice(
  "settings",
  RemoveBackendDialog,
);

/**
 * The confirmation itself: Remove is drawn as destructive, so focus arrives on Cancel and Enter
 * on arrival keeps the backend. Cancel, Escape and the close button all keep it.
 */
function RemoveBackendDialog(props: RemoveBackendConfirmProps): ReactNode {
  const translate = useTranslate();
  const remove = translate("storage.remove");
  const cancel = translate("storage.cancel");
  return (
    <Nui.Dialog
      open
      size="sm"
      icon="info"
      destructive
      title={translate("storage.removeTitle", { name: props.name })}
      description={translate("storage.removeDescription")}
      actions={rowActions([remove, cancel], "destructive")}
      closeLabel={cancel}
      onAction={(value) => (value === remove ? props.onRemove() : props.onCancel())}
      onClose={props.onCancel}
    />
  );
}

/**
 * What the sync key dialog takes.
 */
export interface SyncKeyDialogProps {
  readonly vault: string;
  readonly syncKey: string;
  readonly onClose: () => void;
}

/**
 * The vault's sync key, to copy to another device, drawn once its words have arrived.
 */
export const SyncKeyShown: (props: SyncKeyDialogProps) => ReactNode = inSlice(
  "settings",
  SyncKeyDialog,
);

/**
 * The key in a field the person can select, and Copy, which puts it on the clipboard. The key
 * leaves the page when the dialog closes.
 */
function SyncKeyDialog(props: SyncKeyDialogProps): ReactNode {
  const translate = useTranslate();
  const [copied, setCopied] = useState(false);
  const copy = translate("storage.copy");
  const close = translate("storage.close");
  return (
    <Nui.Dialog
      open
      size="sm"
      icon="lock"
      title={translate("storage.keyTitle", { vault: props.vault })}
      description={translate("storage.keyDescription")}
      actions={rowActions([copy, close])}
      closeLabel={close}
      onAction={(value) => {
        if (value !== copy) return props.onClose();
        // A page without a clipboard leaves the key selected in its field to copy by hand.
        void navigator.clipboard?.writeText(props.syncKey).then(
          () => setCopied(true),
          (error: unknown) => setCopied(fallbackWhenExpected(error, false, DOMException)),
        );
      }}
      onClose={props.onClose}
    >
      <Nui.Field label={translate("storage.keyLabel")} htmlFor="storage-sync-key">
        <Nui.Input
          id="storage-sync-key"
          readOnly
          value={props.syncKey}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
      </Nui.Field>
      {copied
        ? <p className="text-small m-0 text-muted-foreground">{translate("storage.copied")}</p>
        : null}
    </Nui.Dialog>
  );
}

/**
 * What the Add backend dialog takes.
 */
export interface AddBackendDialogProps {
  /**
   * Whether this vault already has a sync key on this device; the sync key field is offered
   * only when it has none.
   */
  readonly keyKept: boolean;
  readonly onClose: () => void;
  readonly onAdd: (input: AddStorageBackend) => Promise<void>;
  readonly initial?: BackendForm;
}

/**
 * The Add backend dialog, drawn once its words have arrived.
 */
export const AddBackendDialog: (props: AddBackendDialogProps) => ReactNode = inSlice(
  "settings",
  AddBackendForm,
);

/**
 * The dialog's form, once its messages are in.
 */
function AddBackendForm(props: AddBackendDialogProps): ReactNode {
  const translate = useTranslate();
  const [form, setForm] = useState<BackendForm>(props.initial ?? emptyBackendForm());
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const problem = backendFormProblem(form);
  const ready = backendFormReady(form);
  const submit = () => {
    if (busy || !ready) return;
    setBusy(true);
    setRefusal(undefined);
    props.onAdd(backendInput(form)).then(
      // The dialog closes and takes the form, and the credentials with it.
      () => setForm(emptyBackendForm(form.kind)),
      (failure: unknown) => {
        setRefusal(storageRefusal(failure, translate("storage.addRefused")));
        setBusy(false);
      },
    );
  };
  const change = (patch: Partial<BackendForm>) => {
    setForm({ ...form, ...patch });
    setRefusal(undefined);
  };
  return (
    <Dialog
      title={translate("storage.dialogTitle")}
      description={translate("storage.dialogDescription")}
      onClose={props.onClose}
      onSubmit={submit}
      submit={translate("storage.add")}
      disabled={busy || !ready}
      busy={busy}
    >
      <Nui.Field
        label={translate("storage.kind")}
        description={translate("storage.kindHint", { kind: form.kind })}
      >
        <Nui.RadioGroup
          label={translate("storage.kind")}
          value={form.kind}
          onValueChange={(value) => {
            const kind = STORAGE_KINDS.find((known) => known === value);
            if (kind !== undefined) change({ ...emptyBackendForm(kind), syncKey: form.syncKey });
          }}
          items={STORAGE_KINDS.map((kind) => ({ value: kind, label: kindLabel(kind) }))}
        />
      </Nui.Field>
      <AddressFields form={form} change={change} error={problem ?? refusal} />
      <CredentialFields form={form} change={change} />
      {props.keyKept ? null : (
        <Nui.Field
          label={translate("storage.syncKey")}
          htmlFor="storage-sync-key-given"
          description={translate("storage.syncKeyDescription")}
        >
          <Nui.Input
            id="storage-sync-key-given"
            type="password"
            autoComplete="off"
            value={form.syncKey}
            maxLength={64}
            onChange={(event) => change({ syncKey: event.target.value })}
          />
        </Nui.Field>
      )}
    </Dialog>
  );
}

/**
 * The fields of where the backend is: a bucket's endpoint, region and bucket, or a WebDAV
 * folder's address. The form's problem or the core's refusal shows under the address.
 */
function AddressFields(props: {
  readonly form: BackendForm;
  readonly change: (patch: Partial<BackendForm>) => void;
  readonly error: string | undefined;
}): ReactNode {
  const translate = useTranslate();
  const { form, change } = props;
  const bucket = form.kind === "s3";
  return (
    <>
      <Nui.Field
        label={translate(bucket ? "storage.endpoint" : "storage.folderAddress")}
        htmlFor="storage-endpoint"
        description={translate(
          bucket ? "storage.endpointDescription" : "storage.folderAddressDescription",
        )}
        error={props.error}
      >
        <Nui.Input
          id="storage-endpoint"
          value={form.endpoint}
          maxLength={MAX_ENDPOINT_LENGTH}
          invalid={props.error !== undefined}
          onChange={(event) => change({ endpoint: event.target.value })}
        />
      </Nui.Field>
      {bucket
        ? (
          <>
            <Nui.Field
              label={translate("storage.region")}
              htmlFor="storage-region"
              description={translate("storage.regionDescription")}
            >
              <Nui.Input
                id="storage-region"
                value={form.region}
                maxLength={64}
                onChange={(event) => change({ region: event.target.value })}
              />
            </Nui.Field>
            <Nui.Field label={translate("storage.bucket")} htmlFor="storage-bucket">
              <Nui.Input
                id="storage-bucket"
                value={form.bucket}
                maxLength={63}
                onChange={(event) => change({ bucket: event.target.value })}
              />
            </Nui.Field>
          </>
        )
        : null}
    </>
  );
}

/**
 * The credential fields: an access key and its secret, or a user name and password. The secret
 * is a password field and is never put back on the page.
 */
function CredentialFields(props: {
  readonly form: BackendForm;
  readonly change: (patch: Partial<BackendForm>) => void;
}): ReactNode {
  const translate = useTranslate();
  const { form, change } = props;
  const bucket = form.kind === "s3";
  return (
    <>
      <Nui.Field
        label={translate(bucket ? "storage.accessKey" : "storage.userName")}
        htmlFor="storage-user"
      >
        <Nui.Input
          id="storage-user"
          autoComplete="off"
          value={form.user}
          maxLength={MAX_STORAGE_USER}
          onChange={(event) => change({ user: event.target.value })}
        />
      </Nui.Field>
      <Nui.Field
        label={translate(bucket ? "storage.secretKey" : "storage.password")}
        htmlFor="storage-secret"
        description={translate("storage.secretDescription")}
      >
        <Nui.Input
          id="storage-secret"
          type="password"
          autoComplete="off"
          value={form.secret}
          maxLength={MAX_STORAGE_SECRET}
          onChange={(event) => change({ secret: event.target.value })}
        />
      </Nui.Field>
    </>
  );
}
