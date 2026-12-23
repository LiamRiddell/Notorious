/**
 * @module
 * The agents of the open vault in Settings, Agents (#1558, ADR-0361): each a kit AgentRow with
 * its name (renamed in place), what it reaches, and Change scope and Revoke; an agent carried over
 * from an earlier version's approvals says it needs a key, and one in Code Mode says so (ADR-0413).
 * Change scope also sets the mode, which keeps the agent's sessions where permissions end them. Add agent opens the form; adding an
 * agent, or making a new key for one, shows its key once with the MCP configuration to paste.
 * Revoke asks first. The list is read from the core when the page opens and after each change,
 * never from the app snapshot, and holds no key.
 *
 * ```mermaid
 * flowchart LR
 *   LIST["vault.agent.list"] --> ROWS["AgentRows"]
 *   ADD["Add agent"] --> FORM["AgentKeyForm"] -->|"vault.agent.create"| KEY["AgentKeyShown, once"]
 *   ROWS -->|"Change scope"| EDIT["AgentKeyForm"] -->|"vault.agent.permissions"| LIST
 *   EDIT -->|"Make a new key: vault.agent.key"| KEY
 *   ROWS -->|"rename in place: vault.agent.rename"| LIST
 *   ROWS -->|"Revoke, asked first: vault.agent.revoke"| LIST
 * ```
 */
import { type ReactNode, useEffect, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { AgentPermissions, AgentView, McpMode } from "@notorious/protocol";
import { rowActions } from "./buttonRow.tsx";
import type { AgentKeyActions, KeyMade } from "./agentKeyActions.ts";
import { AgentKeyForm } from "./agentKeyForm.tsx";
import { AgentKeyShown } from "./agentKeyShown.tsx";
import { rowScope, rowStatus } from "./agentKeyWords.ts";
import type { ClipboardWriter } from "./clipboardText.ts";
import { translate as say, useTranslate } from "./language.ts";
import { inSlice } from "./inSlice.tsx";
import { refusalLine } from "./modelWords.ts";
import type { TreeEntry } from "./types.ts";

/**
 * What the agents list takes.
 */
export interface AgentKeysProps {
  readonly vaultName: string;
  readonly entries: readonly TreeEntry[];
  readonly actions: AgentKeyActions;
  readonly clipboard?: ClipboardWriter;
  /**
   * The address agents connect to, or null when the app could not open it (the snapshot's
   * `agentEndpoint`). Left out, the endpoint is taken as open.
   */
  readonly endpoint?: string | null;
  /**
   * True when the address is on a port other than the usual one (the snapshot's
   * `agentEndpointMoved`, ADR-0684); the key dialog then says an agent set up earlier needs it.
   */
  readonly endpointMoved?: boolean;
}

/**
 * The dialog open over the list, if any.
 */
type Open =
  | { readonly kind: "add" }
  | { readonly kind: "edit"; readonly agent: AgentView }
  | { readonly kind: "revoke"; readonly agent: AgentView }
  | { readonly kind: "key"; readonly name: string; readonly made: KeyMade };

/**
 * The agents list, drawn once its words have arrived.
 */
export const AgentKeys: (props: AgentKeysProps) => ReactNode = inSlice("agents", AgentKeysList);

/**
 * The list itself: the rows, the line for a refused change, Add agent and the open dialog.
 */
function AgentKeysList(props: AgentKeysProps): ReactNode {
  const translate = useTranslate();
  const [agents, setAgents] = useState<readonly AgentView[]>([]);
  const [open, setOpen] = useState<Open | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const refused = (failure: unknown) => setRefusal(refusalLine(failure, say("agentKeys.refused")));
  const reload = () => void props.actions.list().then(setAgents, refused);
  // Read again when the vault on screen changes; the host makes its actions anew each time it draws.
  useEffect(reload, [props.vaultName]);
  return (
    <>
      <p className="text-small m-0 text-muted-foreground">{translate("agentKeys.intro")}</p>
      <AgentRows
        {...props}
        agents={agents}
        onOpen={setOpen}
        onChanged={reload}
        onRefused={refused}
      />
      {refusal === null
        ? null
        : <p className="text-small m-0 text-destructive" role="alert">{refusal}</p>}
      <div>
        <Nui.Button icon="plus" onClick={() => setOpen({ kind: "add" })}>
          {translate("agentKeys.add")}
        </Nui.Button>
      </div>
      {open === null ? null : (
        <OpenDialog
          {...props}
          open={open}
          onOpen={setOpen}
          onChanged={() => {
            setRefusal(null);
            reload();
          }}
          onRefused={refused}
        />
      )}
    </>
  );
}

/**
 * The rows, each renamed in place.
 */
function AgentRows(
  props: AgentKeysProps & {
    readonly agents: readonly AgentView[];
    readonly onOpen: (open: Open) => void;
    readonly onChanged: () => void;
    readonly onRefused: (failure: unknown) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const [renaming, setRenaming] = useState<string | null>(null);
  const rename = (agent: AgentView, value: string) => {
    setRenaming(null);
    const name = value.trim();
    if (name === "" || name === agent.name) return;
    props.actions.rename(agent.id, name).then(props.onChanged, props.onRefused);
  };
  return (
    <Nui.List
      label={translate("agentKeys.listLabel")}
      empty={translate("agentKeys.empty")}
      flush
    >
      {props.agents.map((agent) => (
        <Nui.AgentRow
          key={agent.id}
          name={agent.name}
          {...rowScope(agent.permissions, props.entries)}
          {...statusOf(agent, translate("agentKeys.needsKey"), translate("agentKeys.mode.row"))}
          reveal="always"
          editing={renaming === agent.id ? "title" : false}
          onEditRequest={() => setRenaming(agent.id)}
          onCommit={(_part, value) => rename(agent, value)}
          onCancel={() => setRenaming(null)}
          onAction={(value) =>
            props.onOpen({ kind: value === "revoke" ? "revoke" : "edit", agent })}
        />
      ))}
    </Nui.List>
  );
}

/**
 * The dialog open over the list: the form to add or change an agent, the key shown once, or the
 * question before a revoke.
 */
function OpenDialog(
  props: AgentKeysProps & {
    readonly open: Open;
    readonly onOpen: (open: Open | null) => void;
    readonly onChanged: () => void;
    readonly onRefused: (failure: unknown) => void;
  },
): ReactNode {
  const { open, actions } = props;
  const close = () => props.onOpen(null);
  const showKey = (made: KeyMade) => {
    props.onChanged();
    props.onOpen({ kind: "key", name: made.agent.name, made });
  };
  if (open.kind === "key") {
    return (
      <AgentKeyShown
        name={open.name}
        keyText={open.made.key}
        url={open.made.url}
        mode={open.made.agent.mcpMode}
        endpointOpen={props.endpoint !== null}
        endpointMoved={props.endpointMoved === true}
        {...(props.clipboard === undefined ? {} : { clipboard: props.clipboard })}
        onDone={close}
      />
    );
  }
  if (open.kind === "revoke") {
    return (
      <RevokeAgent
        name={open.agent.name}
        onRevoke={() => {
          close();
          actions.revoke(open.agent.id).then(props.onChanged, props.onRefused);
        }}
        onCancel={close}
      />
    );
  }
  const agent = open.kind === "edit" ? open.agent : undefined;
  return (
    <AgentKeyForm
      {...(agent === undefined ? {} : { agent })}
      vaultName={props.vaultName}
      entries={props.entries}
      onSubmit={async (name, permissions, mode) => {
        if (agent === undefined) return showKey(await madeIn(actions, name, permissions, mode));
        // Permissions end the agent's sessions, so they are sent only when they changed; a mode
        // keeps them connected and is sent on its own.
        if (JSON.stringify(permissions) !== JSON.stringify(agent.permissions)) {
          await actions.setPermissions(agent.id, permissions);
        }
        if (mode !== agent.mcpMode) await actions.setMode(agent.id, mode);
        props.onChanged();
        close();
      }}
      {...(agent === undefined ? {} : {
        onNewKey: () => void actions.newKey(agent.id).then(showKey, props.onRefused),
      })}
      onCancel={close}
    />
  );
}

/**
 * What a row says after the scope, as the kit's AgentRow takes it: nothing, or the status.
 */
function statusOf(
  agent: AgentView,
  needsKey: string,
  code: string,
): { readonly lastActive?: string } {
  const status = rowStatus(agent, { needsKey, code });
  return status === undefined ? {} : { lastActive: status };
}

/**
 * Adds an agent and, when it is to be in Code Mode, sets that before its key is shown, so the
 * dialog names the mode its client will be offered.
 */
async function madeIn(
  actions: AgentKeyActions,
  name: string,
  permissions: AgentPermissions,
  mode: McpMode,
): Promise<KeyMade> {
  const made = await actions.create(name, permissions);
  if (mode === made.agent.mcpMode) return made;
  return { ...made, agent: await actions.setMode(made.agent.id, mode) };
}

/**
 * The question before an agent is revoked: Revoke is drawn as destructive, so focus arrives on
 * Cancel, and Cancel, Escape and the close button all keep the agent.
 */
function RevokeAgent(
  props: { readonly name: string; readonly onRevoke: () => void; readonly onCancel: () => void },
): ReactNode {
  const translate = useTranslate();
  const revoke = translate("agentKeys.revoke");
  const cancel = translate("agentKeys.cancel");
  return (
    <Nui.Dialog
      open
      size="sm"
      icon="info"
      destructive
      title={translate("agentKeys.revokeTitle", { name: props.name })}
      description={translate("agentKeys.revokeDescription")}
      actions={rowActions([revoke, cancel], "destructive")}
      closeLabel={cancel}
      onAction={(value) => (value === revoke ? props.onRevoke() : props.onCancel())}
      onClose={props.onCancel}
    />
  );
}
