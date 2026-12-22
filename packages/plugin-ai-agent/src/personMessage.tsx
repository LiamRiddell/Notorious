/**
 * @module
 * One message of the person's in the chat (agent chat step 6, section 5.9): the kit's user bubble,
 * on the end side, and under it the context line that names exactly the chips the message was sent
 * with. The text is drawn as text, never as markup, so a message that looks like HTML or a script
 * is shown as typed.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./aiAgentWords.ts";
import type { ContextChipData } from "./chatContext.ts";
import { chipLabel } from "./chatContextWords.ts";

/**
 * The context a message went with, in words: the chips' labels, or that it went with none.
 */
export function contextLine(
  chips: readonly ContextChipData[],
  translate: ReturnType<typeof useTranslate>,
): string {
  const sent = chips.filter((chip) => !chip.warning);
  if (sent.length === 0) return translate("agentChat.context.none");
  return translate("agentChat.context.sentWith", {
    chips: sent.map((chip) => chipLabel(chip.label, translate)).join(", "),
  });
}

/**
 * The person's message and the context it was sent with.
 */
export function PersonMessage(
  props: { readonly text: string; readonly chips: readonly ContextChipData[] },
): ReactNode {
  const translate = useTranslate();
  return (
    <div
      data-chat-line="person"
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
    >
      <Nui.ChatMessage role="user">{props.text}</Nui.ChatMessage>
      <span
        data-chat-context-line=""
        style={{
          alignSelf: "flex-end",
          fontSize: "var(--text-caption-size)",
          lineHeight: "var(--text-caption-line)",
          color: "var(--muted-foreground)",
        }}
      >
        {contextLine(props.chips, translate)}
      </span>
    </div>
  );
}
