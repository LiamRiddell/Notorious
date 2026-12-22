/**
 * @module
 * The templates plugin's dialogs over the board (`boardDialogs`, ADR-0380): Save as template on
 * the blocks it opened on, and the vault's templates (#228). Each acts through the open board's
 * host and puts the app's state the core answers in the app store, so every list shows the change
 * at once. The board screen drew them before the plugin was its own package.
 *
 * ```mermaid
 * flowchart LR
 *   SHOWN["useShownTemplates"] --> SAVE["Save as template: vault.template.save"]
 *   SHOWN --> LIST["Templates: place, rename, delete, copy"]
 *   SAVE & LIST -->|"APP_SNAPSHOT"| APP["The app store"]
 *   LIST -->|"app.template.place"| RUNNER["The board's command runner"]
 * ```
 */
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  base64ToBytes,
  type BoardPartHost,
  fragmentSize,
  PageCommandError,
  type PanelDrag,
  startPanelDrag,
  unlessCoreFailed,
  useAppStore,
  useBoardStore,
} from "@notorious/app/plugin";
import { translate } from "./templatesWords.ts";
import { APP_SNAPSHOT, type Template, TEMPLATE_FRAGMENT_ANSWER } from "@notorious/protocol";
import { FormatError } from "@notorious/validation/errors";
import { TemplateDialog } from "./templateDialog.tsx";
import { type TemplateActions, TemplatesDialog } from "./templatesDialog.tsx";
import {
  SHOWN_TEMPLATES,
  type ShownTemplates,
  type TemplateSave,
  useShownTemplates,
} from "./templateShown.ts";

/**
 * Runs vault command `command` through the board's host and puts the app's state it answers in
 * the app store; a host that runs none refuses.
 */
async function changeVault(
  host: BoardPartHost,
  command: string,
  input: Readonly<Record<string, unknown>>,
): Promise<void> {
  if (host.request === undefined) {
    throw new PageCommandError(`${command}: this board cannot reach the vault`);
  }
  useAppStore.getState().setApp(await host.request(command, input, APP_SNAPSHOT));
}

/**
 * The Save as template dialog on the blocks it opened on (#228): Save runs `vault.template.save`,
 * puts the app's state it answers in the store, and says the template was saved; a refusal keeps
 * the dialog open, saying why.
 */
function BoardTemplateSave(
  props: { readonly shown: ShownTemplates; readonly save: TemplateSave },
): ReactNode {
  const { host } = props.shown;
  const close = () => SHOWN_TEMPLATES.update(props.shown.owner, host, { save: null });
  return (
    <TemplateDialog
      name={props.save.name}
      blocks={props.save.blocks.length}
      onSave={async (name, description) => {
        await changeVault(host, "vault.template.save", {
          board: host.board(),
          blocks: [...props.save.blocks],
          name,
          ...(description === "" ? {} : { description }),
        });
        close();
        useBoardStore.getState().notify(translate("scr.tplSaved", { name }));
      }}
      onClose={close}
    />
  );
}

/**
 * The size in board units of what template `template` holds, read from the vault, or undefined when
 * the vault cannot say: a ghost's size is never worth a refusal.
 */
async function templateSize(
  host: BoardPartHost,
  template: string,
): Promise<{ readonly w: number; readonly h: number } | undefined> {
  if (host.request === undefined) return undefined;
  try {
    const read = await host.request("vault.template.read", { template }, TEMPLATE_FRAGMENT_ANSWER);
    return fragmentSize(read.fragment);
  } catch (error) {
    return unlessCoreFailed(error, undefined);
  }
}

/**
 * The drag a press on a card starts (#3431): the rail's ghost, hung from the pointer at the
 * template's size, the dialog faded out while it lasts. A drop over the board closes the dialog and
 * runs `app.template.place` with the board point; anywhere else, or Escape, the ghost flies back
 * and the dialog stays.
 */
function useTemplateDrag(
  host: BoardPartHost,
  close: () => void,
): (template: string, event: PointerEvent<HTMLElement>) => void {
  const current = useRef<PanelDrag | null>(null);
  // A dialog that goes mid-drag ends the drag with nothing placed.
  useEffect(() => () => current.current?.cancel(), []);
  return (template, event) => {
    current.current?.cancel();
    let size: { readonly w: number; readonly h: number } | undefined;
    let asked = false;
    current.current = startPanelDrag(event, {
      template,
      fromScreen: host.fromScreen === undefined ? undefined : (client) => host.fromScreen?.(client),
      size: () => {
        if (!asked) {
          asked = true;
          void templateSize(host, template).then((read) => size = read);
        }
        return size;
      },
      run: (call) => {
        close();
        useBoardStore.getState().runner?.run(call);
      },
    });
  };
}

/**
 * The templates over the board (#228): Place runs `app.template.place` through the board's
 * commands and closes the list; Rename, Delete and Copy to My templates (ADR-0242) run their
 * vault commands and put the app's state each answers in the store, so the list shows them at
 * once.
 */
function BoardTemplates(props: { readonly shown: ShownTemplates }): ReactNode {
  const templates = useAppStore((state) => state.app?.vault?.templates ?? NO_TEMPLATES);
  const { host } = props.shown;
  const close = () => SHOWN_TEMPLATES.update(props.shown.owner, host, { list: false });
  const drag = useTemplateDrag(host, close);
  const [actions] = useState((): TemplateActions => ({
    drag: (template, event) => drag(template, event),
    preview: async (asset) => {
      const bytes = base64ToBytes((await host.call("image.read", { asset })).data);
      if (bytes === null) {
        throw new FormatError({
          message: "the core answered a picture that is not base64",
          part: "page",
        });
      }
      return bytes;
    },
    place: (template) => {
      close();
      useBoardStore.getState().runner?.run({
        command: "app.template.place",
        input: { template },
      });
    },
    rename: (template, name) => changeVault(host, "vault.template.rename", { template, name }),
    remove: (template) => changeVault(host, "vault.template.remove", { template }),
    copy: (template) => changeVault(host, "vault.template.copy", { template }),
  }));
  return <TemplatesDialog templates={templates} actions={actions} onClose={close} />;
}

/**
 * No templates, the same list each time.
 */
const NO_TEMPLATES: readonly Template[] = Object.freeze([]);

/**
 * Both dialogs, each while it is open.
 */
export function TemplateBoardDialogs(): ReactNode {
  const shown = useShownTemplates();
  if (shown === null) return null;
  return (
    <>
      {!shown.list ? null : <BoardTemplates shown={shown} />}
      {shown.save === null ? null : <BoardTemplateSave shown={shown} save={shown.save} />}
    </>
  );
}
