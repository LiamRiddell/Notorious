/// <reference lib="dom" />
/**
 * @module
 * Remembers which thread the owner has open across a reload. The live channel reloads the tab when
 * a build changes, which the agent's last edit does, and the thread being read must be open again
 * when the page is back, with the agent's final note in it.
 */
import { rememberSafely } from "./dock.ts";

/**
 * The key the open thread's id is kept under in session storage.
 */
export const OPEN_THREAD_KEY = "notorious.feedback.openThread";

/**
 * Keeps `id` as the open thread, or forgets it with null.
 */
export function keepOpenThread(
  storage: Pick<Storage, "setItem" | "removeItem">,
  id: string | null,
): void {
  if (id === null) storage.removeItem(OPEN_THREAD_KEY);
  else rememberSafely(storage, OPEN_THREAD_KEY, id);
}

/**
 * The kept thread id when one of `views` still has it, else null. A thread that no longer exists
 * (a store cleared) opens nothing.
 */
export function savedOpenThread(
  storage: Pick<Storage, "getItem">,
  views: readonly { readonly id: string }[],
): string | null {
  const saved = storage.getItem(OPEN_THREAD_KEY);
  return saved !== null && views.some((view) => view.id === saved) ? saved : null;
}
