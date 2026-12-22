/**
 * @module
 * Two fields of the built-in agent's commands that the approval hold reads (agent chat step 10,
 * ADR-0541): the page's own word on whether the agent's changing calls wait for the person and
 * which chat the run belongs to, and the person's answer to a card. Both come from the page's
 * command, never from a model, and each is read as its own field of an input the registry has read
 * already, so a prototype name or a value of the wrong kind says nothing.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { RUN_ID_PATTERN } from "@notorious/protocol/runProgress";
import { ownField } from "@notorious/validation";
import type { ApprovalAnswer } from "./runApprovals.ts";

/**
 * The `ask` and `chat` fields of a question, to spread into it: `ask` only when the command said
 * it exactly (so a value that is not a boolean asks), and `chat` only when it looks like an id.
 */
export function askOf(
  input: unknown,
): { readonly ask?: boolean; readonly chat?: string } {
  const ask = ownField(input, "ask");
  const chat = ownField(input, "chat");
  return {
    ...(typeof ask === "boolean" ? { ask } : {}),
    ...(typeof chat === "string" && RUN_ID_PATTERN.test(chat) ? { chat } : {}),
  };
}

/**
 * The answer an `app.agent.run.answer` input holds, or a refusal by name when it is none of the
 * three.
 */
export function approvalAnswerOf(input: unknown): ApprovalAnswer {
  const answer = ownField(input, "answer");
  if (answer === "once" || answer === "chat" || answer === "deny") return answer;
  throw new ArgumentError({
    message: "Answer once, chat or deny",
    context: { argument: "answer" },
  });
}
