/**
 * @module
 * Add a model (#926, #1440, ADR-0207, ADR-0546): the kit's ModelForm in a dialog. Provider opens
 * a menu of the provider kinds, OpenRouter first (its address filled in and fixed, a key
 * required), the services with an address of their own, any OpenAI-compatible service (the address
 * the person gives, a key required) and the local servers (an address on this computer or
 * network, a key if they set one). The kit draws one of Key and
 * Address; a provider that needs both gets the key field from here, placed in the kit's form
 * after its address field, so Tab, Enter and the order a person reads are the form's own. Model
 * opens a field for the name the provider lists the model by. Test asks the provider for its
 * models before anything is kept (`app.provider.try`); Add model sets up the provider
 * (`app.provider.add`) and keeps the model as a favorite (`app.model.favorite`), `modelsSection.tsx`.
 * The key goes once, in the one command that takes it, and the form drops it with the dialog.
 *
 * The kit's form has no Cancel here: its Cancel would sit after the primary, and in a row of
 * buttons the primary is on the right (#1281). The dialog's close button and Escape cancel.
 *
 * ```mermaid
 * flowchart LR
 *   PROVIDER["Provider menu: the kinds"] --> FORM["Kit ModelForm"]
 *   FORM -->|"key or address, as typed"| INPUT["formInput: the command input"]
 *   EXTRA["Key field, for a provider with an address"] --> INPUT
 *   PICK["Model field"] --> INPUT
 *   INPUT -->|"Test"| TRY["app.provider.try"]
 *   INPUT -->|"Add model"| ADD["app.provider.add, app.model.favorite"]
 * ```
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Nui, type NuiModelTest } from "@notorious/ui/kit";
import {
  MAX_MODEL_KEY,
  MAX_MODEL_NAME,
  MODEL_PROVIDER_KINDS,
  type ModelProviderKind,
  modelProviderKind,
  type ModelTest,
} from "@notorious/protocol";
import { providerProblem } from "@notorious/protocol/providers";
import {
  addRefusal,
  type MenuEntry,
  PopupMenu,
  providerHint,
  providerLabel,
  rowButtons,
} from "@notorious/app/plugin";
import { translate as say, useTranslate } from "./aiAgentWords.ts";

/**
 * The form's id, which names the kit's provider and model Selects (`add-model-provider`,
 * `add-model-model`) that the menu and the model field open against.
 */
export const FORM_ID = "add-model";

/**
 * What the form makes: the provider's kind, the model's name, the address and the key, as typed.
 * It is not a command's input: the page sends the provider's and the favorite's commands from it
 * (`modelsSection.tsx`) until the provider setup of agent chat step 12 replaces this form.
 */
export interface AddModelInput {
  readonly provider: string;
  readonly model: string;
  readonly endpoint: string;
  readonly key?: string;
}

/**
 * The first provider in the list, OpenRouter, or a stand-in if the list were empty, which it
 * is not.
 */
export function firstKind(): ModelProviderKind {
  return MODEL_PROVIDER_KINDS[0] ?? {
    id: "openrouter",
    label: providerLabel("openrouter"),
    hint: "",
    endpoint: "",
    keyRequired: true,
    local: false,
    fixedEndpoint: true,
    discovery: "openai-compatible",
  };
}

/**
 * The field the kit draws for a provider: Key for one whose address is fixed, Address for the
 * others, whose key (when they take one) is the form's own field.
 */
export function kitField(kind: ModelProviderKind): "key" | "address" {
  return kind.fixedEndpoint ? "key" : "address";
}

/**
 * The command input the form makes: the kit's field read as the key or the address, the model's
 * name, and the key field for a provider with an address. Each is trimmed (a pasted key often has
 * a line break after it), and an empty key is no key.
 */
export function formInput(
  kind: ModelProviderKind,
  typed: string,
  model: string,
  key: string,
): AddModelInput {
  const given = (kind.fixedEndpoint ? typed : key).trim();
  return {
    provider: kind.id,
    model: model.trim(),
    endpoint: kind.fixedEndpoint ? kind.endpoint : typed.trim(),
    ...(given === "" ? {} : { key: given }),
  };
}

/**
 * What stops the form being sent, and the field it is said on, or null when nothing does. An
 * empty model opens the model field rather than being said.
 */
export function formProblem(
  kind: ModelProviderKind,
  input: AddModelInput,
): { readonly field: "kit" | "key" | "model"; readonly text: string } | null {
  if (input.model === "") return { field: "model", text: say("agentModels.chooseModel") };
  const keyField = kind.fixedEndpoint ? "kit" : "key";
  if (!kind.fixedEndpoint && input.endpoint === "") {
    return { field: "kit", text: say("agentModels.needAddress") };
  }
  if (kind.keyRequired && input.key === undefined) {
    return { field: keyField, text: say("agentModels.needKey") };
  }
  const asked = { kind: input.provider, address: input.endpoint };
  const problem = providerProblem({
    ...asked,
    ...(input.key === undefined ? {} : { key: input.key }),
  });
  if (problem === null) return null;
  // The key is the problem when the same provider with a well-formed key in its place has none.
  const keyAlone = providerProblem({ ...asked, key: "k" }) === null;
  return { field: keyAlone ? keyField : "kit", text: problem };
}

/**
 * Where a menu or popover opened from a field of the dialog is drawn: the dialog's own layer, beside
 * the dialog's panel, or the page when the field is not in a dialog. Drawn inside the panel, a menu
 * taller than the panel was clipped by it, and focusing a row below its edge scrolled the panel,
 * which moved the field the menu is placed against, which moved the menu: without end for the
 * providers lower in the list (Ollama, any OpenAI-compatible service), and the page fell to its
 * error boundary.
 */
export function dialogLayer(anchor: Element | null): Element {
  return anchor?.closest("[role='dialog']")?.parentElement ?? document.body;
}

/**
 * What the Add model dialog takes.
 */
export interface AddModelDialogProps {
  readonly onClose: () => void;
  readonly onAdd: (input: AddModelInput) => Promise<void>;
  /**
   * Tests the model as typed (`app.model.try`). Without it, Test says the model cannot be tested.
   */
  readonly onTry?: (input: AddModelInput) => Promise<ModelTest>;
  /**
   * The provider to start on, for a story; the first in the list otherwise.
   */
  readonly initialProvider?: string;
  /**
   * The model's name to start with, for a story.
   */
  readonly initialModel?: string;
}

/**
 * Where a test stands, with the sentence a failure says.
 */
interface TestState {
  readonly state: NuiModelTest;
  readonly message?: string;
}

/**
 * What the form holds and does: the provider, the model's name, the form's own key field, the
 * test and the error a field says, and the menu and the model field while they are open.
 */
function useAddModel(props: AddModelDialogProps) {
  const [kind, setKind] = useState(modelProviderKind(props.initialProvider) ?? firstKind());
  const [model, setModel] = useState(props.initialModel ?? "");
  const [key, setKey] = useState("");
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [picking, setPicking] = useState(false);
  const [test, setTest] = useState<TestState>({ state: "idle" });
  const [error, setError] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  // A form that is not ready says why on its field; one with no model opens the model field.
  const ready = (typed: string): AddModelInput | null => {
    const input = formInput(kind, typed, model, key);
    const problem = formProblem(kind, input);
    if (problem === null) return input;
    if (problem.field === "model") setPicking(true);
    else setError({ field: problem.field, text: problem.text });
    return null;
  };
  const submit = (typed: string) => {
    const input = busy ? null : ready(typed);
    if (input === null) return;
    setBusy(true);
    props.onAdd(input).then(
      // The dialog closes and takes the form, and the key with it.
      () => setKey(""),
      (failure: unknown) => {
        setError({ field: "kit", text: addRefusal(failure) });
        setBusy(false);
      },
    );
  };
  const tryIt = (typed: string) => {
    const input = test.state === "testing" ? null : ready(typed);
    if (input !== null) runTry(props.onTry, input, setTest);
  };
  // Anything that changes the model the test asked makes its result stale.
  const choose = (next: ModelProviderKind) => {
    setKind(next);
    setError(null);
    setTest({ state: "idle" });
  };
  const pick = (value: string | null) => {
    setPicking(false);
    if (value !== null) setModel(value);
    setTest({ state: "idle" });
  };
  const typeKey = (value: string) => {
    setKey(value);
    setError(null);
  };
  const held = { kind, model, key, menu, picking, test, error };
  return { ...held, setMenu, setPicking, submit, tryIt, choose, pick, typeKey };
}

/**
 * An error a field says: the kit's key or address field, or the form's own key field.
 */
interface FieldError {
  readonly field: "kit" | "key";
  readonly text: string;
}

/**
 * The dialog's form, once its messages are in.
 */
export function AddModelForm(props: AddModelDialogProps): ReactNode {
  const translate = useTranslate();
  const form = useAddModel(props);
  const holder = useRef<HTMLDivElement>(null);
  const keyHost = useKeyHost(holder, form.kind);
  const { kind, test, error } = form;
  // The key field is drawn into the kit's form through a portal, given beside the dialog rather
  // than in it: the dialog reads its children as parts, and a portal is not one.
  const keyField = keyHost === null || kind.fixedEndpoint ? null : createPortal(
    <KeyField
      kind={kind}
      value={form.key}
      {...(error?.field === "key" ? { error: error.text } : {})}
      onChange={form.typeKey}
    />,
    keyHost,
  );
  return (
    <>
      {keyField}
      <Nui.Dialog
        open
        size="md"
        title={translate("agentModels.dialogTitle")}
        description={providerHint(kind)}
        closeLabel={translate("agentModels.cancel")}
        onClose={() => props.onClose()}
      >
        <div ref={holder} style={{ display: "contents" }}>
          <Nui.ModelForm
            id={FORM_ID}
            provider={providerLabel(kind.id)}
            onProviderClick={() => form.setMenu(document.getElementById(`${FORM_ID}-provider`))}
            field={kitField(kind)}
            model={form.model}
            onModelClick={() => form.setPicking(true)}
            test={test.state}
            {...(test.message === undefined ? {} : { testMessage: test.message })}
            {...(error?.field === "kit" ? { error: error.text } : {})}
            onTest={form.tryIt}
            onSubmit={form.submit}
            submitLabel={translate("agentModels.add")}
          />
        </div>
      </Nui.Dialog>
      {form.menu === null ? null : createPortal(
        <ProviderMenu
          kind={kind}
          anchor={form.menu}
          onChoose={form.choose}
          onClose={() => form.setMenu(null)}
        />,
        dialogLayer(form.menu),
      )}
      {form.picking
        ? createPortal(
          <ModelField value={form.model} onDone={form.pick} />,
          dialogLayer(document.getElementById(`${FORM_ID}-model`)),
        )
        : null}
    </>
  );
}

/**
 * Runs a test of the model as typed and reports where it stands as it goes. A refusal (the core
 * checks the input again) is said as a failure, cut to a line.
 */
function runTry(
  onTry: AddModelDialogProps["onTry"],
  input: AddModelInput,
  report: (state: TestState) => void,
): void {
  if (onTry === undefined) {
    report({ state: "failed", message: say("agentModels.testUnavailable") });
    return;
  }
  report({ state: "testing" });
  onTry(input).then(
    (outcome) => report(outcome.ok ? { state: "ok" } : { state: "failed", message: outcome.text }),
    (failure: unknown) => report({ state: "failed", message: addRefusal(failure) }),
  );
}

/**
 * The element the form's own key field is drawn into: a box with no box of its own
 * (`display: contents`), put in the kit's form straight after its address field, so the field
 * takes the form's spacing, its Tab order and its Enter. Null until the form is drawn, and while
 * the provider's address is fixed (the kit's own field is then the key).
 */
function useKeyHost(
  holder: { readonly current: HTMLDivElement | null },
  kind: ModelProviderKind,
): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const form = holder.current?.querySelector("form");
    const address = form?.querySelector<HTMLInputElement>('input[name="address"]');
    if (form === null || form === undefined || address === null || address === undefined) {
      setHost(null);
      return;
    }
    fillAddress(address, kind);
    // The kit's field is the form's child that holds the address input.
    let field: Element = address;
    while (field.parentElement !== null && field.parentElement !== form) {
      field = field.parentElement;
    }
    const made = document.createElement("div");
    made.style.display = "contents";
    made.dataset["slot"] = "model-key";
    form.insertBefore(made, field.nextSibling);
    setHost(made);
    return () => made.remove();
  }, [holder, kind]);
  return host;
}

/**
 * Starts the kit's address field on the provider's own address (a model on this computer's
 * usual one), and empties it of another provider's: the field is the kit's, so what is typed in
 * it is read only when the form is tested or sent.
 */
export function fillAddress(input: { value: string }, kind: ModelProviderKind): void {
  const others = MODEL_PROVIDER_KINDS.map((other) => other.endpoint).filter((value) =>
    value !== ""
  );
  if (input.value === "" || others.includes(input.value)) input.value = kind.endpoint;
}

/**
 * The key field the form draws for a provider with an address: a password field that never
 * shows what is in it, required or optional as the provider says.
 */
function KeyField(
  props: {
    readonly kind: ModelProviderKind;
    readonly value: string;
    readonly error?: string;
    readonly onChange: (value: string) => void;
  },
): ReactNode {
  const translate = useTranslate();
  return (
    <Nui.Field
      label={translate(props.kind.keyRequired ? "agentModels.key" : "agentModels.keyOptional")}
      htmlFor={`${FORM_ID}-key`}
      description={translate("agentModels.keyDescription")}
      {...(props.error === undefined ? {} : { error: props.error })}
    >
      <Nui.Input
        id={`${FORM_ID}-key`}
        name="model-key"
        type="password"
        mono
        autoComplete="off"
        value={props.value}
        maxLength={MAX_MODEL_KEY}
        invalid={props.error !== undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Nui.Field>
  );
}

/**
 * The provider list, opened from the kit's provider Select: OpenRouter first, each with its
 * line, the chosen one marked.
 */
function ProviderMenu(
  props: {
    readonly kind: ModelProviderKind;
    readonly anchor: HTMLElement;
    readonly onChoose: (kind: ModelProviderKind) => void;
    readonly onClose: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  const entries: MenuEntry[] = MODEL_PROVIDER_KINDS.map((kind) => ({
    label: providerLabel(kind.id),
    description: providerHint(kind),
    type: "radio",
    checked: kind.id === props.kind.id,
    run: () => props.onChoose(kind),
  }));
  return (
    <PopupMenu
      at={{ x: 0, y: 0 }}
      anchor={props.anchor}
      width={360}
      label={translate("agentModels.provider")}
      entries={entries}
      onClose={() => {
        props.anchor.focus();
        props.onClose();
      }}
    />
  );
}

/**
 * The model's name, typed in a field under the kit's model Select: the name the provider lists
 * it by. Enter or Use keeps it; Escape, Cancel or a press outside keeps the one before.
 */
function ModelField(
  props: { readonly value: string; readonly onDone: (value: string | null) => void },
): ReactNode {
  const translate = useTranslate();
  const [value, setValue] = useState(props.value);
  const anchor = typeof document === "undefined"
    ? null
    : document.getElementById(`${FORM_ID}-model`);
  const done = (kept: string | null) => {
    anchor?.focus();
    props.onDone(kept);
  };
  const named = value.trim();
  return (
    <Nui.Popover
      open
      label={translate("agentModels.modelName")}
      {...(anchor === null ? {} : { anchor })}
      placement="bottom-start"
      width={360}
      onClose={() => done(null)}
    >
      <form
        className="flex flex-col gap-[var(--space-3)]"
        onSubmit={(event) => {
          event.preventDefault();
          if (named !== "") done(named);
        }}
      >
        <Nui.Field
          label={translate("agentModels.modelName")}
          htmlFor={`${FORM_ID}-model-name`}
          description={translate("agentModels.modelNameDescription")}
        >
          <Nui.Input
            id={`${FORM_ID}-model-name`}
            autoFocus
            autoComplete="off"
            value={value}
            maxLength={MAX_MODEL_NAME}
            onChange={(event) => setValue(event.target.value)}
          />
        </Nui.Field>
        <div className="flex justify-end gap-[var(--space-2)]">
          {rowButtons([
            { label: translate("agentModels.useModel"), value: "use", disabled: named === "" },
            { label: translate("agentModels.cancel"), value: "cancel", variant: "ghost" },
          ], { submit: true, size: "sm", onAction: () => done(null) })}
        </div>
      </form>
    </Nui.Popover>
  );
}
