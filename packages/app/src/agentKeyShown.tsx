/**
 * @module
 * An agent's key, shown once (#1558, ADR-0361): the key with Copy, then the configuration to
 * paste for Claude Code, Claude Desktop and any client that speaks MCP over HTTP, each with its own
 * Copy. Notorious keeps only a salted hash of the key, so once the dialog is closed the key is
 * gone from the page as well; losing it means making a new one. Copied is said only once the
 * clipboard took the text, and a refused copy says to select the text instead.
 *
 * ```mermaid
 * flowchart LR
 *   MADE["vault.agent.create or vault.agent.key: key, url"] --> DIALOG["Key dialog"]
 *   DIALOG --> COPY["Copy: the key"]
 *   DIALOG --> CONFIGS["Copy: Claude Code, Claude Desktop, HTTP"]
 *   DIALOG -->|"Done"| GONE["the key leaves the page"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { McpMode } from "@notorious/protocol";
import { rowActions } from "./buttonRow.tsx";
import {
  type ClipboardWriter,
  type CopyOutcome,
  copyText,
  pageClipboard,
} from "./clipboardText.ts";
import { mcpConfigs } from "./agentKeyWords.ts";
import { useTranslate } from "./language.ts";
import { inSlice } from "./inSlice.tsx";
import { AddressMoved, AgentAddress } from "./onboarding.tsx";
import type { MessageId } from "./messages/english.ts";

/**
 * What the key dialog takes.
 */
export interface AgentKeyShownProps {
  readonly name: string;
  readonly keyText: string;
  readonly url: string;
  /**
   * How the agent's client will be offered the commands, said under the configuration.
   */
  readonly mode: McpMode;
  /**
   * Whether the agent endpoint is open. When it is not, the dialog says so in the words Settings
   * uses and offers none of the commands, which could not work; the key is still shown once. Open
   * unless given.
   */
  readonly endpointOpen?: boolean;
  /**
   * Whether the endpoint is on a port other than the usual one (ADR-0684). The dialog then says,
   * above the commands, that an agent set up earlier needs the address they carry. Not moved
   * unless given.
   */
  readonly endpointMoved?: boolean;
  /**
   * Where Copy writes; the page's clipboard unless given (a story or a test gives its own).
   */
  readonly clipboard?: ClipboardWriter;
  readonly onDone: () => void;
}

/**
 * The key dialog, drawn once its words have arrived.
 */
export const AgentKeyShown: (props: AgentKeyShownProps) => ReactNode = inSlice(
  "agents",
  AgentKeyDialog,
);

/**
 * One text with Copy and what came of the last copy.
 */
function CopyRow(
  props: {
    readonly label: MessageId;
    readonly value: string;
    readonly rows?: number;
    readonly clipboard: ClipboardWriter | undefined;
  },
): ReactNode {
  const translate = useTranslate();
  const [outcome, setOutcome] = useState<CopyOutcome>("idle");
  return (
    <Nui.Field
      label={translate(props.label)}
      error={outcome === "failed" ? translate("agentKeys.copyFailed") : undefined}
    >
      <Nui.CopyField
        value={props.value}
        {...(props.rows === undefined ? {} : { rows: props.rows })}
        copied={outcome === "copied"}
        copyLabel={translate("agentKeys.copy")}
        copiedLabel={translate("agentKeys.copied")}
        onCopy={(value) => void copyText(props.clipboard, value).then(setOutcome)}
      />
    </Nui.Field>
  );
}

/**
 * The dialog itself: Done is its one way out, and closing it the same way.
 */
function AgentKeyDialog(props: AgentKeyShownProps): ReactNode {
  const translate = useTranslate();
  const done = translate("agentKeys.done");
  const clipboard = props.clipboard ?? pageClipboard();
  const configs = mcpConfigs(props.url, props.keyText);
  const endpointOpen = props.endpointOpen !== false;
  return (
    <Nui.Dialog
      open
      size="md"
      icon="key"
      title={translate("agentKeys.keyTitle", { name: props.name })}
      description={translate("agentKeys.keyDescription")}
      actions={rowActions([done])}
      closeLabel={done}
      onAction={props.onDone}
      onClose={props.onDone}
    >
      <CopyRow label="agentKeys.keyLabel" value={props.keyText} clipboard={clipboard} />
      {endpointOpen ? null : <ClosedEndpoint />}
      {endpointOpen && props.endpointMoved === true ? <AddressMoved /> : null}
      {endpointOpen
        ? <ConfigRows configs={configs} mode={props.mode} clipboard={clipboard} />
        : null}
    </Nui.Dialog>
  );
}

/**
 * What the dialog says when the agent endpoint could not open: the Settings warning, and that the
 * key stays good for when it does.
 */
function ClosedEndpoint(): ReactNode {
  const translate = useTranslate();
  return (
    <>
      <AgentAddress endpoint={null} inSettings />
      <p className="text-small m-0 text-muted-foreground">{translate("agentKeys.closedKey")}</p>
    </>
  );
}

/**
 * The configuration to paste for each client, and how the client will be offered the commands.
 */
function ConfigRows(
  props: {
    readonly configs: ReturnType<typeof mcpConfigs>;
    readonly mode: McpMode;
    readonly clipboard: ClipboardWriter | undefined;
  },
): ReactNode {
  const translate = useTranslate();
  const { configs, clipboard } = props;
  return (
    <>
      <p className="text-small m-0 text-muted-foreground">{translate("agentKeys.config")}</p>
      <CopyRow
        label="agentKeys.config.claudeCode"
        value={configs.claudeCode}
        rows={3}
        clipboard={clipboard}
      />
      <CopyRow
        label="agentKeys.config.claudeDesktop"
        value={configs.claudeDesktop}
        rows={8}
        clipboard={clipboard}
      />
      <CopyRow label="agentKeys.config.http" value={configs.http} rows={8} clipboard={clipboard} />
      <p className="text-small m-0 text-muted-foreground">
        {translate(
          props.mode === "code" ? "agentKeys.config.mode.code" : "agentKeys.config.mode.tools",
        )}
      </p>
    </>
  );
}
