/**
 * @module
 * Onboarding, the first run (docs/product/app-flows.md, section 2): four steps drawn with the
 * kit's OnboardingStep. Welcome says what Notorious is; Create your vault names it and where it
 * goes; Your first project makes a project and its first board, or is skipped; Bring your agents
 * offers a model provider and an agent, and opens Settings, Agents, where both
 * are made. An agent connects with its own key, so no address is given out here. Finishing opens
 * the new board, or Home when the project was skipped.
 */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useToastClearAbove } from "./toastClearAbove.ts";
import { Nui, type NuiAction } from "@notorious/ui/kit";
import { type RowActionInput, rowActions } from "./buttonRow.tsx";
import type { AppSnapshot } from "./types.ts";
import { failureField, MAX_VAULT_NAME, vaultNameProblem } from "./vaultName.ts";
import { FolderField } from "./folderField.tsx";
import { joinPath, OpenVault, refusalWords, splitFolder } from "./welcome.tsx";
import { translate as translateNow, useTranslate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";
import {
  type ClipboardWriter,
  type CopyOutcome,
  copyText,
  pageClipboard,
} from "./clipboardText.ts";
import { MAX_PROJECT_NAME } from "./vaultHome/nameDialog.tsx";

/**
 * Where onboarding is: the step, and the board the first project made, if one.
 */
export interface OnboardingState {
  readonly step: 1 | 2 | 3 | 4;
  readonly board: string | null;
}

/**
 * What onboarding asks the app to do.
 */
export interface OnboardingActions {
  createVault(name: string, location: string): Promise<void>;
  /**
   * Opens a vault the person already has by its folder, which ends onboarding.
   */
  openVault(path: string): Promise<void>;
  /**
   * Makes the first project and its first board; answers the board's tree id.
   */
  createProject(name: string): Promise<string | null>;
  move(state: OnboardingState): void;
  /**
   * Ends onboarding, on the board made in step 3 or on Home.
   */
  finish(board: string | null): void;
  /**
   * Ends onboarding as `finish` does, then opens Settings, Agents, where the model provider is added
   * and an agent is created.
   */
  setUpAgents(board: string | null): void;
}

/**
 * The line every step's failure shows under its fields.
 */
function reason(failure: unknown): string {
  return refusalWords(failure);
}

/**
 * What the person has typed on the vault step: a field not yet typed in is absent, and shows the
 * default.
 */
export interface VaultDraft {
  readonly name?: string;
  readonly location?: string;
}

/**
 * Onboarding, on its own lifted panel.
 */
export const Onboarding = inVaultMessages(OnboardingScreen);

/**
 * What onboarding is given.
 */
interface OnboardingProps {
  readonly app: AppSnapshot;
  readonly state: OnboardingState;
  readonly actions: OnboardingActions;
}

/**
 * Onboarding once its messages are in.
 */
function OnboardingScreen(props: OnboardingProps): ReactNode {
  const translate = useTranslate();
  const { state, actions } = props;
  // What was typed on the vault step outlives the step, so Back and Get started again find it.
  const [draft, setDraft] = useState<VaultDraft>({});
  const step = state.step === 1
    ? <WelcomeStep actions={actions} lost={props.app.lostVault ?? null} />
    : state.step === 2
    ? (
      <VaultStep
        draft={draft}
        onDraft={setDraft}
        location={props.app.defaultLocation}
        actions={actions}
      />
    )
    : state.step === 3
    ? <ProjectStep actions={actions} />
    : (
      <AiStep
        endpoint={props.app.agentEndpoint ?? null}
        moved={props.app.agentEndpointMoved === true}
        board={state.board}
        actions={actions}
      />
    );
  // A toast after a crash stands above the step's buttons, never over them (#3971).
  const screen = useRef<HTMLElement>(null);
  useToastClearAbove(screen);
  return (
    <div className="nui-workspace">
      <main
        ref={screen}
        className="nui-lifted flex min-h-0 flex-1 flex-col p-[var(--page-padding)]"
        aria-label={translate("welcome.getStarted")}
      >
        {step}
      </main>
    </div>
  );
}

/**
 * A step's two actions as the kit's OnboardingStep takes them, in the order they are drawn. The
 * kit draws its `primary` first and its `secondary` after it, so a step with both hands them over
 * the other way round, each with its variant named: the secondary first, outlined, and the
 * primary after it in ink, the last of the row (#1281). A right-to-left page mirrors the row.
 */
export function stepActions(
  primary: RowActionInput,
  secondary?: RowActionInput,
): { readonly primary: NuiAction; readonly secondary?: NuiAction } {
  const [first, second] = rowActions(secondary === undefined ? [primary] : [primary, secondary]);
  return second === undefined
    ? { primary: first ?? "" }
    : { primary: first ?? "", secondary: second };
}

/**
 * The kit starts focus on the button in its first place when a step has no field, which
 * `stepActions` makes the secondary; this moves it on to the primary, so Enter on arrival still
 * takes the step's main way forward. Focus a field took is left where it is. A step that shows the
 * agent address (on a port other than the usual one, ADR-0684) has its Copy first in the page's
 * order, so the kit starts there; that is moved on to the primary too, as it is not a field.
 */
export function useStartOnPrimary(id: string): void {
  useEffect(() => {
    const step = document.getElementById(id);
    const focused = document.activeElement;
    if (step === null || !(focused instanceof HTMLElement)) return;
    const kitStart = focused.closest(".nui-onboarding-step__primary") ??
      focused.closest(".nui-copy-field");
    if (kitStart === null) return;
    const primary = step.querySelector(
      '.nui-onboarding-step__actions button[data-variant="default"]:not([disabled])',
    );
    if (primary instanceof HTMLElement) primary.focus();
  }, [id]);
}

/**
 * The parts of a key press `takesStepForward` reads, so a test can hand it plain values.
 */
export interface StepKeyPress {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  /**
   * Whether an input method's composition is open: its Enter confirms the composition and
   * must never take the step.
   */
  readonly isComposing: boolean;
  /**
   * 229 on the Enter that ends a composition in browsers that send it after `compositionend`.
   */
  readonly keyCode: number;
}

/**
 * Whether a key press in a step's name field takes the step's main way forward: a plain Enter,
 * outside an input method's composition. The kit's step has no form, so without this a person
 * who types a name and presses Enter, as every field of the app allows, waits on a step that
 * ignores them.
 */
export function takesStepForward(press: StepKeyPress): boolean {
  if (press.key !== "Enter") return false;
  if (press.shiftKey || press.ctrlKey || press.altKey || press.metaKey) return false;
  return !press.isComposing && press.keyCode !== 229;
}

/**
 * The key handler for a step's name field: Enter runs `forward` when the step is ready to go on.
 */
function forwardOnEnter(
  ready: boolean,
  forward: () => void,
): (event: KeyboardEvent<HTMLInputElement>) => void {
  return (event) => {
    const press: StepKeyPress = {
      key: event.key,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      isComposing: event.nativeEvent.isComposing,
      keyCode: event.keyCode,
    };
    if (!takesStepForward(press) || !ready) return;
    event.preventDefault();
    forward();
  };
}

/**
 * Step 1: what Notorious is, and the two ways in.
 */
function WelcomeStep(
  props: {
    readonly actions: OnboardingActions;
    /**
     * A vault found where onboarding puts the first one, when the app data folder was lost.
     */
    readonly lost: string | null;
  },
): ReactNode {
  const translate = useTranslate();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const lost = props.lost;
  const openLost = (folder: string) =>
    void props.actions.openVault(folder).catch((failure) => setError(reason(failure)));
  const getStarted = translate("welcome.getStarted");
  const openLostLabel = lost === null
    ? ""
    : translate("onboarding.openLost", { name: lostName(lost) });
  const id = useId();
  useStartOnPrimary(id);
  return (
    <>
      <Nui.OnboardingStep
        id={id}
        step={1}
        steps={4}
        media={<Nui.Logo variant="stacked" size={160} />}
        description={translate("welcome.tagline")}
        {...stepActions(
          lost === null ? getStarted : openLostLabel,
          translate(lost === null ? "welcome.openExisting" : "onboarding.openAnother"),
        )}
        onAction={(value) => {
          if (value === getStarted) props.actions.move({ step: 2, board: null });
          else if (lost !== null && value === openLostLabel) openLost(lost);
          else setOpening(true);
        }}
      >
        {lost === null ? null : (
          <Nui.Notice tone="info" title={translate("onboarding.lostTitle")}>
            {translate("onboarding.lostBody", { name: lostName(lost), path: lost })}
          </Nui.Notice>
        )}
        {error === undefined
          ? null
          : <Nui.Notice tone="danger" title={translate("welcome.cantOpen")}>{error}</Nui.Notice>}
      </Nui.OnboardingStep>
      {opening
        ? (
          <OpenVault
            onOpen={props.actions.openVault}
            onCreateHere={(path) => {
              const { location, name } = splitFolder(path);
              return props.actions.createVault(name, location);
            }}
            onClose={() => setOpening(false)}
          />
        )
        : null}
    </>
  );
}

/**
 * A vault folder's name, the last part of its path.
 */
export function lostName(folder: string): string {
  return folder.split(/[\\/]/).filter((part) => part !== "").at(-1) ?? folder;
}

/**
 * Step 2: the vault's name and where it goes, with the whole path it will have.
 */
function VaultStep(
  props: {
    readonly location: string;
    readonly actions: OnboardingActions;
    readonly draft: VaultDraft;
    readonly onDraft: (draft: VaultDraft) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const name = props.draft.name ?? translateNow("welcome.defaultName");
  const location = props.draft.location ?? props.location;
  const setName = (typed: string) => props.onDraft({ ...props.draft, name: typed });
  const setLocation = (typed: string) => props.onDraft({ ...props.draft, location: typed });
  // A name problem shows under Name and a folder problem under Location (#465).
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setError(undefined);
    const problem = vaultNameProblem(name);
    setNameError(problem ?? undefined);
    if (problem !== null) return;
    setBusy(true);
    try {
      await props.actions.createVault(name, location);
    } catch (failure) {
      if (failureField(failure) === "name") setNameError(reason(failure));
      else setError(reason(failure));
      setBusy(false);
    }
  };
  const ready = name.trim() !== "" && location.trim() !== "" && !busy;
  return (
    <Nui.OnboardingStep
      step={2}
      steps={4}
      title={translate("onboarding.vaultTitle")}
      description={translate("onboarding.vaultDescription")}
      primary={{ label: translate("welcome.createSubmit"), disabled: !ready, loading: busy }}
      onBack={() => props.actions.move({ step: 1, board: null })}
      onAction={() => void create()}
    >
      <Nui.Field
        label={translate("welcome.nameLabel")}
        htmlFor="onboard-vault-name"
        error={nameError}
      >
        <Nui.Input
          id="onboard-vault-name"
          value={name}
          maxLength={MAX_VAULT_NAME}
          invalid={nameError !== undefined}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(undefined);
          }}
          onKeyDown={forwardOnEnter(ready, () => void create())}
        />
      </Nui.Field>
      <Nui.Field
        label={translate("welcome.locationLabel")}
        htmlFor="onboard-vault-location"
        description={translate("welcome.newFolder", { path: joinPath(location, name) })}
        error={error}
      >
        <FolderField
          id="onboard-vault-location"
          value={location}
          dialogTitle={translate("welcome.chooseWhere", {
            name: name.trim() || translate("onboarding.yourVault"),
          })}
          invalid={error !== undefined}
          onChange={setLocation}
          onFailure={setError}
        />
      </Nui.Field>
    </Nui.OnboardingStep>
  );
}

/**
 * Step 3: the first project, which gets its first board; or Skip.
 */
function ProjectStep(props: { readonly actions: OnboardingActions }): ReactNode {
  const translate = useTranslate();
  const skip = translate("onboarding.skip");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    setError(undefined);
    try {
      // Trimmed as S-PROJECT-NEW and Home trim it, so the name sent is the one judged (#1197).
      const board = await props.actions.createProject(name.trim());
      props.actions.move({ step: 4, board });
    } catch (failure) {
      setError(reason(failure));
      setBusy(false);
    }
  };
  return (
    <Nui.OnboardingStep
      step={3}
      steps={4}
      title={translate("onboarding.projectTitle")}
      description={translate("onboarding.projectDescription")}
      {...stepActions({
        label: translate("onboarding.continue"),
        disabled: name.trim() === "" || busy,
        loading: busy,
      }, skip)}
      // No Back from here on (#462): the vault is made, and going back to make it would make a
      // second one (app-flows.md, section 2).
      back={false}
      onAction={(value) => {
        if (value === skip) props.actions.move({ step: 4, board: null });
        else void create();
      }}
    >
      <Nui.Field
        label={translate("onboarding.projectName")}
        htmlFor="onboard-project"
        error={error}
      >
        <Nui.Input
          id="onboard-project"
          value={name}
          placeholder={translate("sampleProject.name")}
          maxLength={MAX_PROJECT_NAME}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={forwardOnEnter(name.trim() !== "" && !busy, () => void create())}
        />
      </Nui.Field>
    </Nui.OnboardingStep>
  );
}

/**
 * The address agents connect to, with Copy; or, with no address, why not. The core sends no
 * address only when it could not open one (#461), so the warning says so wherever it shows: in
 * Settings the address comes back on that page; elsewhere it says where to find it then (#1214).
 */
export const AgentAddress = inVaultMessages(AgentAddressBody);

/**
 * What the agent address is given.
 */
interface AgentAddressProps {
  readonly endpoint: string | null;
  readonly inSettings?: boolean;
  /**
   * True when the address is on a port other than the usual one because another program holds
   * that (ADR-0684): a calm line under it says an agent set up earlier needs this address.
   */
  readonly moved?: boolean;
  /**
   * Where Copy writes; the page's clipboard by default.
   */
  readonly clipboard?: ClipboardWriter;
  /**
   * The outcome to start from, for stories and tests.
   */
  readonly outcome?: CopyOutcome;
}

/**
 * The agent address once its messages are in. Copy reads Copied only once the clipboard took
 * the address; a refused copy says so under it and leaves the address to select (#1198).
 */
function AgentAddressBody(props: AgentAddressProps): ReactNode {
  const translate = useTranslate();
  const [outcome, setOutcome] = useState<CopyOutcome>(props.outcome ?? "idle");
  if (props.endpoint === null) {
    return (
      <Nui.Notice tone="warning" title={translate("onboarding.noPortTitle")}>
        {translate(props.inSettings === true ? "onboarding.noPortBody" : "onboarding.noPortLater")}
      </Nui.Notice>
    );
  }
  return (
    <>
      <Nui.Field
        label={translate("onboarding.addAgent")}
        description={translate("onboarding.addAgentDescription")}
        error={outcome === "failed" ? translate("onboarding.copyFailed") : undefined}
      >
        <Nui.CopyField
          value={props.endpoint}
          copied={outcome === "copied"}
          onCopy={(value) => {
            void copyText(props.clipboard ?? pageClipboard(), value).then(setOutcome);
          }}
        />
      </Nui.Field>
      {props.moved === true ? <AddressMoved /> : null}
    </>
  );
}

/**
 * The calm line for an address on a port other than the usual one: why, and that an agent set up
 * earlier needs this address (ADR-0684). It states a fact and asks for nothing urgent, so it is
 * plain text and not a warning.
 */
export const AddressMoved = inVaultMessages(AddressMovedBody);

/**
 * The line once its messages are in.
 */
function AddressMovedBody(): ReactNode {
  const translate = useTranslate();
  return (
    <p className="text-small m-0 text-muted-foreground" role="note">
      {translate("onboarding.addressMoved")}
    </p>
  );
}

/**
 * The value of step 4's primary, which sets agents up in Settings.
 */
export const SET_UP_AGENTS = "set-up-agents";

/**
 * The value of step 4's secondary, which ends onboarding without opening Settings.
 */
export const SKIP_AGENTS = "skip-agents";

/**
 * Carries out the action pressed on step 4: Set up in Settings opens Settings, Agents after
 * ending onboarding, Skip for now only ends it, and any other value does nothing.
 */
export function answerAgentsStep(
  value: string,
  board: string | null,
  actions: OnboardingActions,
): void {
  if (value === SET_UP_AGENTS) actions.setUpAgents(board);
  else if (value === SKIP_AGENTS) actions.finish(board);
}

/**
 * Step 4: the two things an agent needs: a model provider and the agent itself. Both are
 * made in Settings, Agents. With no address to connect to, the step says so as Settings does.
 */
function AiStep(
  props: {
    readonly endpoint: string | null;
    readonly moved: boolean;
    readonly board: string | null;
    readonly actions: OnboardingActions;
  },
): ReactNode {
  const translate = useTranslate();
  const id = useId();
  // Enter on arrival takes the main way forward, which is Set up in Settings.
  useStartOnPrimary(id);
  return (
    <Nui.OnboardingStep
      id={id}
      step={4}
      steps={4}
      title={translate("onboarding.agentsTitle")}
      description={translate("onboarding.agentsDescription")}
      {...stepActions(
        { label: translate("onboarding.setUpAgents"), value: SET_UP_AGENTS },
        { label: translate("onboarding.skipForNow"), value: SKIP_AGENTS },
      )}
      // No Back: the vault, and any first project, are already made.
      back={false}
      onAction={(value) => answerAgentsStep(value, props.board, props.actions)}
    >
      <Nui.List label={translate("onboarding.agentsOrder")} flush>
        <Nui.ListRow
          icon={false}
          title={translate("onboarding.agentsFirstTitle")}
          description={translate("onboarding.agentsFirstDescription")}
        />
        <Nui.ListRow
          icon={false}
          title={translate("onboarding.agentsThenTitle")}
          description={translate("onboarding.agentsThenDescription")}
        />
      </Nui.List>
      {props.endpoint === null
        ? <AgentAddress endpoint={null} />
        // On a port other than the usual one the step shows the address, so it is not missed.
        : props.moved
        ? <AgentAddress endpoint={props.endpoint} moved />
        : null}
    </Nui.OnboardingStep>
  );
}
