/**
 * @module
 * A connected agent asks to reach more (`access_request`, ADR-0039): the one dialog an agent can
 * cause. Agents are let in by their keys, which the person makes in Settings, Agents (ADR-0361),
 * so nothing asks on connect any more. "Research agent wants to reach more of My vault" names
 * what it can reach now and offers only what reaches further, with Allow and Don't allow; the
 * answer holds for that session and nothing is remembered. Dismissing it refuses, as a Windows
 * permission prompt does. A request nobody answered stays on show as expired, its choices fixed,
 * with Close.
 */
import { type ReactNode, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowActions } from "./buttonRow.tsx";
import { AGENT_REACHES } from "@notorious/protocol";
import type { Bridge } from "./bridge.ts";
import { type Translate, translate as say, useTranslate } from "./language.ts";
import { sayRefusal } from "./navigation.ts";
import type { ApprovalRequest, TreeEntry } from "./types.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * What an agent may reach: one of the Core API's AGENT_REACHES.
 */
export type Reach = (typeof AGENT_REACHES)[number];

/**
 * The reach `value` names, or null when it names none (a radio group hands back plain text).
 */
export function readReach(value: unknown): Reach | null {
  return AGENT_REACHES.find((reach) => reach === value) ?? null;
}

/**
 * Where the person is when they are asked: the board shown and its project, if any.
 */
export interface ApprovalPlace {
  readonly vault: string;
  readonly board: TreeEntry | null;
  readonly project: TreeEntry | null;
}

/**
 * The person's answer, as the core reads it.
 */
export interface ApprovalReply {
  readonly allow: boolean;
  readonly reach: Reach;
  readonly board: string | null;
  readonly project: string | null;
  readonly remember: boolean;
}

/**
 * The reaches on offer where the person is, the narrowest first, each with its line. This
 * board and This project are offered only when there is one.
 */
export function reachChoices(
  place: ApprovalPlace,
): { value: Reach; label: string; description: string }[] {
  return [
    ...(place.board === null ? [] : [{
      value: "board" as const,
      label: say("agentApproval.reach.board"),
      description: say("agentApproval.reach.boardDescription", { name: place.board.name }),
    }]),
    ...(place.project === null ? [] : [{
      value: "project" as const,
      label: say("agentApproval.reach.project"),
      description: say("agentApproval.reach.projectDescription", {
        name: place.project.name,
      }),
    }]),
    {
      value: "vault",
      label: say("agentApproval.reach.vault"),
      description: say("agentApproval.reach.vaultDescription", { name: place.vault }),
    },
    {
      value: "read",
      label: say("agentApproval.reach.read"),
      description: say("agentApproval.reach.readDescription", { name: place.vault }),
    },
  ];
}

/**
 * The reach chosen first: This project where there is one, else Read only; asked for more, the
 * narrowest choice that reaches further.
 */
export function defaultReach(place: ApprovalPlace, has?: Reach): Reach {
  if (has !== undefined) return offeredChoices(place, has)[0]?.value ?? "vault";
  return place.project === null ? "read" : "project";
}

/**
 * The reaches that give an agent more than `has` (the core holds an answer to the same rule):
 * from reading, any writing; from one board, a project or the vault; from a project, the vault.
 */
export function widerReaches(has: Reach): Reach[] {
  if (has === "read") return ["board", "project", "vault"];
  const order: Reach[] = ["board", "project", "vault"];
  return order.slice(order.indexOf(has) + 1);
}

/**
 * The choices on offer: every reach for a new agent, or only the wider ones for an agent that
 * asks for more.
 */
export function offeredChoices(
  place: ApprovalPlace,
  has?: Reach,
): ReturnType<typeof reachChoices> {
  const choices = reachChoices(place);
  if (has === undefined) return choices;
  const wider = widerReaches(has);
  return choices.filter((choice) => wider.includes(choice.value));
}

/**
 * What an agent can reach now, as the wider-scope dialog says it.
 */
export function reachNow(has: Reach, vault: string): string {
  switch (has) {
    case "read":
      return say("agentApproval.now.read", { vault });
    case "board":
      return say("agentApproval.now.board");
    case "project":
      return say("agentApproval.now.project");
    default:
      return say("agentApproval.now.vault", { vault });
  }
}

/**
 * The answer for a reach, naming the board or project it means.
 */
export function approvalReply(
  place: ApprovalPlace,
  reach: Reach,
  allow: boolean,
  remember: boolean,
): ApprovalReply {
  return {
    allow,
    reach,
    board: reach === "board" ? place.board?.documentId ?? null : null,
    project: reach === "project" ? place.project?.id ?? null : null,
    remember,
  };
}

/**
 * What the approval dialog takes.
 */
export interface AgentApprovalProps {
  readonly request: ApprovalRequest;
  readonly place: ApprovalPlace;
  /**
   * Sends the answer; the dialog ignores another press until what this answers settles.
   */
  readonly onAnswer: (reply: ApprovalReply) => unknown;
}

/**
 * Whether an answer is on its way, kept across the dialog's renders.
 */
export interface InFlight {
  current: boolean;
}

/**
 * Runs `send` unless an earlier send is still in flight, and answers whether it ran (#1191): a
 * second press of Allow, or Escape after Allow, sends nothing while the first answer travels, so
 * the core is never asked about a request it has just been answered.
 */
export function sendOnce(inFlight: InFlight, send: () => unknown): boolean {
  if (inFlight.current) return false;
  inFlight.current = true;
  const release = () => {
    inFlight.current = false;
  };
  // A send that throws or rejects lets the next press through as one that lands does.
  void Promise.resolve().then(send).then(release, release);
  return true;
}

/**
 * Sends the person's answer to `request` (#1191). A refusal (the request no longer waiting, an
 * agent gone) is said as the window's notice over the screen, which stays. Never rejects.
 */
export function sendAnswer(
  bridge: Pick<Bridge, "call">,
  request: string,
  reply: ApprovalReply,
): Promise<unknown> {
  return bridge.call("app.agent.answer", { request, ...reply }).catch(sayRefusal);
}

/**
 * The dialog for the first agent waiting, or its expired request, drawn once its words have
 * arrived.
 */
export function AgentApproval(props: AgentApprovalProps): ReactNode {
  return (
    <WithMessages slice="agents">
      <AgentApprovalDialog {...props} />
    </WithMessages>
  );
}

/**
 * The words under the dialog's title: what the agent can do now, and unless the request expired,
 * how long the person's answer lasts and how to take it back.
 */
export function approvalDescription(
  translate: Translate,
  has: Reach | undefined,
  vault: string,
  expired: boolean,
): string {
  const first = has === undefined
    ? translate("agentApproval.description")
    : translate("agentApproval.descriptionMore", { now: reachNow(has, vault) });
  return expired ? first : `${first} ${translate("agentApproval.lasting")}`;
}

/**
 * The dialog itself, once its messages are in.
 */
function AgentApprovalDialog(props: AgentApprovalProps): ReactNode {
  const { request, place } = props;
  const translate = useTranslate();
  const has = request.wider?.has;
  const [reach, setReach] = useState<Reach>(defaultReach(place, has));
  const expired = request.status === "expired";
  const inFlight = useRef(false);
  const answer = (allow: boolean) =>
    void sendOnce(inFlight, () => props.onAnswer(approvalReply(place, reach, allow, false)));
  const allow = translate("agentApproval.allow");
  const deny = translate("agentApproval.deny");
  const close = translate("agentApproval.close");
  const names = { name: request.name, vault: place.vault };
  const reachLabel = translate("agentApproval.reach");
  return (
    <Nui.Dialog
      open
      size="md"
      icon="bot"
      title={translate(
        has === undefined ? "agentApproval.title" : "agentApproval.titleMore",
        names,
      )}
      description={approvalDescription(translate, has, place.vault, expired)}
      actions={rowActions(expired ? [close] : [allow, deny])}
      closeLabel={expired ? close : deny}
      onAction={(value) => answer(value === allow)}
      onClose={() => answer(false)}
    >
      {expired
        ? (
          <Nui.Notice tone="warning" icon title={translate("agentApproval.expiredTitle")}>
            {translate("agentApproval.expiredBody", { name: request.name })}
          </Nui.Notice>
        )
        : null}
      {(request.wider?.reason ?? null) === null || expired
        ? null
        : (
          <Nui.Notice icon="bot" title={translate("agentApproval.reasonTitle")}>
            {request.wider?.reason}
          </Nui.Notice>
        )}
      <Nui.Field label={reachLabel}>
        <Nui.RadioGroup
          label={reachLabel}
          items={offeredChoices(place, has)}
          value={reach}
          disabled={expired}
          onValueChange={(value) => {
            const chosen = readReach(value);
            if (chosen !== null) setReach(chosen);
          }}
        />
      </Nui.Field>
    </Nui.Dialog>
  );
}
