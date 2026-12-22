/**
 * @module
 * The page's guard for its own start (ADR-0319, #1863). The page is one script, and a module in
 * it that fails as it loads (Loro asking for a WebAssembly file nothing serves, say) stops every
 * module after it, `startPage` and its watchdog included, so the window stayed blank. The guard
 * is the first module the page's entry loads: from its first line it catches what nothing handled
 * (`error` and `unhandledrejection`), and until `startPage` stands it down, a failure draws a calm
 * crash screen of plain markup with one way forward, Reload, and tells the host's watchdog the
 * page failed, so the crash log keeps it. It imports nothing that can fail as it loads.
 *
 * ```mermaid
 * flowchart LR
 *   LOAD["a module fails as the page loads"] --> GUARD{"guard standing?"}
 *   GUARD -->|"yes"| SCREEN["the start crash screen: Reload"]
 *   GUARD -->|"yes"| REPORT["page.failed to the host: the crash log"]
 *   GUARD -->|"stood down by startPage"| WATCH["the page's watchdog (pageWatch.ts)"]
 * ```
 */
import { PAGE_WATCH_BINDING } from "@notorious/protocol/pageWatch";
import { CORE_MESSAGES } from "./messages/core.ts";
import { boundFunction } from "./pageBindings.ts";

/**
 * The words the start crash screen says, in the first script's English: the page's language is
 * not known before the page starts.
 */
export interface StartFailureWords {
  readonly title: string;
  readonly saved: string;
  readonly reload: string;
}

/**
 * The start crash screen's words, from the catalog.
 */
export const START_FAILURE_WORDS: StartFailureWords = {
  title: CORE_MESSAGES["app.failure.title"],
  saved: CORE_MESSAGES["app.failure.saved"],
  reload: CORE_MESSAGES["app.failure.retry"],
};

/**
 * What the guard needs: where failures are heard, how the screen is drawn, how the page reloads,
 * and how the host is told.
 */
export interface StartGuardPorts {
  readonly scope: EventTarget;
  readonly draw: (words: StartFailureWords, reload: () => void) => void;
  readonly reload: () => void;
  /**
   * Tells the host's watchdog the page failed, with the error's wire form; undefined outside the
   * app.
   */
  readonly send?: ((message: object) => unknown) | undefined;
}

/**
 * A guard that is standing.
 */
export interface StartGuard {
  /**
   * Whether a failure stopped the start and the screen is drawn.
   */
  readonly failed: () => boolean;
  /**
   * Stands the guard down: the page started, and its watchdog answers from now on.
   */
  readonly standDown: () => void;
}

/**
 * The most characters of a failure's message and stack the host is sent.
 */
const MAX_MESSAGE = 2_000;
const MAX_STACK = 8_000;

/**
 * The error's wire form the host's watchdog reads, as `pageWire` writes it for `page.failed`:
 * what was thrown is read only through its own `name`, `message` and `stack`, each cut short.
 */
export function startFailureWire(thrown: unknown): object {
  const read = (name: string): string => {
    if (typeof thrown !== "object" || thrown === null) return "";
    const value: unknown = Object.getOwnPropertyDescriptor(thrown, name)?.value ??
      Reflect.get(thrown, name);
    return typeof value === "string" ? value : "";
  };
  const name = read("name").slice(0, 100) || "Error";
  const message = typeof thrown === "string" ? thrown : read("message");
  const stack = read("stack");
  return {
    kind: "notorious.error",
    name,
    code: "page.failed",
    part: "page",
    message: (message === "" ? `${name} was thrown` : message).slice(0, MAX_MESSAGE),
    ...(stack === "" ? {} : { stack: stack.slice(0, MAX_STACK) }),
  };
}

/**
 * Stands a guard over the page's start with `ports`: the first failure heard draws the screen
 * once and tells the host; later ones change nothing.
 */
export function guardStart(ports: StartGuardPorts): StartGuard {
  let failed = false;
  const heard = (event: Event): void => {
    // An error event carries what was thrown, a rejection its reason.
    const thrown: unknown = event.type === "error"
      ? Reflect.get(event, "error") ?? Reflect.get(event, "message")
      : Reflect.get(event, "reason");
    if (failed) return;
    failed = true;
    ports.draw(START_FAILURE_WORDS, ports.reload);
    tellHost(ports.send, thrown);
  };
  ports.scope.addEventListener("error", heard);
  ports.scope.addEventListener("unhandledrejection", heard);
  return {
    failed: () => failed,
    standDown: () => {
      ports.scope.removeEventListener("error", heard);
      ports.scope.removeEventListener("unhandledrejection", heard);
    },
  };
}

/**
 * Sends the failure to the host. A host that cannot take it changes nothing on screen: the
 * screen is already drawn, and this is the watchdog's own report, never reported again.
 */
function tellHost(send: StartGuardPorts["send"], thrown: unknown): void {
  if (send === undefined) return;
  Promise.resolve()
    .then(() => send({ kind: "report", error: startFailureWire(thrown) }))
    .catch((unanswered: unknown) => ({ unanswered }));
}

/**
 * Escapes text for markup.
 */
function escaped(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/**
 * The start crash screen's markup: the title, that the work is saved, and Reload, in the kit's
 * classes so it reads as the crash screen does in either theme.
 */
export function startFailureMarkup(words: StartFailureWords): string {
  return [
    '<main class="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-[var(--space-6)] text-center" role="alert">',
    `<h1 class="mt-[var(--space-6)] mb-0 text-title-lg text-foreground">${
      escaped(words.title)
    }</h1>`,
    `<p class="mt-[var(--space-2)] mb-0 text-body text-muted-foreground">${
      escaped(words.saved)
    }</p>`,
    '<div class="mt-[var(--space-8)] flex gap-[var(--space-2)]">',
    '<button type="button" class="nui-button" data-variant="default" data-size="md" data-start-reload="">',
    `<span class="nui-button__label">${escaped(words.reload)}</span>`,
    "</button>",
    "</div>",
    "</main>",
  ].join("");
}

/**
 * Draws the start crash screen into `page`'s root, or its body when there is no root, and
 * wires Reload.
 */
export function drawStartFailure(page: Document): StartGuardPorts["draw"] {
  return (words, reload) => {
    const root = page.getElementById("root") ?? page.body;
    root.innerHTML = startFailureMarkup(words);
    const button = root.querySelector("[data-start-reload]");
    button?.addEventListener("click", reload);
    if (button instanceof HTMLElement) button.focus();
  };
}

/**
 * The guard standing over this window's start, or null when none stands.
 */
let windowGuard: StartGuard | null = null;

/**
 * Stands the guard over this window's start; a page with no document (a test, a worker) has
 * nothing to guard.
 */
export function guardWindowStart(): void {
  if (typeof document === "undefined" || windowGuard !== null) return;
  windowGuard = guardStart({
    scope: globalThis,
    draw: drawStartFailure(document),
    reload: () => globalThis.location.reload(),
    send: boundFunction(globalThis, PAGE_WATCH_BINDING),
  });
}

/**
 * Stands this window's guard down, as `startPage` does once its watchdog listens. A start that
 * already failed keeps its screen, and the page does not start over it.
 */
export function standDownWindowGuard(): boolean {
  const guard = windowGuard;
  if (guard === null) return true;
  guard.standDown();
  return !guard.failed();
}
