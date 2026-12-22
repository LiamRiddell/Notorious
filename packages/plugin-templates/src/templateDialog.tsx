/**
 * @module
 * The Save as template dialog (#228, ADR-0232): the name the template is listed by, required and
 * at most 120 characters, filled in from the frame or the first block saved, and what it is for,
 * at most 500. Both are shown as written, so a name with hidden characters or spaces at its ends
 * is refused here with the reason before it reaches the vault, which refuses it too. Saving runs
 * `vault.template.save` on the blocks the dialog opened on; the dialog stays open, saying why,
 * when the vault refuses.
 */
import { type ReactNode, useState } from "react";
import { MAX_TEMPLATE_DESCRIPTION, MAX_TEMPLATE_NAME } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { Dialog, inSlice } from "@notorious/app/plugin";
import { useTranslate } from "./templatesWords.ts";
import { templateDescriptionProblem, templateNameProblem } from "./templateNames.ts";

/**
 * What the dialog saves when the person presses Save: the name and the description as typed.
 */
export type SaveTemplate = (name: string, description: string) => Promise<void>;

/**
 * The Save as template dialog on `blocks` blocks, starting from the name `name`.
 */
export const TemplateDialog: (props: TemplateDialogProps) => ReactNode = inSlice(
  "templates",
  TemplateForm,
);

/**
 * What the Save as template dialog takes.
 */
export interface TemplateDialogProps {
  readonly name: string;
  readonly blocks: number;
  readonly onSave: SaveTemplate;
  readonly onClose: () => void;
}

/**
 * The dialog's form, once its messages are in.
 */
function TemplateForm(props: TemplateDialogProps): ReactNode {
  const translate = useTranslate();
  const [name, setName] = useState(props.name);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const nameProblem = templateNameProblem(name);
  const descriptionProblem = templateDescriptionProblem(description);
  const submit = () => {
    if (saving || nameProblem !== null || descriptionProblem !== null) return;
    setSaving(true);
    setRefusal(null);
    props.onSave(name, description).catch((error: unknown) => {
      setRefusal(error instanceof Error ? error.message : String(error));
      setSaving(false);
    });
  };
  return (
    <Dialog
      title={translate("templateDialog.title")}
      description={translate("templateDialog.description", { count: props.blocks })}
      onClose={props.onClose}
      onSubmit={submit}
      submit={translate(saving ? "templateDialog.saving" : "templateDialog.save")}
      disabled={saving || nameProblem !== null || descriptionProblem !== null}
    >
      <Nui.Field
        label={translate("templateDialog.name")}
        htmlFor="template-name"
        required
        {...(name === "" || nameProblem === null ? {} : { description: nameProblem })}
      >
        <Nui.Input
          id="template-name"
          value={name}
          maxLength={MAX_TEMPLATE_NAME + 1}
          onChange={(event) => setName(event.target.value)}
        />
      </Nui.Field>
      <Nui.Field
        label={translate("templateDialog.descriptionLabel")}
        htmlFor="template-description"
        {...(descriptionProblem === null ? {} : { description: descriptionProblem })}
      >
        <Nui.Textarea
          id="template-description"
          rows={3}
          placeholder={translate("templateDialog.descriptionPlaceholder")}
          value={description}
          maxLength={MAX_TEMPLATE_DESCRIPTION + 1}
          onChange={(event) => setDescription(event.currentTarget.value)}
        />
      </Nui.Field>
      {refusal === null ? null : <Nui.Notice tone="danger">{refusal}</Nui.Notice>}
    </Dialog>
  );
}
