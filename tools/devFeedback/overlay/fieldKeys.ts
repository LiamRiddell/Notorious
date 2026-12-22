/**
 * @module
 * What a key does in a reply field, as one decision the tests can check without a page: Enter
 * sends, Shift+Enter adds a line, Escape always leaves the field (it never stops a run: the Stop
 * button does, and a stray Escape in an empty field must not end a run), and Up in an empty field
 * brings back the owner's last message to edit and send again.
 */

/**
 * What the key means for the field.
 */
export type FieldIntent = "send" | "leave" | "edit-last" | null;

/**
 * The part of a keyboard event the decision reads.
 */
export interface KeyFacts {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly isComposing: boolean;
}

/**
 * Decides what `facts` mean in a field that is `empty` or not.
 */
export function fieldIntent(facts: KeyFacts, empty: boolean): FieldIntent {
  // A key pressed while an input method is composing text belongs to the method, never to us.
  if (facts.isComposing) return null;
  if (facts.key === "Enter") return facts.shiftKey ? null : "send";
  if (facts.key === "Escape") return "leave";
  if (facts.key === "ArrowUp" && empty && !facts.shiftKey) return "edit-last";
  return null;
}
