/**
 * @module
 * The templates (#228, ADR-0232): the app's built-in ones under Built in (ADR-0242), which can be
 * placed or copied to My templates, then every template the vault keeps, by name, each with its
 * picture, what it is for and how many blocks it holds. Place puts a copy in the middle of the
 * board's view, and a card dragged onto the board puts it with its top start where it is let go
 * (#3431), as does Enter (or a click) on the card, which is a focus stop whose title is a button;
 * Rename names it in place, checked as the vault checks names; Delete asks once,
 * since a deleted template cannot be undone, and boards it was placed on keep their blocks.
 * With none, the dialog says how to make one.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["app.templates.open"] --> LIST["The vault's templates"]
 *   LIST -->|"Place, or Enter on a card"| PLACE["app.template.place: a copy in the view's middle"]
 *   LIST -->|"Drag a card onto the board"| DROP["app.template.place with at: its top start there"]
 *   LIST -->|"Rename"| RENAME["vault.template.rename"]
 *   LIST -->|"Delete, then Delete again"| REMOVE["vault.template.remove"]
 * ```
 */
import { messageText } from "@notorious/app/plugin";
import { type BoardMessage, failure } from "@notorious/app/plugin";
import type { PointerEvent } from "react";
import { type ReactNode, useEffect, useState } from "react";
import type { Template } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import {
  blocksLine,
  builtInShown,
  rowActions,
  unlessCoreFailed,
  WithMessages,
} from "@notorious/app/plugin";
import { useTranslate } from "./templatesWords.ts";
import { templateNameProblem } from "./templateNames.ts";

/**
 * What the dialog asks of the board and the vault.
 */
export interface TemplateActions {
  /**
   * The bytes of a template's picture, by its blob name.
   */
  preview(asset: string): Promise<Uint8Array>;
  place(template: string): void;
  rename(template: string, name: string): Promise<void>;
  remove(template: string): Promise<void>;
  /**
   * Saves a copy of a built-in template into the vault, under My templates (ADR-0242).
   */
  copy(template: string): Promise<void>;
  /**
   * A press on a template's card (#3431), which may become a drag onto the board: left out where
   * the dialog is drawn with no board under it.
   */
  drag?(template: string, event: PointerEvent<HTMLElement>): void;
}

/**
 * One built-in template's row: Place, and Copy to My templates, since a built-in cannot be
 * renamed or deleted. The actions sit on their own line under the text, so the dialog's width
 * goes to the name, the description and the block count rather than to two labeled buttons
 * (#1184), and the description wraps to a second line.
 */
function BuiltInRow(
  props: {
    readonly template: Template;
    readonly actions: TemplateActions;
    readonly say: (message: BoardMessage) => void;
  },
): ReactNode {
  const { template, actions } = props;
  const translate = useTranslate();
  const failed = (error: unknown) =>
    props.say(failure(error instanceof Error ? error.message : String(error)));
  return (
    <DragCard template={template.id} actions={actions}>
      <Nui.ListRow
        title={template.name}
        description={template.description}
        meta={blocksLine(template.blocks)}
        icon="layout-dashboard"
        {...ROW_LAYOUT}
        actions={rowActions([
          { label: translate("templates.place"), value: "place" },
          { label: translate("templates.copy"), value: "copy" },
        ])}
        onClick={() => actions.place(template.id)}
        onAction={(value) => {
          if (value === "place") actions.place(template.id);
          if (value === "copy") actions.copy(template.id).catch(failed);
        }}
      />
    </DragCard>
  );
}

/**
 * How every template row is laid out: the actions on a line of their own under the text, never
 * beside it, and the name and description free to take two lines each. A row beside its labeled
 * actions had too little of the dialog left and cut every part to an ellipsis (#1184).
 */
export const ROW_LAYOUT = Object.freeze({ actionsPlacement: "below", wrap: true } as const);

/**
 * A template's card as a drag source (design specification 4.22, #3431): a press on it that travels
 * carries the template onto the board. The grab cursor says so; a press on one of its buttons or its
 * rename field is that control's own.
 */
function DragCard(
  props: {
    readonly template: string;
    readonly actions: TemplateActions;
    readonly children: ReactNode;
  },
): ReactNode {
  return (
    <div
      data-template-card={props.template}
      style={{ cursor: "grab" }}
      onPointerDown={(event) => props.actions.drag?.(props.template, event)}
    >
      {props.children}
    </div>
  );
}

/**
 * A template's picture as an address the row can show, made once its bytes arrive and given up
 * when the row goes; null while it loads, when it has none, or when it could not be read.
 */
function usePreview(asset: string | undefined, actions: TemplateActions): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (asset === undefined) return;
    let made: string | null = null;
    let gone = false;
    actions.preview(asset).then((bytes) => {
      if (gone) return;
      made = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
      setUrl(made);
    }, (error) => unlessCoreFailed(error, undefined));
    return () => {
      gone = true;
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [asset, actions]);
  return url;
}

/**
 * One template's row: Place, Rename and Delete, Delete asking once more. Laid out as a built-in
 * row is, its actions on their own line (#1184).
 */
function TemplateRow(
  props: {
    readonly template: Template;
    readonly actions: TemplateActions;
    readonly say: (message: BoardMessage) => void;
  },
): ReactNode {
  const { template, actions } = props;
  const translate = useTranslate();
  const preview = usePreview(template.preview, actions);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const failed = (error: unknown) =>
    props.say(failure(error instanceof Error ? error.message : String(error)));
  const rename = (name: string) => {
    const problem = templateNameProblem(name);
    if (problem !== null) return props.say(failure(problem));
    if (name === template.name) return setRenaming(false);
    actions.rename(template.id, name).then(() => setRenaming(false), failed);
  };
  const act = (value: string) => {
    if (value === "place") actions.place(template.id);
    if (value === "rename") setRenaming(true);
    if (value === "delete") setDeleting(true);
    if (value === "keep") setDeleting(false);
    if (value === "confirm") actions.remove(template.id).catch(failed);
  };
  return (
    <DragCard template={template.id} actions={actions}>
      <Nui.ListRow
        title={template.name}
        description={template.description === ""
          ? blocksLine(template.blocks)
          : template.description}
        meta={template.description === "" ? undefined : blocksLine(template.blocks)}
        icon="layout-dashboard"
        {...ROW_LAYOUT}
        {...(preview === null ? {} : { thumbnail: preview, thumbnailAlt: "" })}
        {...(deleting
          ? {
            status: { text: translate("templates.deleteAsk"), tone: "danger" },
            actions: rowActions([
              { label: translate("templates.delete"), value: "confirm" },
              { label: translate("templates.keep"), value: "keep" },
            ], "destructive"),
          }
          : {
            actions: rowActions([
              { label: translate("templates.place"), value: "place" },
              { label: translate("templates.rename"), value: "rename" },
              { label: translate("templates.delete"), value: "delete" },
            ]),
          })}
        onClick={() => actions.place(template.id)}
        onAction={act}
        editing={renaming}
        onRename={rename}
        onRenameCancel={() => setRenaming(false)}
        onEditRequest={() => setRenaming(true)}
      />
    </DragCard>
  );
}

/**
 * The templates over the board: the built-in ones under Built in, then the vault's own by name
 * under My templates.
 */
export function TemplatesDialog(props: TemplatesDialogProps): ReactNode {
  return (
    <WithMessages slice="templates">
      <TemplatesList {...props} />
    </WithMessages>
  );
}

/**
 * What the templates dialog takes.
 */
export interface TemplatesDialogProps {
  readonly templates: readonly Template[];
  /**
   * The built-in templates; the app's own when left out.
   */
  readonly builtIn?: readonly Template[];
  readonly actions: TemplateActions;
  readonly onClose: () => void;
}

/**
 * The dialog itself, once its messages are in.
 */
function TemplatesList(props: TemplatesDialogProps): ReactNode {
  const translate = useTranslate();
  const [problem, setProblem] = useState<string | null>(null);
  // None while the examples are held back (ADR-0564): the section and its heading are left out.
  const builtIn = props.builtIn ?? builtInShown();
  return (
    <Nui.Dialog
      open
      title={translate("templates.title")}
      description={translate("templates.description")}
      actions={[{ label: translate("templates.close"), value: "close", variant: "ghost" }]}
      onAction={() => props.onClose()}
      onClose={() => props.onClose()}
    >
      {problem === null ? null : <Nui.Notice tone="danger">{problem}</Nui.Notice>}
      {builtIn.length === 0
        ? null
        : (
          <Nui.Section title={translate("templates.builtIn")} collapsible={false}>
            <Nui.List label={translate("templates.builtIn")}>
              {builtIn.map((template) => (
                <BuiltInRow
                  key={template.id}
                  template={template}
                  actions={props.actions}
                  say={(message) => setProblem(messageText(message))}
                />
              ))}
            </Nui.List>
          </Nui.Section>
        )}
      <Nui.Section title={translate("templates.mine")} collapsible={false} divider={false}>
        <Nui.List label={translate("templates.mine")} empty={translate("templates.empty")}>
          {props.templates.map((template) => (
            <TemplateRow
              key={template.id}
              template={template}
              actions={props.actions}
              say={(message) => setProblem(messageText(message))}
            />
          ))}
        </Nui.List>
      </Nui.Section>
    </Nui.Dialog>
  );
}
