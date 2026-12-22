/**
 * @module
 *
 * The dialogs that name a project and choose its icon.
 */
import { type ReactNode, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { translate, useTranslate } from "../language.ts";
import { inVaultMessages } from "../vaultMessages.tsx";
import { Dialog } from "../overlays.tsx";
import type { TreeEntry } from "../types.ts";
import {
  DEFAULT_ICON,
  DEFAULT_LOOK,
  type EntryLook,
  IconChoice,
  keptLook,
  knownTone,
} from "../iconChoice.tsx";
import type { HomeActions, Naming } from "./homeHelpers.ts";

/**
 * The name dialog for a new project or a rename: a project's name may repeat another's, with
 * a quiet hint, since projects are told apart by id.
 */
export function nameDialogLook(
  naming: Naming,
  projects: readonly TreeEntry[],
): Omit<NameDialogProps, "onClose" | "onDone"> {
  if (naming.kind === "project") {
    return {
      title: translate("vaultHome.newProject"),
      description: translate("vaultHome.newProjectDescription"),
      name: naming.name,
      submit: translate("vaultHome.createProject"),
      placeholder: translate("sampleProject.name"),
      maxLength: MAX_PROJECT_NAME,
      withIcon: true,
      taken: projects.map((entry) => entry.name),
    };
  }
  const isProject = naming.entry.kind === "project";
  return {
    title: translate("vaultHome.rename"),
    name: naming.name,
    submit: translate("vaultHome.rename"),
    ...(isProject
      ? {
        maxLength: MAX_PROJECT_NAME,
        taken: projects.filter((entry) => entry.id !== naming.entry.id).map((entry) => entry.name),
      }
      : {}),
  };
}

/**
 * The longest project name (S-PROJECT-NEW).
 */
export const MAX_PROJECT_NAME = 120;

/**
 * True when `name`, trimmed, is one of `taken`, ignoring case.
 */
export function nameTaken(name: string, taken: readonly string[]): boolean {
  const wanted = name.trim().toLocaleLowerCase();
  return wanted !== "" && taken.some((other) => other.trim().toLocaleLowerCase() === wanted);
}

/**
 * What the name dialog takes.
 */
export interface NameDialogProps {
  readonly title: string;
  readonly description?: string;
  readonly name: string;
  /**
   * The label of the button that confirms.
   */
  readonly submit: string;
  readonly placeholder?: string;
  /**
   * The longest name, 200 unless given.
   */
  readonly maxLength?: number;
  /**
   * Names already in use: one of these shows "Another project is called this", and the name is
   * still allowed.
   */
  readonly taken?: readonly string[];
  readonly onClose: () => void;
  /**
   * Offers the icon and its color too, as New project does.
   */
  readonly withIcon?: boolean;
  readonly onDone: (name: string, look: EntryLook) => Promise<void>;
}

/**
 * Naming something: a new project, or a project or a board being renamed.
 */
export const NameDialog = inVaultMessages(NameDialogBody);

/**
 * Selects the whole name in a rename dialog's field the first time it takes focus, as a rename in
 * place does, so typing replaces the old name instead of landing after it. Later focus, such as a
 * click that places the caret, is left alone, and a dialog that starts empty has nothing to
 * select. Answers whether it selected.
 */
export function selectNameOnFirstFocus(
  state: { done: boolean },
  field: { select(): void },
  named: boolean,
): boolean {
  if (state.done) return false;
  state.done = true;
  if (!named) return false;
  field.select();
  return true;
}

/**
 * The name dialog once its messages are in.
 */
function NameDialogBody(props: NameDialogProps): ReactNode {
  const translate = useTranslate();
  const [name, setName] = useState(props.name);
  const firstFocus = useRef({ done: false });
  const [look, setLook] = useState<EntryLook>(DEFAULT_LOOK);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // The dialog closes only once the name is kept (`onDone` closes it); a refusal reopens the
  // field with the reason under it and the typed name still in it.
  const submit = () => {
    if (name.trim() === "" || busy) return;
    setBusy(true);
    setRefused(null);
    void keepName(() => props.onDone(name.trim(), look)).then((refusal) => {
      if (refusal === null) return;
      setBusy(false);
      setRefused(refusal);
    });
  };
  const hint = nameTaken(name, props.taken ?? []) ? translate("vaultHome.nameTaken") : undefined;
  return (
    <Dialog
      title={props.title}
      {...(props.description === undefined ? {} : { description: props.description })}
      onClose={props.onClose}
      onSubmit={submit}
      submit={props.submit}
      disabled={name.trim() === ""}
      busy={busy}
    >
      <Nui.Field
        label={translate("welcome.nameLabel")}
        htmlFor="entry-name"
        required
        {...(hint === undefined ? {} : { description: hint })}
        {...(refused === null ? {} : { error: refused })}
      >
        <Nui.Input
          id="entry-name"
          value={name}
          maxLength={props.maxLength ?? 200}
          {...(props.placeholder === undefined ? {} : { placeholder: props.placeholder })}
          onFocus={(event) =>
            selectNameOnFirstFocus(firstFocus.current, event.target, props.name !== "")}
          onChange={(event) => {
            setName(event.target.value);
            setRefused(null);
          }}
        />
      </Nui.Field>
      {props.withIcon === true
        ? (
          <Nui.Field label={translate("vaultHome.icon")}>
            <IconChoice look={look} onChange={setLook} anchor="new-project-icon" />
          </Nui.Field>
        )
        : null}
    </Dialog>
  );
}

/**
 * Does what the name dialog was opened for: renames the entry, or makes the project and answers
 * its id. Rejects with the core's refusal, so the dialog stays open and says it.
 */
export async function keepNaming(
  naming: Naming,
  name: string,
  look: EntryLook,
  actions: Pick<HomeActions, "rename" | "createProject">,
): Promise<string | null> {
  if (naming.kind === "project") return await actions.createProject(name, look);
  await actions.rename(naming.entry.id, name);
  return null;
}

/**
 * Runs `done` and answers what the name dialog says next: null once the name is kept, or the
 * refusal to show under Name. Never rejects.
 */
export async function keepName(done: () => Promise<void>): Promise<string | null> {
  try {
    await done();
    return null;
  } catch (error) {
    return refusalText(error);
  }
}

/**
 * What a refused name says under the field: the core's reason, or a plain sentence when the
 * refusal carries none (an empty message, or a thrown value that is not an Error).
 */
export function refusalText(error: unknown): string {
  const reason = error instanceof Error ? error.message.trim() : "";
  return reason === "" ? translate("vaultHome.nameRefused") : reason;
}

/**
 * Change icon, from a project's menu: the kit's IconPicker with its color row, kept on Save.
 */
export const IconDialog = inVaultMessages(IconDialogBody);

/**
 * What the icon dialog is given.
 */
interface IconDialogProps {
  readonly entry: TreeEntry;
  readonly onClose: () => void;
  readonly onDone: (look: EntryLook) => void;
}

/**
 * The icon dialog once its messages are in.
 */
function IconDialogBody(props: IconDialogProps): ReactNode {
  const translate = useTranslate();
  const [look, setLook] = useState<EntryLook>({
    icon: props.entry.icon ?? null,
    tone: props.entry.tone ?? null,
  });
  const tone = knownTone(look.tone) ?? "none";
  return (
    <Dialog
      title={translate("vaultHome.changeIconFor", { name: props.entry.name })}
      submit={translate("vaultHome.save")}
      onClose={props.onClose}
      onSubmit={() => props.onDone(look)}
    >
      <Nui.IconPicker
        value={look.icon ?? DEFAULT_ICON}
        tone={tone}
        columns={10}
        onValueChange={(next) => setLook(keptLook(next, tone))}
        onToneChange={(next) => setLook(keptLook(look.icon ?? DEFAULT_ICON, next))}
      />
    </Dialog>
  );
}
