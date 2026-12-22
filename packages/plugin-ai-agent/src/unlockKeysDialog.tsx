/**
 * @module
 * The dialog that unlocks the file the model keys are kept in (#1538, ADR-0352). On a Linux
 * computer with no running keyring the core keeps the keys in an encrypted file that stays shut
 * until the person gives a passphrase (`app.keys.unlock`). The first time there is no file, so the
 * dialog asks for a new passphrase twice; afterwards it asks once, for the passphrase the file was
 * made with. Both fields are password fields that are cleared with the dialog, the passphrase goes
 * to the core once and is kept nowhere on the page, and a passphrase the core does not accept is
 * said in the core's own sentence on the field, with the dialog left open to try again.
 *
 * ```mermaid
 * flowchart LR
 *   FILE{"The key file exists?"} -->|"no"| MAKE["New passphrase, twice"]
 *   FILE -->|"yes"| OPEN["The passphrase it was made with"]
 *   MAKE --> CHECK["passphraseProblem: length, and the two agree"]
 *   OPEN --> CHECK
 *   CHECK -->|"ready"| UNLOCK["app.keys.unlock"]
 *   UNLOCK -->|"refused"| SAID["The core's sentence on the field"]
 *   UNLOCK -->|"kept"| DONE["The dialog closes"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { KEY_PASSPHRASE_LENGTH } from "@notorious/protocol/keyPassphrase";
import { Dialog, inSlice, refusalLine } from "@notorious/app/plugin";
import { translate as say, useTranslate } from "./aiAgentWords.ts";

/**
 * What the Unlock keys dialog takes.
 */
export interface UnlockKeysDialogProps {
  /**
   * Whether the key file already exists. False asks for a new passphrase twice, since the file
   * is made with it; true asks once for the passphrase it was made with.
   */
  readonly made: boolean;
  /**
   * Gives the core the passphrase (`app.keys.unlock`). Resolves once the file is open, and
   * rejects with the core's reason when it refuses.
   */
  readonly onUnlock: (passphrase: string) => Promise<void>;
  readonly onClose: () => void;
}

/**
 * What stops the passphrase being sent, in the page's words, or null when nothing does: a length
 * the core would refuse, or, when the file is being made, two entries that differ. The length is
 * counted as the core counts it, in UTF-16 units of the text.
 */
export function passphraseProblem(
  passphrase: string,
  repeated: string,
  made: boolean,
): string | null {
  const { min, max } = KEY_PASSPHRASE_LENGTH;
  if (passphrase.length < min || passphrase.length > max || !passphrase.isWellFormed()) {
    return say("agentModels.passphraseLength", { min, max });
  }
  if (!made && passphrase !== repeated) return say("agentModels.passphraseDiffers");
  return null;
}

/**
 * Whether the fields hold enough to try: a passphrase, and, for a file being made, its repeat.
 * An empty field says nothing yet, so the button waits instead of the form scolding.
 */
export function passphraseReady(passphrase: string, repeated: string, made: boolean): boolean {
  return passphrase !== "" && (made || repeated !== "");
}

/**
 * The Unlock keys dialog, drawn once its words have arrived.
 */
export const UnlockKeysDialog: (props: UnlockKeysDialogProps) => ReactNode = inSlice(
  "agents",
  UnlockKeysForm,
);

/**
 * The dialog's form, once its messages are in.
 */
function UnlockKeysForm(props: UnlockKeysDialogProps): ReactNode {
  const translate = useTranslate();
  const { made } = props;
  const [passphrase, setPassphrase] = useState("");
  const [repeated, setRepeated] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = passphraseReady(passphrase, repeated, made);
  const submit = () => {
    if (busy || !ready) return;
    const problem = passphraseProblem(passphrase, repeated, made);
    if (problem !== null) return setShown(problem);
    setBusy(true);
    setShown(null);
    props.onUnlock(passphrase).then(
      // The dialog closes and takes the passphrase with it.
      () => {
        setPassphrase("");
        setRepeated("");
      },
      (failure: unknown) => {
        setShown(refusalLine(failure, say("agentModels.unlockRefused")));
        setBusy(false);
      },
    );
  };
  return (
    <Dialog
      title={translate(made ? "agentModels.unlockTitle" : "agentModels.unlockMakeTitle")}
      description={translate(
        made ? "agentModels.unlockDescription" : "agentModels.unlockMakeDescription",
      )}
      submit={translate(made ? "agentModels.unlockSubmit" : "agentModels.unlockMakeSubmit")}
      disabled={!ready}
      busy={busy}
      onClose={props.onClose}
      onSubmit={submit}
    >
      <PassphraseField
        id="unlock-keys-passphrase"
        label={translate("agentModels.passphrase")}
        description={translate("agentModels.passphraseHint", KEY_PASSPHRASE_LENGTH)}
        value={passphrase}
        error={made ? shown : null}
        onChange={(value) => {
          setPassphrase(value);
          setShown(null);
        }}
      />
      {made ? null : (
        <PassphraseField
          id="unlock-keys-repeat"
          label={translate("agentModels.passphraseRepeat")}
          value={repeated}
          error={shown}
          onChange={(value) => {
            setRepeated(value);
            setShown(null);
          }}
        />
      )}
    </Dialog>
  );
}

/**
 * One password field of the dialog, with the line that stops the form under it.
 */
function PassphraseField(
  props: {
    readonly id: string;
    readonly label: string;
    readonly description?: string;
    readonly value: string;
    readonly error: string | null;
    readonly onChange: (value: string) => void;
  },
): ReactNode {
  return (
    <Nui.Field
      label={props.label}
      htmlFor={props.id}
      {...(props.description === undefined ? {} : { description: props.description })}
      {...(props.error === null ? {} : { error: props.error })}
    >
      <Nui.Input
        id={props.id}
        name={props.id}
        type="password"
        autoComplete="off"
        value={props.value}
        maxLength={KEY_PASSPHRASE_LENGTH.max}
        invalid={props.error !== null}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Nui.Field>
  );
}
