/**
 * @module
 * The screens before a vault is open (docs/product/app-flows.md, section 2), drawn as the app
 * screens draw them with the kit's parts. With no vault yet, Welcome: the stacked logo, one
 * line on what Notorious is, Get started and Open an existing vault. Once there are vaults, the
 * vault launcher: the recent vaults on the left, the ways to add one on the right. Making a
 * vault asks its name and where it goes (`Documents\Notorious` unless the person picks another
 * place); opening one asks for its folder. Each folder can be typed, or chosen with Browse, which
 * opens Windows' own folder dialog (ADR-0010).
 */
import { MAKE_STILL_MS, type MakingStage, makingStage } from "./vaultMaking.ts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useToastClearAbove } from "./toastClearAbove.ts";
import { Nui } from "@notorious/ui/kit";
import { rowActions } from "./buttonRow.tsx";
import { FolderField } from "./folderField.tsx";
import { Dialog, type MenuEntry, PopupMenu } from "./overlays.tsx";
import { SHOW_IN_EXPLORER, useExplorer } from "./explorer.tsx";
import { BridgeError } from "./bridge.ts";
import { ForgetVaultConfirm } from "./forgetVaultConfirm.tsx";
import { failureField, MAX_VAULT_NAME, vaultNameProblem } from "./vaultName.ts";
import type { AppSnapshot, VaultRecord } from "./types.ts";
import { VAULT_KEY_PATTERN } from "@notorious/protocol";
import { editedAgo } from "./vaultHome/homeHelpers.ts";
import { translate as translateNow, useTranslate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";

/**
 * What the welcome screens ask the app to do.
 */
export interface WelcomeActions {
  createVault(name: string, location: string, encrypted?: boolean): Promise<void>;
  /**
   * Opens a locked vault with the key copied from a device that opens it (`app.vault.unlock`,
   * #1484). Absent where the app cannot, and a locked vault then says what it needs.
   */
  unlockVault?(vault: string, key: string): Promise<void>;
  /**
   * Opens the vault in a folder; with `expect`, only that vault (Locate).
   */
  openVault(path: string, expect?: string): Promise<void>;
  /**
   * Takes a vault off the recent list; its folder is untouched.
   */
  forgetVault(vault: string): Promise<void>;
  /**
   * Shows a recent vault in a window of its own, or brings forward the window that holds it
   * (`app.vault.open_in_window`, #246). Absent where no second window can open.
   */
  openInWindow?(vault: string): Promise<void>;
  /**
   * Reads the app's state again, so a vault that failed to open shows why.
   */
  refresh(): Promise<void>;
}

/**
 * Joins a folder and a name the way Windows writes paths, for showing where a vault will go.
 */
export function joinPath(location: string, name: string): string {
  const separator = location.includes("/") && !location.includes("\\") ? "/" : "\\";
  return `${location.replace(/[\\/]+$/, "")}${separator}${name.trim()}`;
}

/**
 * A path shortened for a row: the drive or root, an ellipsis and the last folder, as the
 * launcher shows `C:\Users\…\My vault`.
 */
export function shortPath(path: string, room = 48): string {
  if (path.length <= room) return path;
  const separator = path.includes("\\") ? "\\" : "/";
  const parts = path.split(separator).filter((part) => part !== "");
  if (parts.length < 3) return `${path.slice(0, room - 1)}…`;
  const head = path.startsWith(separator) ? `${separator}${parts[0]}` : parts[0];
  return `${head}${separator}${parts[1]}${separator}…${separator}${parts.at(-1)}`;
}

/**
 * Which dialog is open over the screen.
 */
type Asking =
  | "create"
  | "open"
  | { readonly locate: VaultRecord }
  | { readonly unlock: VaultRecord }
  | { readonly forget: VaultRecord }
  | null;

/**
 * Runs one action at a time, keeping its refusal to show beside the field it is about.
 */
function useRun(): {
  busy: boolean;
  error: string | undefined;
  clear: () => void;
  /**
   * Shows a refusal that came from outside `run`, such as Browse failing.
   */
  fail: (message: string) => void;
  run: (action: () => Promise<void>) => Promise<void>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      setError(refusalWords(failure));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, clear: () => setError(undefined), fail: setError, run };
}

/**
 * The screen before a vault is open: Welcome, or the vault launcher once there are vaults.
 */
export const Welcome = inVaultMessages(WelcomeScreen);

/**
 * The welcome screens once their messages are in.
 */
function WelcomeScreen(
  props: { readonly app: AppSnapshot; readonly actions: WelcomeActions },
): ReactNode {
  const [asking, setAsking] = useState<Asking>(null);
  const opening = useRun();
  const explorer = useExplorer();
  const translate = useTranslate();
  const { recent } = props.app;
  // A toast after a crash stands above the screen's buttons, never over them (#3971).
  const screen = useRef<HTMLElement>(null);
  useToastClearAbove(screen);
  return (
    <div className="nui-workspace">
      <main
        ref={screen}
        className="nui-lifted flex min-h-0 flex-1 flex-col overflow-y-auto p-[var(--page-padding)]"
        aria-label={translate("welcome.label")}
      >
        {recent.length === 0
          ? <FirstRun onCreate={() => setAsking("create")} onOpen={() => setAsking("open")} />
          : (
            <Launcher
              recent={recent}
              windows={props.app.windows}
              error={opening.error}
              onPick={(vault) => {
                // A locked vault asks for its key rather than failing to open again.
                if (vault.status === "locked" && props.actions.unlockVault !== undefined) {
                  return setAsking({ unlock: vault });
                }
                void opening.run(() =>
                  props.actions.openVault(vault.path).catch(async (failure) => {
                    await props.actions.refresh();
                    throw failure;
                  })
                );
              }}
              onAction={(vault, action) => {
                if (action === "locate") setAsking({ locate: vault });
                if (action === "unlock") setAsking({ unlock: vault });
                if (action === "show-in-explorer") explorer?.(vault.path);
                if (action === "open-in-window") {
                  const show = props.actions.openInWindow;
                  if (show !== undefined) void opening.run(() => show(vault.id));
                }
                // Asked first: it only forgets the vault here, and says so (#464).
                if (action === "remove") setAsking({ forget: vault });
              }}
              onCreate={() => setAsking("create")}
              onOpen={() => setAsking("open")}
            />
          )}
      </main>
      {asking === "create"
        ? (
          <CreateVault
            location={props.app.defaultLocation}
            onCreate={props.actions.createVault}
            onClose={() => setAsking(null)}
          />
        )
        : null}
      {asking === "open"
        ? (
          <OpenVault
            onOpen={(path) => props.actions.openVault(path)}
            onCreateHere={(path) => {
              const { location, name } = splitFolder(path);
              return props.actions.createVault(name, location);
            }}
            onClose={() => setAsking(null)}
          />
        )
        : null}
      {asking !== null && typeof asking === "object" && "forget" in asking
        ? (
          <ForgetVaultConfirm
            name={asking.forget.name}
            onRemove={() => {
              setAsking(null);
              void opening.run(() => props.actions.forgetVault(asking.forget.id));
            }}
            onCancel={() => setAsking(null)}
          />
        )
        : null}
      {asking !== null && typeof asking === "object" && "unlock" in asking &&
          props.actions.unlockVault !== undefined
        ? (
          <UnlockVault
            name={asking.unlock.name}
            onUnlock={(key) =>
              props.actions.unlockVault?.(asking.unlock.id, key) ?? Promise.resolve()}
            onClose={() => {
              setAsking(null);
              void props.actions.refresh();
            }}
          />
        )
        : null}
      {asking !== null && typeof asking === "object" && "locate" in asking
        ? (
          <OpenVault
            title={translate("vaultTrouble.findFolder", { name: asking.locate.name })}
            onOpen={(path) => props.actions.openVault(path, asking.locate.id)}
            onClose={() => setAsking(null)}
          />
        )
        : null}
    </div>
  );
}

/**
 * Welcome, the first time: what Notorious is and the two ways in.
 */
function FirstRun(
  props: { readonly onCreate: () => void; readonly onOpen: () => void },
): ReactNode {
  const translate = useTranslate();
  return (
    <div className="flex flex-1 flex-col items-center">
      <div className="my-auto flex w-full max-w-[var(--dialog-width-md)] flex-col items-center gap-[var(--space-8)] text-center">
        <Nui.Logo variant="stacked" size={160} />
        <p className="text-body m-0 text-balance">{translate("welcome.tagline")}</p>
        <div className="flex flex-wrap justify-center gap-[var(--space-2)]">
          {/* Open existing, then Get started: the primary is the last of its row (#1281). */}
          <Nui.Button size="lg" variant="outline" onClick={props.onOpen}>
            {translate("welcome.openExisting")}
          </Nui.Button>
          <Nui.Button size="lg" onClick={props.onCreate}>
            {translate("welcome.getStarted")}
          </Nui.Button>
        </div>
      </div>
    </div>
  );
}

/**
 * What a recent vault's row knows about the windows (#246, ADR-0269): whether another window
 * holds the vault, and whether one more window can open at all.
 */
export interface RowWindows {
  readonly elsewhere: boolean;
  readonly canOpen: boolean;
}

/**
 * A row's windows, from the app's state: a vault whose id another window holds is open elsewhere.
 * An older core says nothing, so no row is.
 */
export function rowWindows(vault: VaultRecord, windows: AppSnapshot["windows"]): RowWindows {
  return {
    elsewhere: windows?.elsewhere.includes(vault.id) === true,
    canOpen: windows?.canOpen === true,
  };
}

/**
 * A recent vault's row menu: Open, or Locate for a vault that can't be found, or Show window for
 * a vault another window holds; Open in new window where a second window can open; Show in File
 * Explorer where it can be opened, then Remove from list. Rename waits for its own change.
 */
export function vaultRowEntries(
  vault: VaultRecord,
  handlers: { readonly open: () => void; readonly action: (action: string) => void },
  canShow = false,
  windows: RowWindows = { elsewhere: false, canOpen: false },
): MenuEntry[] {
  const settled = vault.status === null || vault.status === undefined;
  const first: MenuEntry = vault.status === "missing"
    ? {
      label: translateNow("welcome.locate"),
      icon: "search",
      run: () => handlers.action("locate"),
    }
    : vault.status === "locked"
    ? {
      label: translateNow("welcome.unlockWithKey"),
      icon: "lock",
      run: () => handlers.action("unlock"),
    }
    : windows.elsewhere && settled
    ? { label: translateNow("welcome.showWindow"), icon: "arrow-up-right", run: handlers.open }
    : {
      label: translateNow("welcome.open"),
      icon: "folder-open",
      run: handlers.open,
      disabled: !settled,
    };
  // A second window opens on a vault no window holds and that opens at all.
  const another: MenuEntry[] = windows.canOpen && settled && !windows.elsewhere
    ? [{
      label: translateNow("welcome.openInNewWindow"),
      icon: "arrow-up-right",
      run: () => handlers.action("open-in-window"),
    }]
    : [];
  // A vault that can't be found has no folder to show.
  const show: MenuEntry[] = canShow && vault.status !== "missing"
    ? [{ label: SHOW_IN_EXPLORER, icon: "folder", run: () => handlers.action("show-in-explorer") }]
    : [];
  return [
    first,
    ...another,
    ...show,
    {
      label: translateNow("welcome.removeFromList"),
      icon: "x",
      run: () => handlers.action("remove"),
    },
  ];
}

/**
 * A recent vault's row state: its status from the last try, and when it was last opened.
 */
export function vaultRowState(
  vault: VaultRecord,
  now: Date,
  elsewhere = false,
): { status?: "missing" | "newer" | "damaged" | "open-elsewhere"; lastOpened?: string } {
  const opened = editedAgo(vault.lastOpened, now);
  // A vault that did not open keeps saying why; one another window holds says so otherwise. A
  // locked vault is no state of the kit's row: it opens as a row, and the launcher draws a line of
  // its own under it that says it is locked and offers the key (`LockedNote`).
  // A vault an earlier version made is no state of the kit's row either: opening it tells the
  // person, in the core's words, that it was made by an earlier version and how to bring it over.
  const status = vault.status === "locked" || vault.status === "older"
    ? undefined
    : vault.status === null || vault.status === undefined
    ? elsewhere ? "open-elsewhere" as const : undefined
    : vault.status;
  return {
    ...(status === undefined ? {} : { status }),
    ...(opened === undefined ? {} : { lastOpened: opened }),
  };
}

/**
 * The vault launcher: the recent vaults, and the ways to add one.
 */
function Launcher(
  props: {
    readonly recent: readonly VaultRecord[];
    readonly windows: AppSnapshot["windows"];
    readonly error: string | undefined;
    readonly onPick: (vault: VaultRecord) => void;
    readonly onAction: (vault: VaultRecord, action: string) => void;
    readonly onCreate: () => void;
    readonly onOpen: () => void;
  },
): ReactNode {
  // The row whose More menu is open, and the button it opens against.
  const [menu, setMenu] = useState<{ vault: VaultRecord; anchor: HTMLElement } | null>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const explorer = useExplorer();
  const translate = useTranslate();
  const openMenu = (vault: VaultRecord) => {
    const anchor = rows.current.get(vault.id)?.querySelector<HTMLElement>(
      '[aria-haspopup="menu"]',
    );
    if (anchor !== null && anchor !== undefined) setMenu({ vault, anchor });
  };
  return (
    <div className="mx-auto flex w-full max-w-[calc(var(--launcher-width)-var(--page-padding)*2)] flex-wrap items-start gap-[var(--region-gap)]">
      <section
        className="flex min-w-0 flex-[1_1_var(--menu-width)] flex-col gap-[var(--space-4)]"
        aria-label={translate("welcome.recentVaults")}
      >
        <h2 className="text-heading m-0">{translate("welcome.recentVaults")}</h2>
        <ul className="m-0 flex list-none flex-col gap-[var(--space-2)] p-0">
          {props.recent.map((vault) => (
            <li
              key={vault.id}
              ref={(element) => {
                if (element === null) rows.current.delete(vault.id);
                else rows.current.set(vault.id, element);
              }}
            >
              <Nui.VaultRow
                name={vault.name}
                path={vault.path}
                surface="panel"
                {...vaultRowState(vault, new Date(), rowWindows(vault, props.windows).elsewhere)}
                menuOpen={menu?.vault.id === vault.id}
                onOpen={() => props.onPick(vault)}
                onAction={(action) =>
                  action === "menu" ? openMenu(vault) : props.onAction(vault, action)}
              />
              {vault.status === "locked"
                ? <LockedNote onUnlock={() => props.onAction(vault, "unlock")} />
                : null}
            </li>
          ))}
        </ul>
        {menu === null ? null : (
          <PopupMenu
            anchor={menu.anchor}
            placement="bottom-end"
            at={{ x: 0, y: 0 }}
            label={translate("welcome.moreActions", { name: menu.vault.name })}
            entries={vaultRowEntries(
              menu.vault,
              {
                open: () => props.onPick(menu.vault),
                action: (action) => props.onAction(menu.vault, action),
              },
              explorer !== null,
              rowWindows(menu.vault, props.windows),
            )}
            onClose={() => {
              menu.anchor.focus();
              setMenu(null);
            }}
          />
        )}
        {props.error === undefined
          ? null
          : (
            <Nui.Notice tone="danger" title={translate("welcome.cantOpen")}>
              {props.error}
            </Nui.Notice>
          )}
      </section>
      <section
        className="flex w-[var(--menu-width)] max-w-full flex-none flex-col gap-[var(--space-4)]"
        aria-label={translate("welcome.addVault")}
      >
        <h2 className="text-heading m-0">{translate("welcome.addVault")}</h2>
        <div className="flex flex-col gap-[var(--space-6)]">
          <div className="flex flex-col items-start gap-[var(--space-1-5)]">
            <Nui.Button icon="plus" onClick={props.onCreate}>
              {translate("welcome.createNew")}
            </Nui.Button>
            <p className="text-small m-0 text-muted-foreground">
              {translate("welcome.createNewHint")}
            </p>
          </div>
          <div className="flex flex-col items-start gap-[var(--space-1-5)]">
            <Nui.Button variant="outline" icon="folder-open" onClick={props.onOpen}>
              {translate("welcome.openFolder")}
            </Nui.Button>
            <p className="text-small m-0 text-muted-foreground">
              {translate("welcome.openFolderHint")}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Making a vault, from anywhere the main menu's File, New vault opens it (#1380).
 */
export const NewVault = inVaultMessages(CreateVault);

/**
 * Making a vault: its name, and the folder it goes in, with the whole path it will have.
 */
function CreateVault(
  props: {
    readonly location: string;
    readonly onCreate: (name: string, location: string, encrypted?: boolean) => Promise<void>;
    readonly onClose: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  const [name, setName] = useState(() => translateNow("welcome.defaultName"));
  const [location, setLocation] = useState(props.location);
  // Off unless the person chooses it (#1484): it makes a key that must be copied somewhere safe.
  const [encrypted, setEncrypted] = useState(false);
  const making = useRun();
  // A name problem shows under Name and a folder problem under Location (#465).
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const submit = () => {
    if (name.trim() === "" || making.busy) return;
    const problem = vaultNameProblem(name);
    setNameError(problem ?? undefined);
    if (problem !== null) return;
    void making.run(() =>
      props.onCreate(name, location, encrypted).catch((failure: unknown) => {
        if (failureField(failure) !== "name") throw failure;
        setNameError(failure instanceof Error ? failure.message : String(failure));
      })
    );
  };
  return (
    <Dialog
      title={translate("welcome.createTitle")}
      description={translate("welcome.createDescription")}
      onClose={props.onClose}
      onSubmit={submit}
      submit={translate("welcome.createSubmit")}
      disabled={making.busy || name.trim() === ""}
    >
      <Nui.Field label={translate("welcome.nameLabel")} htmlFor="vault-name" error={nameError}>
        <Nui.Input
          id="vault-name"
          value={name}
          placeholder={translate("welcome.namePlaceholder")}
          maxLength={MAX_VAULT_NAME}
          invalid={nameError !== undefined}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(undefined);
          }}
        />
      </Nui.Field>
      <Nui.Field
        label={translate("welcome.locationLabel")}
        htmlFor="vault-location"
        description={translate("welcome.newFolder", { path: joinPath(location, name) })}
        error={making.error}
      >
        <FolderField
          id="vault-location"
          value={location}
          dialogTitle={translate("welcome.chooseWhere", {
            name: name.trim() || translate("app.theVault"),
          })}
          invalid={making.error !== undefined}
          onChange={setLocation}
          onFailure={making.fail}
        />
      </Nui.Field>
      <Nui.Checkbox
        checked={encrypted}
        onCheckedChange={setEncrypted}
        label={translate("welcome.encryptLabel")}
        description={translate("welcome.encryptHint")}
      />
      <MakingLine busy={making.busy} />
    </Dialog>
  );
}

/**
 * How far making the vault has got, said while it runs: making it, then, after a few seconds,
 * still getting it ready, so the dialog never sits silent.
 */
function MakingLine(props: { readonly busy: boolean }): ReactNode {
  const translate = useTranslate();
  const [stage, setStage] = useState<MakingStage>("making");
  useEffect(() => {
    if (!props.busy) return;
    setStage("making");
    const timer = setTimeout(() => setStage(makingStage(MAKE_STILL_MS)), MAKE_STILL_MS);
    return () => clearTimeout(timer);
  }, [props.busy]);
  return (
    <p
      role="status"
      aria-live="polite"
      className="text-small m-0 min-h-[var(--text-small-line)] text-muted-foreground"
    >
      {props.busy ? translate(stage === "still" ? "welcome.makingStill" : "welcome.making") : ""}
    </p>
  );
}

/**
 * The line under a locked vault's row: it is encrypted, this device has no key, the files are safe,
 * and the one way forward is the key copied from a device that opens it.
 */
function LockedNote(props: { readonly onUnlock: () => void }): ReactNode {
  const translate = useTranslate();
  return (
    <div
      className="flex flex-wrap items-center gap-[var(--space-2)] px-[var(--space-3)] pb-[var(--space-2)]"
      data-vault-locked=""
    >
      <p className="text-small m-0 flex-1 text-muted-foreground">
        <strong className="text-body-medium">{translate("welcome.locked")}.</strong>{" "}
        {translate("welcome.lockedNote")}
      </p>
      <Nui.Button size="sm" variant="outline" icon="lock" onClick={props.onUnlock}>
        {translate("welcome.unlockWithKey")}
      </Nui.Button>
    </div>
  );
}

/**
 * Unlocking a vault with its key, drawn once its words have arrived.
 */
export const UnlockVault = inVaultMessages(UnlockVaultDialog);

/**
 * What the unlock dialog takes: the vault's name, and what to do with the pasted key. The key is
 * checked for its shape here before the core is asked, and a refusal stays in the dialog beside the
 * field, so nothing typed is lost.
 */
interface UnlockVaultProps {
  readonly name: string;
  readonly onUnlock: (key: string) => Promise<void>;
  readonly onClose: () => void;
}

/**
 * The dialog itself. The key is a password field, trimmed of the line break a paste often brings,
 * and it is dropped from the page when the dialog closes.
 */
function UnlockVaultDialog(props: UnlockVaultProps): ReactNode {
  const translate = useTranslate();
  const [key, setKey] = useState("");
  const [shapeError, setShapeError] = useState<string | undefined>(undefined);
  const unlocking = useRun();
  const submit = () => {
    const pasted = key.trim();
    if (pasted === "" || unlocking.busy) return;
    if (!VAULT_KEY_PATTERN.test(pasted)) {
      setShapeError(translate("welcome.keyNotAKey"));
      return;
    }
    void unlocking.run(async () => {
      try {
        await props.onUnlock(pasted);
      } catch (failure) {
        // The key stays out of the page whatever the core answered, and the refusal stays beside
        // the field in the core's own words.
        setKey("");
        const reason = failure instanceof Error ? failure.message.trim() : "";
        unlocking.fail(reason === "" ? translate("welcome.unlockRefused") : reason);
        return;
      }
      props.onClose();
    });
  };
  return (
    <Dialog
      title={translate("welcome.unlockTitle", { name: props.name })}
      description={translate("welcome.unlockDescription")}
      onClose={props.onClose}
      onSubmit={submit}
      submit={translate("welcome.unlock")}
      disabled={unlocking.busy || key.trim() === ""}
    >
      <Nui.Field
        label={translate("welcome.keyLabel")}
        htmlFor="vault-unlock-key"
        description={translate("welcome.keyHint")}
        error={shapeError ?? unlocking.error}
      >
        <Nui.Input
          id="vault-unlock-key"
          type="password"
          autoComplete="off"
          value={key}
          maxLength={64}
          invalid={shapeError !== undefined || unlocking.error !== undefined}
          onChange={(event) => {
            setKey(event.target.value);
            setShapeError(undefined);
            unlocking.clear();
          }}
        />
      </Nui.Field>
    </Dialog>
  );
}

/**
 * The problem a refusal names, when the core said why a folder cannot be used.
 */
export function folderProblem(failure: unknown): string | undefined {
  return failure instanceof BridgeError ? failure.problem : undefined;
}

/**
 * The line a refusal shows beside the field it is about. A folder the person did not choose in the
 * folder dialog (they canceled it, #4019) says what to do next in the page's own words, since the
 * core's line says only that the dialog is needed; any other failure shows its own message.
 */
export function refusalWords(failure: unknown): string {
  if (folderProblem(failure) === "not_chosen") {
    return translateNow("welcome.folderNotChosen", { browse: translateNow("folderField.browse") });
  }
  return failure instanceof Error ? failure.message : String(failure);
}

/**
 * The parent folder and the last folder's name of a path, as Windows or another system writes
 * it, for making a vault in a folder that holds none.
 */
export function splitFolder(path: string): { readonly location: string; readonly name: string } {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  const at = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return at < 0
    ? { location: "", name: trimmed }
    : { location: trimmed.slice(0, at + 1), name: trimmed.slice(at + 1) };
}

/**
 * "This folder isn't a Notorious vault": make one in it, or choose another folder.
 */
function NotAVault(
  props: {
    readonly path: string;
    readonly onCreate: () => void;
    readonly onChooseAnother: () => void;
    readonly onClose: () => void;
    readonly error: string | undefined;
  },
): ReactNode {
  const translate = useTranslate();
  const createHere = translate("welcome.createHere");
  return (
    <Nui.Dialog
      open
      size="md"
      icon="folder"
      title={translate("welcome.notAVaultTitle")}
      description={translate("welcome.notAVaultDescription", { path: props.path })}
      actions={rowActions([createHere, translate("welcome.chooseAnother")])}
      onAction={(value) => {
        if (value === createHere) props.onCreate();
        else props.onChooseAnother();
      }}
      onClose={props.onClose}
    >
      {props.error === undefined
        ? null
        : (
          <Nui.Notice tone="danger" title={translate("welcome.cantMake")}>
            {props.error}
          </Nui.Notice>
        )}
    </Nui.Dialog>
  );
}

/**
 * Opening a vault by its folder.
 */
export const OpenVault = inVaultMessages(OpenVaultDialog);

/**
 * What the dialog that opens a vault by its folder is given.
 */
interface OpenVaultProps {
  readonly onOpen: (path: string) => Promise<void>;
  /**
   * Makes a vault in a folder that holds none, from "Create a vault here".
   */
  readonly onCreateHere?: (path: string) => Promise<void>;
  readonly onClose: () => void;
  /**
   * The dialog's title, which says what the folder is for. Default "Open a folder as a vault".
   */
  readonly title?: string;
}

/**
 * The dialog that opens a vault by its folder, once its messages are in.
 */
function OpenVaultDialog(props: OpenVaultProps): ReactNode {
  const translate = useTranslate();
  const [path, setPath] = useState("");
  const [notVault, setNotVault] = useState(false);
  const opening = useRun();
  const submit = () => {
    if (path.trim() === "" || opening.busy) return;
    void opening.run(() =>
      props.onOpen(path).catch((failure) => {
        // A plain folder: offer to make a vault in it rather than only saying no.
        if (folderProblem(failure) === "not_a_vault" && props.onCreateHere !== undefined) {
          setNotVault(true);
          return;
        }
        throw failure;
      })
    );
  };
  if (notVault && props.onCreateHere !== undefined) {
    const create = props.onCreateHere;
    return (
      <NotAVault
        path={path}
        onCreate={() => opening.run(() => create(path))}
        onChooseAnother={() => setNotVault(false)}
        onClose={props.onClose}
        error={opening.error}
      />
    );
  }
  return (
    <Dialog
      title={props.title ?? translate("welcome.openFolder")}
      description={translate("welcome.openDescription")}
      onClose={props.onClose}
      onSubmit={submit}
      submit={translate("welcome.openSubmit")}
      disabled={opening.busy || path.trim() === ""}
    >
      <Nui.Field
        label={translate("welcome.folderLabel")}
        htmlFor="vault-folder"
        error={opening.error}
      >
        <FolderField
          id="vault-folder"
          value={path}
          dialogTitle={props.title ?? translate("welcome.openFolder")}
          placeholder={translate("welcome.folderPlaceholder")}
          invalid={opening.error !== undefined}
          onChange={setPath}
          onFailure={opening.fail}
        />
      </Nui.Field>
    </Dialog>
  );
}
