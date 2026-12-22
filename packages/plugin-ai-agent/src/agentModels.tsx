/**
 * @module
 * Models in Settings, Agents (#926, #1440, ADR-0207): the models the person added, each a kit
 * ModelRow (the name, the provider, the ends of the key or the address, a Default badge on the
 * default model, Test, and More with Make default, Rename and Remove), and Add model, which opens
 * the kit's ModelForm in a dialog (addModelForm.tsx). The key is typed into a password field,
 * sent once in `app.provider.add` and dropped from the form at once; nothing the page receives back
 * holds it, only the few characters at its ends the core kept for the row to show. The provider
 * list may name the provider a row picks; no other words here name a vendor. A line under the
 * intro says where the core keeps the keys: Windows Credential Manager, or, where it cannot be
 * reached, the interim file, said as interim (#1439).
 *
 * ```mermaid
 * flowchart LR
 *   LIST["Models: ModelRows from the app snapshot"] --> ADD["Add model: the kit's ModelForm"]
 *   LIST --> TEST["Test (app.provider.test)"]
 *   LIST --> MORE["More: Make default, Rename, Remove"]
 *   MORE -->|"app.agent.model.set"| CORE["Core"]
 *   MORE -->|"app.model.favorite"| CORE
 *   MORE -->|"Remove, asked first: app.model.favorite, app.provider.remove"| CORE
 *   ADD -->|"app.provider.try, app.provider.add"| CORE
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui, type NuiModelTest } from "@notorious/ui/kit";
import {
  AGENT_MODEL_LABEL,
  type AgentModelView,
  type KeyStoreKind,
  MAX_AGENT_MODELS,
  MAX_MODEL_LABEL,
  type ModelTest,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import {
  inSlice,
  type MenuEntry,
  modelRowText,
  PopupMenu,
  refusalLine,
  rowActions,
  unlessCoreFailed,
} from "@notorious/app/plugin";
import { translate as say, useTranslate } from "./aiAgentWords.ts";
import { askedModel } from "./chatModel.ts";
import { type AddModelDialogProps, AddModelForm, type AddModelInput } from "./addModelForm.tsx";
import { UnlockKeysDialog } from "./unlockKeysDialog.tsx";

/**
 * The models and the buttons that change them, drawn once their words have arrived.
 */
export const AgentModels: (props: AgentModelsProps) => ReactNode = inSlice(
  "agents",
  AgentModelsList,
);

/**
 * What the models list takes. The actions after Remove are absent from a host that has not
 * wired them, and then Test says the model cannot be tested and the menu leaves them out.
 */
export interface AgentModelsProps {
  readonly models: readonly AgentModelView[];
  /**
   * The default model the app snapshot names (#1440); absent from an older core, and then the
   * first model is the default, as the Ask an agent bar reads it.
   */
  readonly defaultModel?: string | null;
  /**
   * Where the core keeps the keys (#1439), from the app snapshot; absent from an older core, and
   * then nothing is said.
   */
  readonly keyStore?: KeyStoreKind;
  /**
   * Whether those keys wait for the person's passphrase (#1462, #1538), from the app snapshot;
   * with `unlockKeys`, Settings offers Unlock keys and holds Add model until they are open.
   */
  readonly keysLocked?: boolean;
  /**
   * Whether the key file already exists, from the app snapshot: the dialog then asks for the
   * passphrase it was made with, and otherwise for a new one twice. Taken to exist when absent.
   */
  readonly keysFileMade?: boolean;
  /**
   * Gives the core the passphrase that opens the key file, or makes it (`app.keys.unlock`).
   * Without it a locked store only says it is locked.
   */
  readonly unlockKeys?: (passphrase: string) => Promise<void>;
  readonly addModel: (input: AddModelInput) => Promise<void>;
  readonly removeModel: (model: string) => Promise<void>;
  readonly testModel?: (model: string) => Promise<ModelTest>;
  readonly tryModel?: (input: AddModelInput) => Promise<ModelTest>;
  readonly setDefaultModel?: (model: string) => Promise<void>;
  readonly renameModel?: (model: string, name: string | undefined) => Promise<void>;
}

/**
 * The line saying where the keys are kept, or null for a store with nothing to say (memory, or an
 * older core that does not tell).
 */
export function keyStoreLine(kind: KeyStoreKind | undefined): string | null {
  if (kind === "credentialManager") return say("agentModels.keptCredentialManager");
  if (kind === "keychain") return say("agentModels.keptKeychain");
  if (kind === "secretService") return say("agentModels.keptSecretService");
  if (kind === "encryptedFile") return say("agentModels.keptEncryptedFile");
  if (kind === "interimFile") return say("agentModels.keptInterim");
  return null;
}

/**
 * What a rename of `model` to `value` sends: the name (undefined to show the provider's name
 * again, which a rename to that name also does), or why it cannot. The kit trims the value and
 * cancels an empty one; anything longer than MAX_MODEL_LABEL or holding a character a person
 * cannot see is refused here, before the core refuses it too.
 */
export function renameInput(
  model: AgentModelView,
  value: string,
):
  | { readonly ok: true; readonly name: string | undefined }
  | { readonly ok: false; readonly reason: string } {
  const name = value.trim();
  if (name === "" || name === model.model) return { ok: true, name: undefined };
  if (name.length > MAX_MODEL_LABEL) {
    return { ok: false, reason: say("agentModels.renameTooLong", { limit: MAX_MODEL_LABEL }) };
  }
  if (!check(AGENT_MODEL_LABEL, name).ok) {
    return { ok: false, reason: say("agentModels.renameHidden") };
  }
  return { ok: true, name };
}

/**
 * What a row's More menu does.
 */
export interface RowMenuActions {
  readonly makeDefault?: () => void;
  readonly rename?: () => void;
  readonly remove: () => void;
}

/**
 * A row's More menu: Make default (dimmed on the default, and left out where the host cannot
 * set one), Rename, and Remove, set apart as the one that deletes.
 */
export function rowMenuEntries(isDefault: boolean, actions: RowMenuActions): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (actions.makeDefault !== undefined) {
    entries.push({
      label: say("agentModels.makeDefault"),
      icon: "star",
      disabled: isDefault,
      ...(isDefault ? { description: say("agentModels.isDefault") } : {}),
      run: actions.makeDefault,
    });
  }
  if (actions.rename !== undefined) {
    entries.push({ label: say("agentModels.rename"), icon: "pencil", run: actions.rename });
  }
  if (entries.length > 0) entries.push({ label: "", separator: true });
  entries.push({
    label: say("agentModels.remove"),
    icon: "trash",
    danger: true,
    run: actions.remove,
  });
  return entries;
}

/**
 * Where a row's test stands, with the sentence a failure says.
 */
interface RowTest {
  readonly state: NuiModelTest;
  readonly message?: string;
}

/**
 * The list itself, once its messages are in.
 */
function AgentModelsList(props: AgentModelsProps): ReactNode {
  const translate = useTranslate();
  const [adding, setAdding] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [removing, setRemoving] = useState<AgentModelView | null>(null);
  // A locked key file takes no new key, so Add model waits for Unlock keys.
  const locked = props.keysLocked === true && props.unlockKeys !== undefined;
  const full = props.models.length >= MAX_AGENT_MODELS || locked;
  const kept = keyStoreLine(props.keyStore);
  return (
    <Nui.Section title={translate("agentModels.title")} collapsible={false} divider={false}>
      <p className="text-small m-0 text-muted-foreground">
        {translate("agentModels.intro")}
      </p>
      {kept === null
        ? null
        : (
          <p className="text-small m-0 text-muted-foreground" data-key-store={props.keyStore}>
            {kept}
          </p>
        )}
      <ModelRows {...props} onRemove={setRemoving} />
      <div className="flex flex-wrap gap-[var(--space-2)]">
        {locked
          ? (
            <Nui.Button icon="lock" onClick={() => setUnlocking(true)}>
              {translate("agentModels.unlock")}
            </Nui.Button>
          )
          : null}
        <Nui.Button icon="plus" disabled={full} onClick={() => setAdding(true)}>
          {translate("agentModels.add")}
        </Nui.Button>
      </div>
      {unlocking && props.unlockKeys !== undefined
        ? (
          <UnlockKeysDialog
            made={props.keysFileMade !== false}
            onClose={() => setUnlocking(false)}
            onUnlock={async (passphrase) => {
              await props.unlockKeys?.(passphrase);
              setUnlocking(false);
            }}
          />
        )
        : null}
      {adding
        ? (
          <AddModelDialog
            onClose={() => setAdding(false)}
            {...(props.tryModel === undefined ? {} : { onTry: props.tryModel })}
            onAdd={async (input) => {
              await props.addModel(input);
              setAdding(false);
            }}
          />
        )
        : null}
      {removing === null ? null : (
        <RemoveModelDialog
          model={modelRowText(removing).title}
          onRemove={() => {
            const model = removing;
            setRemoving(null);
            void props.removeModel(model.id).catch((error) => unlessCoreFailed(error, undefined));
          }}
          onCancel={() => setRemoving(null)}
        />
      )}
    </Nui.Section>
  );
}

/**
 * The rows, each a kit ModelRow with its own test, its More menu and its rename, and a line for a
 * change the core refused.
 */
function ModelRows(
  props: AgentModelsProps & { readonly onRemove: (model: AgentModelView) => void },
): ReactNode {
  const translate = useTranslate();
  const [tests, setTests] = useState<ReadonlyMap<string, RowTest>>(new Map());
  const [menu, setMenu] = useState<{ model: AgentModelView; anchor: HTMLElement } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  // A core that says there is no default (null) has no model chosen yet, so no row is badged; one that
  // names none at all (undefined, an older core) asks its first model, so that row is.
  const chosen = props.defaultModel === null
    ? undefined
    : askedModel(props.models, props.defaultModel)?.id;
  const report = (id: string, test: RowTest) => setTests((now) => new Map(now).set(id, test));
  const refused = (failure: unknown) =>
    setRefusal(refusalLine(failure, say("agentModels.changeRefused")));
  const test = (model: AgentModelView) => runRowTest(props.testModel, model.id, report);
  const rename = (model: AgentModelView, value: string) => {
    setRenaming(null);
    commitRename(model, value, props.renameModel, setRefusal);
  };
  return (
    <>
      <Nui.List label={translate("agentModels.title")} empty={translate("agentModels.empty")} flush>
        {props.models.map((model) => (
          <Nui.ModelRow
            key={model.id}
            id={`model-row-${model.id}`}
            {...modelRowText(model)}
            isDefault={model.id === chosen}
            test={tests.get(model.id)?.state ?? "idle"}
            {...rowMessage(tests.get(model.id))}
            menuOpen={menu?.model.id === model.id}
            editing={renaming === model.id ? "title" : false}
            onEditRequest={() => props.renameModel === undefined ? null : setRenaming(model.id)}
            onCommit={(_part, value) => rename(model, value)}
            onCancel={() => setRenaming(null)}
            onAction={(action) => {
              // A line about an earlier change goes once the person does something else.
              setRefusal(null);
              if (action === "test") test(model);
              else setMenu(menuFor(model, document));
            }}
          />
        ))}
      </Nui.List>
      {refusal === null
        ? null
        : <p className="text-small m-0 text-destructive" role="alert">{refusal}</p>}
      {menu === null ? null : (
        <RowMenu
          {...props}
          model={menu.model}
          anchor={menu.anchor}
          isDefault={menu.model.id === chosen}
          onRename={() => setRenaming(menu.model.id)}
          onRefused={refused}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/**
 * Renames a model as its row's field committed it, saying a refusal, the page's or the core's, on
 * the line under the list (`tell`), and clearing that line otherwise.
 */
function commitRename(
  model: AgentModelView,
  value: string,
  renameModel: AgentModelsProps["renameModel"],
  tell: (line: string | null) => void,
): void {
  const input = renameInput(model, value);
  tell(input.ok ? null : input.reason);
  if (!input.ok || input.name === model.name) return;
  renameModel?.(model.id, input.name).catch((failure: unknown) =>
    tell(refusalLine(failure, say("agentModels.changeRefused")))
  );
}

/**
 * The failure sentence a row's test says, as the kit's `testMessage`; nothing otherwise.
 */
function rowMessage(test: RowTest | undefined): { testMessage?: string } {
  return test?.message === undefined ? {} : { testMessage: test.message };
}

/**
 * The row's More button, which its menu opens against, or null when the row is not drawn.
 */
function menuFor(
  model: AgentModelView,
  page: Document,
): { model: AgentModelView; anchor: HTMLElement } | null {
  const anchor = page.getElementById(`model-row-${model.id}`)
    ?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
  return anchor === null || anchor === undefined ? null : { model, anchor };
}

/**
 * Tests a model and reports where its row's test stands as it goes. A refusal (a model removed
 * meanwhile, a key the store lost) is said as the failure.
 */
function runRowTest(
  testModel: AgentModelsProps["testModel"],
  id: string,
  report: (id: string, test: RowTest) => void,
): void {
  if (testModel === undefined) {
    report(id, { state: "failed", message: say("agentModels.testUnavailable") });
    return;
  }
  report(id, { state: "testing" });
  testModel(id).then(
    (outcome) =>
      report(id, outcome.ok ? { state: "ok" } : { state: "failed", message: outcome.text }),
    (failure: unknown) =>
      report(id, {
        state: "failed",
        message: refusalLine(failure, say("agentModels.testUnavailable")),
      }),
  );
}

/**
 * A row's More menu, open against its More button.
 */
function RowMenu(
  props: AgentModelsProps & {
    readonly model: AgentModelView;
    readonly anchor: HTMLElement;
    readonly isDefault: boolean;
    readonly onRemove: (model: AgentModelView) => void;
    readonly onRename: () => void;
    readonly onRefused: (failure: unknown) => void;
    readonly onClose: () => void;
  },
): ReactNode {
  const { model, setDefaultModel } = props;
  const entries = rowMenuEntries(props.isDefault, {
    ...(setDefaultModel === undefined
      ? {}
      : { makeDefault: () => void setDefaultModel(model.id).catch(props.onRefused) }),
    ...(props.renameModel === undefined ? {} : { rename: props.onRename }),
    remove: () => props.onRemove(model),
  });
  return (
    <PopupMenu
      at={{ x: 0, y: 0 }}
      anchor={props.anchor}
      placement="bottom-end"
      label={say("agentModels.moreFor", { model: modelRowText(model).title })}
      entries={entries}
      onClose={() => {
        if (props.anchor.isConnected) props.anchor.focus();
        props.onClose();
      }}
    />
  );
}

/**
 * What the Remove model confirmation takes.
 */
export interface RemoveModelConfirmProps {
  /**
   * The model's name, as the list shows it.
   */
  readonly model: string;
  readonly onRemove: () => void;
  readonly onCancel: () => void;
}

/**
 * The confirmation before a model and its key are removed, drawn once its words have arrived.
 */
export const RemoveModelConfirm: (props: RemoveModelConfirmProps) => ReactNode = inSlice(
  "agents",
  RemoveModelDialog,
);

/**
 * The confirmation itself: Remove is drawn as destructive, so focus arrives on Cancel and Enter
 * on arrival keeps the model and its key (#1192). Cancel, Escape and the close button all keep it.
 */
function RemoveModelDialog(props: RemoveModelConfirmProps): ReactNode {
  const translate = useTranslate();
  const remove = translate("agentModels.remove");
  const cancel = translate("agentModels.cancel");
  return (
    <Nui.Dialog
      open
      size="sm"
      icon="info"
      destructive
      title={translate("agentModels.removeTitle", { model: props.model })}
      description={translate("agentModels.removeDescription")}
      actions={rowActions([remove, cancel], "destructive")}
      closeLabel={cancel}
      onAction={(value) => (value === remove ? props.onRemove() : props.onCancel())}
      onClose={props.onCancel}
    />
  );
}

export type { AddModelDialogProps };

/**
 * The Add model dialog, drawn once its words have arrived.
 */
export const AddModelDialog: (props: AddModelDialogProps) => ReactNode = inSlice(
  "agents",
  AddModelForm,
);
