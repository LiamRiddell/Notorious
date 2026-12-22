/**
 * @module
 * The model chip and the line of a turned off agent (agent chat step 12c and 12d,
 * docs/features/agent-chat.md sections 5.24 and 13, ADR-0547, ADR-0548). The chip shows the model of
 * the agent the chat runs on, as its provider lists it or as the person named it, and opens the model
 * menu; it reads "Choose a model" when the agent has none. When the agent is turned off the chip
 * reads the model in the warning tone with the reason in its tooltip, and the composer says in one
 * calm line what is missing and offers the one way forward, never choosing another model itself.
 *
 * A model's name is only ever drawn as text, one line, cut with an ellipsis, and read in its own
 * direction so a name in another script cannot reorder what is beside it.
 */
import type { ReactNode, RefObject } from "react";
import { Nui } from "@notorious/ui/kit";
import { type AiAgentTranslate, useTranslate } from "./aiAgentWords.ts";
import { type ChipState, DISABLED_WORDS, fixesProvider } from "./modelMenuData.ts";

/**
 * The line a turned off agent says, in the catalog's words for its reason, with the service, the
 * model and the agent put in. The reason says what is missing and nothing a server wrote.
 */
export function disabledLine(
  state: Extract<ChipState, { kind: "off" }>,
  translate: AiAgentTranslate,
): string {
  const id = DISABLED_WORDS.get(state.reason.code) ?? "agentChat.agent.safe";
  return translate(id, {
    service: state.service ?? translate("agentChat.model.theProvider"),
    model: state.name,
    agent: state.agent,
    days: state.reason.days ?? 0,
  });
}

/**
 * What a screen reader hears when the agent is turned off: that the work is safe and what is missing.
 */
export function offAnnouncement(
  state: Extract<ChipState, { kind: "off" }>,
  translate: AiAgentTranslate,
): string {
  return `${translate("agentChat.agent.safe")} ${disabledLine(state, translate)}`;
}

/**
 * The chip's classes: `chip-md` high, `radius-lg`, caption type at 500 in the muted color, the
 * kit's hover and pressed fills and its one focus ring. A turned off agent's chip is in the warning
 * tone.
 */
function chipClass(off: boolean, open: boolean): string {
  return "inline-flex max-w-full min-w-0 cursor-pointer items-center border-0 bg-transparent " +
    "font-medium outline-none focus-visible:ring-[length:var(--focus-ring-width)] " +
    "focus-visible:ring-selection hover:bg-accent-on-ground active:bg-accent-on-ground-pressed " +
    (open ? "bg-accent-on-ground " : "") +
    (off ? "text-warning" : "text-muted-foreground");
}

/**
 * The model chip, a button that opens the model menu.
 */
export function ModelChip(
  props: {
    readonly state: Exclude<ChipState, never>;
    readonly open: boolean;
    readonly onPress: () => void;
    readonly anchor: RefObject<HTMLSpanElement | null>;
    readonly controls: string;
  },
): ReactNode {
  const translate = useTranslate();
  const { state } = props;
  const label = state.kind === "none"
    ? translate("agentChat.model.buttonNone")
    : translate(state.kind === "off" ? "agentChat.model.buttonOff" : "agentChat.model.button", {
      model: state.name,
    });
  const shown = state.kind === "none" ? translate("agentChat.model.choose") : state.name;
  const tip = state.kind === "off" ? disabledLine(state, translate) : label;
  return (
    <span ref={props.anchor} className="inline-flex min-w-0 max-w-full">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={props.open}
        aria-controls={props.open ? props.controls : undefined}
        data-tip={tip}
        data-chat-model-chip={state.kind}
        data-state={props.open ? "open" : "closed"}
        className={chipClass(state.kind === "off", props.open)}
        style={{
          height: "var(--chip-md)",
          padding: "0 var(--space-2)",
          gap: "var(--space-1)",
          borderRadius: "var(--radius-lg)",
          fontSize: "var(--text-caption-size)",
          lineHeight: "var(--text-caption-line)",
        }}
        onClick={props.onPress}
      >
        {state.kind === "off"
          ? (
            <span
              aria-hidden="true"
              title={translate("agentChat.agent.disabledTag")}
              className="inline-flex"
            >
              <Nui.Icon name="triangle-alert" size="xs" />
            </span>
          )
          : null}
        <span dir="auto" className="min-w-0 truncate">{shown}</span>
        <Nui.Icon name="chevron-down" size="xs" />
      </button>
    </span>
  );
}

/**
 * The composer's line for a turned off agent: what is missing, in the catalog's words, and the one
 * way forward, Choose another model, with Fix the provider beside it when the provider is the
 * problem. It says first that the work is safe and that the model was not switched.
 */
export function DisabledLine(
  props: {
    readonly state: Extract<ChipState, { kind: "off" }>;
    readonly onChoose: () => void;
    readonly onFix: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  return (
    <div
      data-chat-agent-off={props.state.reason.code}
      className="flex flex-col text-muted-foreground"
      style={{
        gap: "var(--space-1)",
        padding: "0 var(--space-1-5)",
        fontSize: "var(--text-small-size)",
        lineHeight: "var(--text-small-line)",
      }}
    >
      <span dir="auto" data-chat-agent-off-line="">
        {translate("agentChat.agent.safe")} {disabledLine(props.state, translate)}{" "}
        {translate("agentChat.agent.notSwitched")}
      </span>
      <span className="flex" style={{ gap: "var(--space-1)" }}>
        <Nui.Button
          variant="secondary"
          size="sm"
          data-chat-choose-model=""
          onClick={props.onChoose}
        >
          {translate("agentChat.action.chooseModel")}
        </Nui.Button>
        {fixesProvider(props.state.reason)
          ? (
            <Nui.Button variant="ghost" size="sm" data-chat-fix-provider="" onClick={props.onFix}>
              {translate("agentChat.action.fixProvider")}
            </Nui.Button>
          )
          : null}
      </span>
    </div>
  );
}
