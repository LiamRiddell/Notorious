/**
 * @module
 * Settings, Agents: the models the AI agent plugin offers while it is on, the agents added by name
 * with their keys, and the address agents connect to, which is the address really in use, read from
 * the core's snapshot (ADR-0684).
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { AgentAddress } from "./onboarding.tsx";
import type { AppCommandPort } from "./plugins/appViews.ts";
import { useSettingsView } from "./plugins/pluginAppViews.tsx";
import { AgentKeys } from "./agentKeys.tsx";
import type { AgentKeyActions } from "./agentKeyActions.ts";
import type { AppSnapshot } from "./types.ts";

/**
 * What the Agents section is given.
 */
interface AgentsProps {
  readonly app: AppSnapshot;
  /**
   * The app's commands, for the plugin's models section; absent where there are none.
   */
  readonly commands: AppCommandPort | undefined;
  readonly agentKeys: AgentKeyActions;
}

/**
 * The Agents section of Settings.
 */
export function Agents(props: AgentsProps): ReactNode {
  const translate = useTranslate();
  const vault = props.app.vault;
  // The models section at the top is the AI agent plugin's, drawn only while it is on (ADR-0382).
  const Models = useSettingsView("agents");
  const { commands } = props;
  // The address in use and whether it is off the usual port, as the core sends them.
  const endpoint = props.app.agentEndpoint ?? null;
  const moved = props.app.agentEndpointMoved === true;
  return (
    <>
      {Models === undefined
        ? null
        : <Models app={props.app} {...(commands === undefined ? {} : { commands })} />}
      <Nui.Section
        title={translate("settings.section.agents")}
        collapsible={false}
        divider={false}
      >
        {vault === null
          ? (
            <p className="text-small m-0 text-muted-foreground">
              {translate("settings.agents.openVault")}
            </p>
          )
          : (
            <AgentKeys
              vaultName={vault.name}
              entries={props.app.entries ?? []}
              actions={props.agentKeys}
              endpoint={endpoint}
              endpointMoved={moved}
            />
          )}
        <AgentAddress endpoint={endpoint} moved={moved} inSettings />
      </Nui.Section>
    </>
  );
}
