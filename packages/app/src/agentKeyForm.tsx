/**
 * @module
 * Adding an agent, and changing what one may do (#1558, ADR-0361): its name (when it is added),
 * how far it reaches (the whole vault, one project, or the boards chosen), whether it may change
 * what it reaches or only read it, and which command groups it may use (every group, or only those
 * chosen). The form sends nothing until it holds together, and says what is missing; the core
 * checks it again and its refusal is said under the form. Changing an agent also offers a new key,
 * which stops the old one at once.
 *
 * ```mermaid
 * flowchart LR
 *   FORM["name, reach, project or boards, write, groups"] --> CHECK["permissionsOfDraft"]
 *   CHECK -->|"missing"| SAY["the reason, under the form"]
 *   CHECK -->|"holds together"| SEND["onSubmit: vault.agent.create or vault.agent.permissions"]
 *   SEND -->|"refused"| SAY
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { AGENT_GROUPS } from "@notorious/commands";
import type { AgentPermissions, AgentView, McpMode } from "@notorious/protocol";
import { rowActions } from "./buttonRow.tsx";
import {
  type AgentDraft,
  draftOf,
  permissionsOfDraft,
  type ReachChoice,
  readModeChoice,
} from "./agentKeyWords.ts";
import { translate as say, useTranslate } from "./language.ts";
import { OpenSelect } from "./openSelect.tsx";
import { inSlice } from "./inSlice.tsx";
import { refusalLine } from "./modelWords.ts";
import type { TreeEntry } from "./types.ts";
import { isPluginId } from "@notorious/plugins";
import { LABS_PLUGINS } from "./labsPlugins.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * What the form takes. With `agent` it changes that agent's permissions; without, it adds one.
 */
export interface AgentKeyFormProps {
  readonly agent?: AgentView;
  readonly vaultName: string;
  readonly entries: readonly TreeEntry[];
  readonly onSubmit: (name: string, permissions: AgentPermissions, mode: McpMode) => Promise<void>;
  /**
   * Makes a new key for the agent being changed; absent when adding one.
   */
  readonly onNewKey?: () => void;
  readonly onCancel: () => void;
}

/**
 * The form, drawn once its words have arrived.
 */
export const AgentKeyForm: (props: AgentKeyFormProps) => ReactNode = inSlice(
  "agents",
  AgentKeyDialog,
);

/**
 * The reach a radio group handed back, or null for anything else.
 */
export function readReachChoice(value: unknown): ReachChoice | null {
  return value === "vault" || value === "project" || value === "boards" ? value : null;
}

/**
 * What a command group is called in the form: the basics, managing agents, or the plugin's title
 * as Labs shows it, from the Labs words.
 */
export function groupLabel(group: string): string {
  if (group === "core") return say("agentKeys.group.core");
  if (group === "agents") return say("agentKeys.group.agents");
  return isPluginId(group) ? say(LABS_PLUGINS[group].title) : group;
}

/**
 * Brings the reason a send was refused into view. The reason is the last line of a dialog whose
 * fields scroll, so under a long form it sat below the fold and Add agent seemed to do nothing.
 * Nothing happens for a node that is not there, or an environment that cannot scroll.
 */
export function revealReason(node: Partial<Pick<HTMLElement, "scrollIntoView">> | null): void {
  node?.scrollIntoView?.({ block: "nearest" });
}

/**
 * The dialog: the fields, the reason a send is refused, and Add or Save, with Make a new key
 * when an agent is changed.
 */
function AgentKeyDialog(props: AgentKeyFormProps): ReactNode {
  const translate = useTranslate();
  const [draft, setDraft] = useState<AgentDraft>(draftOf(props.agent));
  const [reason, setReason] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const change = (next: Partial<AgentDraft>) => setDraft((now) => ({ ...now, ...next }));
  const primary = translate(props.agent === undefined ? "agentKeys.create" : "agentKeys.save");
  const cancel = translate("agentKeys.cancel");
  const newKey = translate("agentKeys.newKey");
  const send = () => {
    const checked = permissionsOfDraft(draft);
    const name = draft.name.trim();
    if (name === "") return setReason(translate("agentKeys.needName"));
    if (!checked.ok) return setReason(translate(checked.reason));
    setReason(null);
    setSending(true);
    props.onSubmit(name, checked.permissions, draft.mode).catch((failure: unknown) => {
      setSending(false);
      setReason(refusalLine(failure, say("agentKeys.refused")));
    });
  };
  const actions = props.onNewKey === undefined ? [primary, cancel] : [primary, newKey, cancel];
  return (
    <Nui.Dialog
      open
      size="md"
      icon="bot"
      title={props.agent === undefined
        ? translate("agentKeys.formTitle")
        : translate("agentKeys.editTitle", { name: props.agent.name })}
      description={translate("agentKeys.formDescription")}
      actions={rowActions(
        actions.map((label) => ({ label, disabled: sending && label === primary })),
      )}
      closeLabel={cancel}
      onAction={(
        value,
      ) => (value === primary ? send() : value === newKey ? props.onNewKey?.() : props.onCancel())}
      onClose={props.onCancel}
    >
      {props.agent === undefined ? <NameField draft={draft} change={change} /> : null}
      <ReachFields {...props} draft={draft} change={change} />
      <Nui.Field
        orientation="horizontal"
        label={translate("agentKeys.write")}
        description={translate("agentKeys.writeDescription")}
      >
        <Nui.Switch
          label={translate("agentKeys.write")}
          checked={draft.write}
          onCheckedChange={(write) => change({ write })}
        />
      </Nui.Field>
      <GroupFields draft={draft} change={change} />
      <ModeField draft={draft} change={change} />
      {reason === null
        ? null
        : (
          <p ref={revealReason} className="text-small m-0 text-destructive" role="alert">
            {reason}
          </p>
        )}
    </Nui.Dialog>
  );
}

/**
 * How the agent is offered the commands: one tool per command, or Code Mode (ADR-0413).
 */
function ModeField(
  props: { readonly draft: AgentDraft; readonly change: (next: Partial<AgentDraft>) => void },
): ReactNode {
  const translate = useTranslate();
  const label = translate("agentKeys.mode");
  const items = [
    {
      value: "tools",
      label: translate("agentKeys.mode.tools"),
      description: translate("agentKeys.mode.toolsDescription"),
    },
    {
      value: "code",
      label: translate("agentKeys.mode.code"),
      description: translate("agentKeys.mode.codeDescription"),
    },
  ];
  return (
    <Nui.Field label={label}>
      <Nui.RadioGroup
        label={label}
        items={items}
        value={props.draft.mode}
        onValueChange={(value) => {
          const mode = readModeChoice(value);
          if (mode !== null) props.change({ mode });
        }}
      />
    </Nui.Field>
  );
}

/**
 * The agent's name.
 */
function NameField(
  props: { readonly draft: AgentDraft; readonly change: (next: Partial<AgentDraft>) => void },
): ReactNode {
  const translate = useTranslate();
  return (
    <Nui.Field
      label={translate("agentKeys.name")}
      description={translate("agentKeys.nameDescription")}
    >
      <Nui.Input
        value={props.draft.name}
        placeholder={translate("agentKeys.namePlaceholder")}
        onChange={(event) => props.change({ name: event.currentTarget.value })}
      />
    </Nui.Field>
  );
}

/**
 * How far the agent reaches, with the project or the boards that reach names.
 */
function ReachFields(
  props: AgentKeyFormProps & {
    readonly draft: AgentDraft;
    readonly change: (next: Partial<AgentDraft>) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const { draft, change } = props;
  const label = translate("agentKeys.reach");
  const projects = props.entries.filter((entry) => entry.kind === "project");
  const boards = props.entries.filter((entry) =>
    entry.kind === "board" && entry.documentId !== null
  );
  const items = [
    {
      value: "vault",
      label: translate("agentKeys.reach.vault"),
      description: translate("agentKeys.reach.vaultDescription", { vault: props.vaultName }),
    },
    {
      value: "project",
      label: translate("agentKeys.reach.project"),
      description: translate("agentKeys.reach.projectDescription"),
      disabled: projects.length === 0,
    },
    {
      value: "boards",
      label: translate("agentKeys.reach.boards"),
      description: translate("agentKeys.reach.boardsDescription"),
      disabled: boards.length === 0,
    },
  ];
  return (
    <Nui.Field label={label}>
      <Nui.RadioGroup
        label={label}
        items={items}
        value={draft.reach}
        onValueChange={(value) => {
          const reach = readReachChoice(value);
          if (reach !== null) change({ reach });
        }}
      />
      {draft.reach === "project"
        ? (
          <OpenSelect
            label={translate("agentKeys.project")}
            // The Select shows what it is given, so the chosen project is given by its name.
            value={projects.find((entry) => entry.id === draft.project)?.name}
            placeholder={translate("agentKeys.chooseProject")}
            options={projects.map((entry) => ({ value: entry.id, label: entry.name }))}
            onValueChange={(project) => change({ project })}
          />
        )
        : null}
      {draft.reach === "boards"
        ? <BoardChoices boards={boards} draft={draft} change={change} />
        : null}
    </Nui.Field>
  );
}

/**
 * A box for each board the agent may be given.
 */
function BoardChoices(
  props: {
    readonly boards: readonly TreeEntry[];
    readonly draft: AgentDraft;
    readonly change: (next: Partial<AgentDraft>) => void;
  },
): ReactNode {
  return (
    <div className="flex flex-col gap-[var(--space-2)]">
      {props.boards.map((entry) => {
        const board = entry.documentId ?? "";
        const chosen = props.draft.boards.includes(board);
        return (
          <Nui.Checkbox
            key={entry.id}
            label={entry.name}
            checked={chosen}
            onCheckedChange={(checked) =>
              props.change({
                boards: checked
                  ? [...props.draft.boards, board]
                  : props.draft.boards.filter((kept) => kept !== board),
              })}
          />
        );
      })}
    </div>
  );
}

/**
 * Every command group, or only those chosen, a box for each.
 */
function GroupFields(
  props: { readonly draft: AgentDraft; readonly change: (next: Partial<AgentDraft>) => void },
): ReactNode {
  const translate = useTranslate();
  const { draft, change } = props;
  const label = translate("agentKeys.groups");
  return (
    <Nui.Field label={label}>
      <Nui.Field
        orientation="horizontal"
        label={translate("agentKeys.groups.all")}
        description={translate("agentKeys.groups.allDescription")}
      >
        <Nui.Switch
          label={translate("agentKeys.groups.all")}
          checked={draft.allGroups}
          onCheckedChange={(allGroups) => change({ allGroups })}
        />
      </Nui.Field>
      {draft.allGroups ? null : (
        <WithMessages slice="settings">
          <div className="flex flex-col gap-[var(--space-2)]">
            {AGENT_GROUPS.map((group) => (
              <Nui.Checkbox
                key={group}
                label={groupLabel(group)}
                checked={draft.groups.includes(group)}
                onCheckedChange={(checked) =>
                  change({
                    groups: checked
                      ? [...draft.groups, group]
                      : draft.groups.filter((kept) => kept !== group),
                  })}
              />
            ))}
          </div>
        </WithMessages>
      )}
    </Nui.Field>
  );
}
