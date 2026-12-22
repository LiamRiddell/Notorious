/// <reference lib="dom" />
/**
 * @module
 * The pieces of the overlay's tree (ADR-0562): the handle, the panel with its list, the comment
 * box, the pick highlight and the calm note. Every piece of text from the server or the page is put
 * in with `textContent`, never as markup, so script-shaped words in a comment stay words.
 */
import type { FeedbackView } from "../schema.ts";

/**
 * Makes an element with a class and optional text.
 */
export function make<Tag extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: Tag,
  className: string,
  text?: string,
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  if (className !== "") element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * Makes a button that the overlay's delegated handler reads by its `data-action`.
 */
export function actionButton(
  document: Document,
  action: string,
  label: string,
  className = "small",
  id?: string,
): HTMLButtonElement {
  const button = make(document, "button", className, label);
  button.type = "button";
  button.dataset["action"] = action;
  if (id !== undefined) button.dataset["id"] = id;
  return button;
}

/**
 * How many items still wait for the agent.
 */
export function waitingCount(views: readonly FeedbackView[]): number {
  // A free message counts only until the agent has answered it or the owner has closed it.
  return views.filter((view) =>
    (view.status === "open" || view.status === "reopened") &&
    !(view.kind === "message" && view.history.some((entry) => entry.kind === "noted"))
  ).length;
}
